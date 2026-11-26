package com.socialapp.gateway.filter;

import com.socialapp.common.security.JwtTokenProvider;
import com.socialapp.gateway.config.TrustedProxyClientIpResolver;
import com.socialapp.gateway.ratelimit.AuthSlidingWindowRateLimiter;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.cloud.gateway.filter.GatewayFilterChain;
import org.springframework.cloud.gateway.filter.GlobalFilter;
import org.springframework.core.Ordered;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.server.reactive.ServerHttpRequest;
import org.springframework.http.server.reactive.ServerHttpResponse;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ServerWebExchange;
import reactor.core.publisher.Mono;

/**
 * Enforces the PB-29 AC1 60-second sliding-window rate limit (10 requests per
 * client) exclusively on {@code /api/auth/**}.
 * <p>
 * Client identity uses the verified authenticated user ID when present (either
 * stamped by {@link JwtAuthenticationFilter} or extracted from a valid Bearer
 * access token) and falls back to the trusted source IP address otherwise.
 * Non-auth routes such as WebSocket STOMP ({@code /ws/**}) and multipart media
 * uploads ({@code /api/media/**}) bypass this limiter completely.
 */
@Component
public class AuthSlidingWindowRateLimitFilter implements GlobalFilter, Ordered {

    public static final String RATE_LIMITED_CODE = "RATE_LIMITED";
    public static final String HEADER_LIMIT = "X-RateLimit-Limit";
    public static final String HEADER_REMAINING = "X-RateLimit-Remaining";

    private final AuthSlidingWindowRateLimiter rateLimiter;
    private final TrustedProxyClientIpResolver clientIpResolver;
    private final JwtTokenProvider jwtTokenProvider;
    private final boolean enabled;

    public AuthSlidingWindowRateLimitFilter(
            AuthSlidingWindowRateLimiter rateLimiter,
            TrustedProxyClientIpResolver clientIpResolver,
            JwtTokenProvider jwtTokenProvider,
            @Value("${app.rate-limit.auth.enabled:true}") boolean enabled) {
        this.rateLimiter = rateLimiter;
        this.clientIpResolver = clientIpResolver;
        this.jwtTokenProvider = jwtTokenProvider;
        this.enabled = enabled;
    }

    @Override
    public Mono<Void> filter(ServerWebExchange exchange, GatewayFilterChain chain) {
        if (!enabled) {
            return chain.filter(exchange);
        }
        ServerHttpRequest request = exchange.getRequest();
        String path = request.getURI().getPath();
        if (!isAuthPath(path) || HttpMethod.OPTIONS.equals(request.getMethod())) {
            return chain.filter(exchange);
        }

        String clientKey = resolveClientKey(exchange);
        return rateLimiter.tryAcquire(clientKey)
                .flatMap(decision -> {
                    ServerHttpResponse response = exchange.getResponse();
                    response.getHeaders().set(HEADER_LIMIT, Integer.toString(decision.limit()));
                    response.getHeaders().set(HEADER_REMAINING, Integer.toString(decision.remaining()));
                    if (decision.allowed()) {
                        return chain.filter(exchange);
                    }
                    response.getHeaders().set(HttpHeaders.RETRY_AFTER, Long.toString(decision.retryAfterSeconds()));
                    return GatewayErrorWriter.writeError(
                            exchange,
                            HttpStatus.TOO_MANY_REQUESTS,
                            RATE_LIMITED_CODE,
                            "Too many authentication requests. Please retry after " + decision.retryAfterSeconds() + " seconds."
                    );
                });
    }

    @Override
    public int getOrder() {
        return -90;
    }

    static boolean isAuthPath(String path) {
        return path != null && ("/api/auth".equals(path) || path.startsWith("/api/auth/"));
    }

    String resolveClientKey(ServerWebExchange exchange) {
        Object authenticatedUserId = exchange.getAttribute(JwtAuthenticationFilter.AUTHENTICATED_USER_ID_ATTR);
        if (authenticatedUserId instanceof String userId && !userId.isBlank()) {
            return "user:" + userId;
        }
        String bearer = extractBearerToken(exchange.getRequest());
        if (bearer != null && jwtTokenProvider.validateAccessToken(bearer)) {
            String userId = jwtTokenProvider.getUserId(bearer);
            if (userId != null && !userId.isBlank()) {
                return "user:" + userId;
            }
        }
        return "ip:" + clientIpResolver.resolve(exchange.getRequest());
    }

    private static String extractBearerToken(ServerHttpRequest request) {
        String header = request.getHeaders().getFirst(HttpHeaders.AUTHORIZATION);
        return header != null && header.startsWith("Bearer ") ? header.substring(7) : null;
    }
}
