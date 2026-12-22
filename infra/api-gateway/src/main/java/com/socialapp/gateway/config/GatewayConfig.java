package com.socialapp.gateway.config;

import com.socialapp.common.security.JwtTokenProvider;
import com.socialapp.gateway.ratelimit.AuthSlidingWindowRateLimiter;
import com.socialapp.gateway.ratelimit.InMemorySlidingWindowRateLimiter;
import com.socialapp.gateway.ratelimit.RedisSlidingWindowRateLimiter;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.cloud.gateway.filter.ratelimit.KeyResolver;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import org.springframework.data.redis.core.ReactiveStringRedisTemplate;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.reactive.CorsWebFilter;
import org.springframework.web.cors.reactive.UrlBasedCorsConfigurationSource;
import org.springframework.web.util.pattern.PathPatternParser;
import reactor.core.publisher.Mono;

import java.time.Clock;
import java.time.Duration;
import java.util.Arrays;
import java.util.List;

@Configuration
public class GatewayConfig {

    @Bean
    @ConditionalOnMissingBean
    public Clock gatewayClock() {
        return Clock.systemUTC();
    }

    /**
     * JwtTokenProvider is a plain POJO (jjwt only, no servlet dependency), so it is
     * safe to instantiate directly on the reactive (WebFlux) stack used by the gateway
     * without pulling in common-lib's servlet-based beans.
     */
    @Bean
    public JwtTokenProvider jwtTokenProvider(
            @Value("${jwt.secret:" + JwtTokenProvider.KNOWN_DEFAULT_SECRET + "}") String secret,
            @Value("${jwt.access-expiration-ms:900000}") long accessExp,
            @Value("${jwt.refresh-expiration-ms:604800000}") long refreshExp,
            Environment environment) {
        JwtTokenProvider.validateSecret(secret, environment);
        return new JwtTokenProvider(secret, accessExp, refreshExp, environment);
    }

    @Bean
    public TrustedProxyClientIpResolver trustedProxyClientIpResolver(
            @Value("${app.security.trusted-proxies:127.0.0.1,::1}") String trustedProxies) {
        return new TrustedProxyClientIpResolver(trustedProxies);
    }

    @Bean
    @ConditionalOnMissingBean
    public AuthSlidingWindowRateLimiter authSlidingWindowRateLimiter(
            ObjectProvider<ReactiveStringRedisTemplate> redisTemplateProvider,
            Clock gatewayClock,
            @Value("${app.rate-limit.auth.max-requests:10}") int maxRequests,
            @Value("${app.rate-limit.auth.window-seconds:60}") long windowSeconds,
            @Value("${app.rate-limit.auth.storage:redis}") String storage) {
        Duration window = Duration.ofSeconds(windowSeconds);
        InMemorySlidingWindowRateLimiter localLimiter = new InMemorySlidingWindowRateLimiter(maxRequests, window, gatewayClock);
        ReactiveStringRedisTemplate redisTemplate = redisTemplateProvider.getIfAvailable();
        if ("memory".equalsIgnoreCase(storage) || redisTemplate == null) {
            return localLimiter;
        }
        return new RedisSlidingWindowRateLimiter(redisTemplate, localLimiter, maxRequests, window, gatewayClock);
    }

    @Bean
    public CorsWebFilter corsWebFilter(
            @Value("${app.cors.allowed-origins:http://localhost:3000}") String configuredOrigins) {
        List<String> allowedOrigins = Arrays.stream(configuredOrigins.split(",", -1))
                .map(String::trim)
                .filter(value -> !value.isEmpty())
                .toList();
        if (allowedOrigins.isEmpty() || allowedOrigins.contains("*")) {
            throw new IllegalStateException("Configure explicit app.cors.allowed-origins; wildcard CORS is not allowed");
        }

        CorsConfiguration corsConfig = new CorsConfiguration();
        corsConfig.setAllowedOrigins(allowedOrigins);
        corsConfig.setMaxAge(3600L);
        corsConfig.setAllowedMethods(List.of("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"));
        corsConfig.setAllowedHeaders(List.of("Authorization", "Content-Type", "Accept", "Origin", "X-Requested-With", "Idempotency-Key", "X-Request-Id"));
        corsConfig.setExposedHeaders(List.of("Retry-After", "X-Request-Id"));
        corsConfig.setAllowCredentials(true);

        UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource(new PathPatternParser());
        source.registerCorsConfiguration("/**", corsConfig);
        return new CorsWebFilter(source);
    }

    /**
     * Resolves the Redis rate-limiter bucket key for non-auth routes.
     * JwtAuthenticationFilter runs before route filters (order -100) and, for an
     * authenticated call, has already stamped X-User-Id onto the request — so an
     * authenticated user gets one bucket per account regardless of client IP,
     * while anonymous calls fall back to the caller's trusted IP.
     */
    @Bean
    public KeyResolver userOrIpKeyResolver(TrustedProxyClientIpResolver clientIpResolver) {
        return exchange -> {
            String userId = exchange.getRequest().getHeaders().getFirst("X-User-Id");
            if (userId != null && !userId.isBlank()) {
                return Mono.just("user:" + userId);
            }
            return Mono.just("ip:" + clientIpResolver.resolve(exchange.getRequest()));
        };
    }
}
