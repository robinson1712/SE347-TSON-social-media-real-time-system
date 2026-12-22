package com.socialapp.gateway.filter;

import com.socialapp.common.security.GatewayTrustSignature;
import com.socialapp.common.security.JwtTokenProvider;
import com.socialapp.gateway.security.ActuatorAccessPolicy;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.cloud.gateway.filter.GatewayFilterChain;
import org.springframework.cloud.gateway.filter.GlobalFilter;
import org.springframework.core.Ordered;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.server.reactive.ServerHttpRequest;
import org.springframework.stereotype.Component;
import org.springframework.util.AntPathMatcher;
import org.springframework.web.server.ServerWebExchange;
import reactor.core.publisher.Mono;

import java.time.Instant;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;

/**
 * Validates the JWT on every request that is not explicitly public, then forwards
 * the caller identity downstream via X-User-Id / X-User-Roles headers so that
 * business services never need to parse JWTs themselves.
 */
@Component
public class JwtAuthenticationFilter implements GlobalFilter, Ordered {

    public static final String AUTHENTICATED_USER_ID_ATTR = "gateway.authenticatedUserId";

    private static final String WEBSOCKET_PROTOCOL_HEADER = "Sec-WebSocket-Protocol";
    private static final String WEBSOCKET_AUTH_PREFIX = "auth.";
    private static final List<String> PUBLIC_PATTERNS = List.of(
            "/api/auth/register",
            "/api/auth/login",
            "/api/auth/refresh",
            "/api/auth/password-reset/request",
            "/api/auth/password-reset/confirm",
            "/actuator/health",
            "/actuator/health/**",
            "/actuator/info",
            "/eureka/**",
            // Aggregated Swagger UI (see application.yml's springdoc.swagger-ui.urls)
            // and the per-service /docs/**/v3/api-docs routes it fetches from.
            "/swagger-ui.html",
            "/swagger-ui/**",
            "/webjars/**",
            "/v3/api-docs/**",
            "/docs/**"
    );

    private static final String DEFAULT_SECRET = "change-this-social-app-jwt-secret-key-must-be-at-least-256-bits";

    private final JwtTokenProvider jwtTokenProvider;
    private final GatewayTrustSignature trustSignature;
    private final AntPathMatcher pathMatcher = new AntPathMatcher();

    public JwtAuthenticationFilter(JwtTokenProvider jwtTokenProvider) {
        this(jwtTokenProvider, DEFAULT_SECRET);
    }

    @Autowired
    public JwtAuthenticationFilter(JwtTokenProvider jwtTokenProvider,
                                   @Value("${jwt.secret:" + DEFAULT_SECRET + "}") String jwtSecret) {
        this.jwtTokenProvider = jwtTokenProvider;
        this.trustSignature = new GatewayTrustSignature(jwtSecret);
    }

    /**
     * Headers that only api-gateway may write: caller identity, the gateway signature over it,
     * and any X-Gateway-* / X-Internal-* header a client could use to impersonate the gateway.
     */
    static void stripTrustedHeaders(HttpHeaders headers) {
        headers.remove("X-User-Id");
        headers.remove("X-User-Roles");
        List<String> forged = headers.keySet().stream()
                .filter(name -> {
                    String lower = name.toLowerCase(Locale.ROOT);
                    return lower.startsWith("x-gateway-") || lower.startsWith("x-internal-");
                })
                .toList();
        forged.forEach(headers::remove);
    }

