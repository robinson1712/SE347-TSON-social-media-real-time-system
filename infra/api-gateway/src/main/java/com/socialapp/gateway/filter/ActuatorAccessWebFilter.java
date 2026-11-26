package com.socialapp.gateway.filter;

import com.socialapp.common.security.JwtTokenProvider;
import com.socialapp.gateway.security.ActuatorAccessPolicy;
import org.springframework.core.Ordered;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.server.reactive.ServerHttpRequest;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ServerWebExchange;
import org.springframework.web.server.WebFilter;
import org.springframework.web.server.WebFilterChain;
import reactor.core.publisher.Mono;

import java.util.List;

/**
 * Protects non-public Actuator endpoints served directly by Spring Boot WebFlux
 * (outside Gateway route {@code GlobalFilter}s). Only {@code /actuator/health},
 * {@code /actuator/health/**} and {@code /actuator/info} remain public;
 * {@code /actuator/gateway/**}, {@code /actuator/prometheus} and any other
 * actuator path require a valid {@code ADMIN} access token.
 */
@Component
public class ActuatorAccessWebFilter implements WebFilter, Ordered {

    private final JwtTokenProvider jwtTokenProvider;

    public ActuatorAccessWebFilter(JwtTokenProvider jwtTokenProvider) {
        this.jwtTokenProvider = jwtTokenProvider;
    }

    @Override
    public Mono<Void> filter(ServerWebExchange exchange, WebFilterChain chain) {
        String path = exchange.getRequest().getURI().getRawPath();
        if (!ActuatorAccessPolicy.isActuatorPath(path) || HttpMethod.OPTIONS.equals(exchange.getRequest().getMethod())) {
            return chain.filter(exchange);
        }

        ServerHttpRequest strippedRequest = exchange.getRequest().mutate()
                .headers(headers -> {
                    headers.remove("X-User-Id");
                    headers.remove("X-User-Roles");
                })
                .build();
        ServerWebExchange sanitizedExchange = exchange.mutate().request(strippedRequest).build();

        if (ActuatorAccessPolicy.isPublicActuatorPath(path)) {
            return chain.filter(sanitizedExchange);
        }

        String token = extractBearerToken(strippedRequest);
        if (token == null || !jwtTokenProvider.validateAccessToken(token)) {
            return GatewayErrorWriter.writeError(
                    sanitizedExchange,
                    HttpStatus.UNAUTHORIZED,
                    "UNAUTHENTICATED",
                    "Missing or invalid access token"
            );
        }

        List<String> roles = jwtTokenProvider.getRoles(token);
        if (!ActuatorAccessPolicy.hasAdminRole(roles)) {
            return GatewayErrorWriter.writeError(
                    sanitizedExchange,
                    HttpStatus.FORBIDDEN,
                    "PERMISSION_DENIED",
                    "Admin role is required to access this actuator endpoint"
            );
        }

        String userId = jwtTokenProvider.getUserId(token);
        String rolesHeader = roles == null ? "" : String.join(",", roles);
        ServerHttpRequest authenticatedRequest = strippedRequest.mutate()
                .headers(headers -> {
                    headers.set("X-User-Id", userId);
                    headers.set("X-User-Roles", rolesHeader);
                })
                .build();
        return chain.filter(sanitizedExchange.mutate().request(authenticatedRequest).build());
    }

    @Override
    public int getOrder() {
        return Ordered.HIGHEST_PRECEDENCE + 20;
    }

    private static String extractBearerToken(ServerHttpRequest request) {
        String header = request.getHeaders().getFirst(HttpHeaders.AUTHORIZATION);
        return header != null && header.startsWith("Bearer ") ? header.substring(7) : null;
    }
}
