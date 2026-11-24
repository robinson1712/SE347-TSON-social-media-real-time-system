package com.socialapp.gateway.filter;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.security.JwtTokenProvider;
import org.springframework.cloud.gateway.filter.GatewayFilterChain;
import org.springframework.cloud.gateway.filter.GlobalFilter;
import org.springframework.core.Ordered;
import org.springframework.core.io.buffer.DataBuffer;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.server.reactive.ServerHttpRequest;
import org.springframework.http.server.reactive.ServerHttpResponse;
import org.springframework.stereotype.Component;
import org.springframework.util.AntPathMatcher;
import org.springframework.web.server.ServerWebExchange;
import reactor.core.publisher.Mono;

import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.List;

/**
 * Validates the JWT on every request that is not explicitly public, then forwards
 * the caller identity downstream via X-User-Id / X-User-Roles headers so that
 * business services never need to parse JWTs themselves.
 */
@Component
public class JwtAuthenticationFilter implements GlobalFilter, Ordered {

    private static final String WEBSOCKET_PROTOCOL_HEADER = "Sec-WebSocket-Protocol";
    private static final String WEBSOCKET_AUTH_PREFIX = "auth.";
    private static final List<String> PUBLIC_PATTERNS = List.of(
            "/api/auth/register",
            "/api/auth/login",
            "/api/auth/refresh",
            "/api/auth/password-reset/request",
            "/api/auth/password-reset/confirm",
            "/actuator/**",
            "/eureka/**",
            // Aggregated Swagger UI (see application.yml's springdoc.swagger-ui.urls)
            // and the per-service /docs/**/v3/api-docs routes it fetches from.
            "/swagger-ui.html",
            "/swagger-ui/**",
            "/webjars/**",
            "/v3/api-docs/**",
            "/docs/**"
    );

    private final JwtTokenProvider jwtTokenProvider;
    private final ObjectMapper objectMapper = new ObjectMapper();
    private final AntPathMatcher pathMatcher = new AntPathMatcher();

    public JwtAuthenticationFilter(JwtTokenProvider jwtTokenProvider) {
        this.jwtTokenProvider = jwtTokenProvider;
    }

    @Override
    public Mono<Void> filter(ServerWebExchange exchange, GatewayFilterChain chain) {
        // Identity headers are a private gateway-to-service contract. Remove any values
        // supplied by clients before either the public-route bypass or JWT validation.
        ServerHttpRequest request = exchange.getRequest().mutate()
                .headers(headers -> {
                    headers.remove("X-User-Id");
                    headers.remove("X-User-Roles");
                })
                .build();
        exchange = exchange.mutate().request(request).build();
        String path = request.getURI().getPath();

        // Logout uses the refresh credential in its body even when the access token is expired.
        if (isPublic(path) || HttpMethod.OPTIONS.equals(request.getMethod())
                || (HttpMethod.POST.equals(request.getMethod()) && "/api/auth/logout".equals(path))) {
            return chain.filter(exchange);
        }

        boolean placeRead = HttpMethod.GET.equals(request.getMethod())
                && ("/api/categories".equals(path) || pathMatcher.match("/api/categories/{id}/attributes", path)
                    || "/api/places".equals(path) || pathMatcher.match("/api/places/{id}", path)
                    || pathMatcher.match("/api/places/{id}/posts", path)
                    || pathMatcher.match("/api/places/{id}/rating", path));
        boolean postRead = HttpMethod.GET.equals(request.getMethod())
                && pathMatcher.match("/api/posts/{id}", path)
                && !List.of("/api/posts/search", "/api/posts/batch").contains(path);
        boolean optionalRead = placeRead || postRead;
        if (optionalRead && !request.getHeaders().containsKey(HttpHeaders.AUTHORIZATION)) {
            return chain.filter(exchange);
        }

        boolean socketUpgrade = HttpMethod.GET.equals(request.getMethod())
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
        String rolesHeader = roles == null ? "" : String.join(",", roles);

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
                })
                .build();

        return chain.filter(exchange.mutate().request(mutatedRequest).build());
    }

    private boolean isPublic(String path) {
        return PUBLIC_PATTERNS.stream().anyMatch(pattern -> pathMatcher.match(pattern, path));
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
        ServerHttpResponse response = exchange.getResponse();
        response.setStatusCode(HttpStatus.UNAUTHORIZED);
        response.getHeaders().setContentType(MediaType.APPLICATION_JSON);
        try {
            byte[] bytes = objectMapper.writeValueAsBytes(ApiResponse.error("Missing or invalid access token"));
            DataBuffer buffer = response.bufferFactory().wrap(bytes);
            return response.writeWith(Mono.just(buffer));
        } catch (Exception e) {
            byte[] fallback = "{\"success\":false,\"message\":\"Unauthorized\"}".getBytes(StandardCharsets.UTF_8);
            return response.writeWith(Mono.just(response.bufferFactory().wrap(fallback)));
        }
    }

    @Override
    public int getOrder() {
        return -100;
    }
}