    @Override
    public Mono<Void> filter(ServerWebExchange exchange, GatewayFilterChain chain) {
        // Identity headers are a private gateway-to-service contract. Remove any values
        // supplied by clients before either the public-route bypass or JWT validation.
        ServerHttpRequest request = exchange.getRequest().mutate()
                .headers(JwtAuthenticationFilter::stripTrustedHeaders)
                .build();
        exchange = exchange.mutate().request(request).build();
        String path = request.getURI().getRawPath();

        // Logout uses the refresh credential in its body even when the access token is expired.
        if (isPublic(path) || HttpMethod.OPTIONS.equals(request.getMethod())
                || (HttpMethod.POST.equals(request.getMethod()) && "/api/auth/logout".equals(path))) {
            return chain.filter(exchange);
        }

        boolean safePath = !containsTraversal(path);
        boolean isGet = HttpMethod.GET.equals(request.getMethod());
        boolean placeRead = isGet && safePath
                && ("/api/categories".equals(path) || "/api/areas".equals(path) || "/api/amenities".equals(path) || pathMatcher.match("/api/categories/{id}/attributes", path)
                    || "/api/places".equals(path) || pathMatcher.match("/api/places/{id}", path)
                    || pathMatcher.match("/api/places/{id}/posts", path)
                    || pathMatcher.match("/api/places/{id}/rating", path)
                    || pathMatcher.match("/api/places/{id}/attributes", path)
                    || pathMatcher.match("/api/places/{id}/self-declared", path)
                    || pathMatcher.match("/api/places/{id}/fanpage-profile", path)
                    || pathMatcher.match("/api/places/{id}/redirect", path)
                    || pathMatcher.match("/api/places/{id}/promotions", path)
                    || pathMatcher.match("/api/pages/{id}/promotions", path)
                    || pathMatcher.match("/api/promotions/{id}", path));
        boolean postRead = isGet && safePath
                && pathMatcher.match("/api/posts/{id}", path)
                && !List.of("/api/posts/search", "/api/posts/batch").contains(path);
        boolean mediaContentRead = isGet && safePath
                && pathMatcher.match("/api/media/{id}/content/**", path);
        boolean reviewRatingSummaryRead = isGet && safePath
                && (pathMatcher.match("/api/reviews/{id}/rating-summary", path)
                    || pathMatcher.match("/api/reviews/{id}/fanpage-replies", path));
        boolean optionalRead = placeRead || postRead || mediaContentRead || reviewRatingSummaryRead;
        if (optionalRead && !request.getHeaders().containsKey(HttpHeaders.AUTHORIZATION)) {
            return chain.filter(exchange);
        }

        boolean socketUpgrade = isGet
                && "websocket".equalsIgnoreCase(request.getHeaders().getUpgrade())
                && ("/ws/websocket".equals(path) || "/ws-notifications/websocket".equals(path));
        List<String> protocols = socketUpgrade
                ? request.getHeaders().getOrEmpty(WEBSOCKET_PROTOCOL_HEADER).stream()
                        .flatMap(value -> Arrays.stream(value.split(","))).map(String::trim).toList()
                : List.of();
        // Optional reads use the Authorization header only, never the WebSocket credential.
        String token = optionalRead ? bearerToken(request) : resolveToken(request, protocols);
        if (token == null || !jwtTokenProvider.validateAccessToken(token)) {
            return unauthorized(exchange);
        }

        String userId = jwtTokenProvider.getUserId(token);
        List<String> roles = jwtTokenProvider.getRoles(token);
        if (ActuatorAccessPolicy.isActuatorPath(path) && !ActuatorAccessPolicy.hasAdminRole(roles)) {
            return forbidden(exchange);
        }
        String rolesHeader = roles == null ? "" : String.join(",", roles);
        long issuedAt = Instant.now().getEpochSecond();
        String signature = trustSignature.sign(userId, rolesHeader, issuedAt);

        ServerHttpRequest mutatedRequest = request.mutate()
                .headers(headers -> {
                    if (socketUpgrade) {
                        // Keep the credential out of upstream requests and protocol negotiation.
                        List<String> negotiated = protocols.stream()
                                .filter(protocol -> !protocol.startsWith(WEBSOCKET_AUTH_PREFIX)).toList();
                        if (negotiated.isEmpty()) {
                            headers.remove(WEBSOCKET_PROTOCOL_HEADER);
                        } else {
                            headers.set(WEBSOCKET_PROTOCOL_HEADER, String.join(", ", negotiated));
                        }
                    }
                    headers.set("X-User-Id", userId);
                    headers.set("X-User-Roles", rolesHeader);
                    headers.set(GatewayTrustSignature.TIMESTAMP_HEADER, Long.toString(issuedAt));
                    headers.set(GatewayTrustSignature.SIGNATURE_HEADER, signature);
                })
                .build();

        ServerWebExchange authenticatedExchange = exchange.mutate().request(mutatedRequest).build();
        authenticatedExchange.getAttributes().put(AUTHENTICATED_USER_ID_ATTR, userId);
        preventSharedCaching(authenticatedExchange);
        return chain.filter(authenticatedExchange);
    }

    /**
     * A response built for one signed-in viewer (privacy-filtered posts, feeds, profiles) must not
     * be served to another viewer by a browser or proxy cache. Upstream Cache-Control wins when set.
     */
    static void preventSharedCaching(ServerWebExchange exchange) {
        exchange.getResponse().beforeCommit(() -> {
            HttpHeaders headers = exchange.getResponse().getHeaders();
            if (!headers.containsKey(HttpHeaders.CACHE_CONTROL)) {
                headers.setCacheControl("no-store, private");
            }
            List<String> vary = headers.getVary();
            if (vary.stream().noneMatch(HttpHeaders.AUTHORIZATION::equalsIgnoreCase)) {
                headers.add(HttpHeaders.VARY, HttpHeaders.AUTHORIZATION);
            }
            return Mono.empty();
        });
    }

    private boolean isPublic(String path) {
        if (ActuatorAccessPolicy.isActuatorPath(path)) {
            return ActuatorAccessPolicy.isPublicActuatorPath(path);
        }
        return !containsTraversal(path)
                && PUBLIC_PATTERNS.stream().anyMatch(pattern -> pathMatcher.match(pattern, path));
    }

    private static boolean containsTraversal(String path) {
        if (path == null) {
            return true;
        }
        String lower = path.toLowerCase(Locale.ROOT);
        return lower.contains("..")
                || lower.contains(";")
                || lower.contains("\\")
                || lower.contains("%2e")
                || lower.contains("%2f")
                || lower.contains("%5c");
    }

    private String bearerToken(ServerHttpRequest request) {
        String header = request.getHeaders().getFirst(HttpHeaders.AUTHORIZATION);
        return header != null && header.startsWith("Bearer ") ? header.substring(7) : null;
    }

    private String resolveToken(ServerHttpRequest request, List<String> protocols) {
        String bearer = bearerToken(request);
        if (bearer != null) return bearer;
        List<String> tokens = protocols.stream()
                .filter(protocol -> protocol.startsWith(WEBSOCKET_AUTH_PREFIX))
                .map(protocol -> protocol.substring(WEBSOCKET_AUTH_PREFIX.length())).toList();
        return tokens.size() == 1 ? tokens.get(0) : null;
    }

    private Mono<Void> unauthorized(ServerWebExchange exchange) {
        return GatewayErrorWriter.writeError(
                exchange,
                HttpStatus.UNAUTHORIZED,
                "UNAUTHENTICATED",
                "Missing or invalid access token"
        );
    }

    private Mono<Void> forbidden(ServerWebExchange exchange) {
        return GatewayErrorWriter.writeError(
                exchange,
                HttpStatus.FORBIDDEN,
                "PERMISSION_DENIED",
                "Admin role is required to access this actuator endpoint"
        );
    }

    @Override
    public int getOrder() {
        return -100;
    }
}
