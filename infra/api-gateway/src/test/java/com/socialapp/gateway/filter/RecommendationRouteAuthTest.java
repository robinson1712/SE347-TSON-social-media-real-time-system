package com.socialapp.gateway.filter;

import com.socialapp.common.security.JwtTokenProvider;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.cloud.gateway.filter.GatewayFilterChain;
import org.springframework.http.HttpStatus;
import org.springframework.mock.http.server.reactive.MockServerHttpRequest;
import org.springframework.mock.web.server.MockServerWebExchange;
import org.springframework.web.server.ServerWebExchange;
import reactor.core.publisher.Mono;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** "Gu của bạn" endpoints are never public, and the caller's identity comes only from the JWT. */
class RecommendationRouteAuthTest {

    private JwtTokenProvider tokenProvider;
    private JwtAuthenticationFilter filter;
    private GatewayFilterChain chain;

    @BeforeEach
    void setUp() {
        tokenProvider = new JwtTokenProvider("test-secret-that-is-at-least-256-bits-long-for-hmac-sha-256", 60_000, 60_000);
        filter = new JwtAuthenticationFilter(tokenProvider);
        chain = mock(GatewayFilterChain.class);
        when(chain.filter(any())).thenReturn(Mono.empty());
    }

    @Test
    void tasteReadWithoutJwtIsRejectedEvenWhenAnIdentityHeaderIsSpoofed() {
        var exchange = MockServerWebExchange.from(MockServerHttpRequest.get("/api/recommendations/me/taste")
                .header("X-User-Id", "someone-else").build());

        filter.filter(exchange, chain).block();

        assertThat(exchange.getResponse().getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        verify(chain, never()).filter(any());
    }

    @Test
    void tasteCorrectionWithoutJwtIsRejected() {
        var exchange = MockServerWebExchange.from(
                MockServerHttpRequest.put("/api/recommendations/me/taste/aspects/quiet-space").build());

        filter.filter(exchange, chain).block();

        assertThat(exchange.getResponse().getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        verify(chain, never()).filter(any());
    }

    @Test
    void tasteReadForwardsOnlyTheIdentityFromTheToken() {
        String token = tokenProvider.generateAccessToken("alice", List.of("USER"));
        var exchange = MockServerWebExchange.from(MockServerHttpRequest.get("/api/recommendations/me/taste")
                .header("Authorization", "Bearer " + token).header("X-User-Id", "someone-else").build());

        filter.filter(exchange, chain).block();

        ArgumentCaptor<ServerWebExchange> forwarded = ArgumentCaptor.forClass(ServerWebExchange.class);
        verify(chain).filter(forwarded.capture());
        assertThat(forwarded.getValue().getRequest().getHeaders().getFirst("X-User-Id")).isEqualTo("alice");
    }

    @Test
    void reviewAssistRoutePrecedesGeneralRecommendationRouteWithTightRateLimitAndRequiresJwt() throws Exception {
        var loaded = new org.springframework.boot.env.YamlPropertySourceLoader()
                .load("application", new org.springframework.core.io.ClassPathResource("application.yml"));
        var env = new org.springframework.core.env.StandardEnvironment();
        loaded.forEach(env.getPropertySources()::addLast);
        var binder = org.springframework.boot.context.properties.bind.Binder.get(env);
        var gatewayProps = binder.bind("spring.cloud.gateway",
                org.springframework.cloud.gateway.config.GatewayProperties.class).get();

        var routes = gatewayProps.getRoutes();
        int assistIdx = -1;
        int generalIdx = -1;
        for (int i = 0; i < routes.size(); i++) {
            if ("recommendation-review-assist".equals(routes.get(i).getId())) assistIdx = i;
            if ("recommendation-service".equals(routes.get(i).getId())) generalIdx = i;
        }
        assertThat(assistIdx).isGreaterThanOrEqualTo(0);
        assertThat(generalIdx).isGreaterThan(assistIdx);

        var assistRoute = routes.get(assistIdx);
        assertThat(assistRoute.getUri().toString()).isEqualTo("lb://RECOMMENDATION-SERVICE");
        assertThat(assistRoute.getPredicates())
                .anySatisfy(p -> assertThat(p.getArgs().values()).contains("/api/recommendations/review-assist/**"));
        assertThat(assistRoute.getFilters())
                .anySatisfy(f -> {
                    assertThat(f.getName()).isEqualTo("RequestRateLimiter");
                    assertThat(f.getArgs()).containsEntry("redis-rate-limiter.replenishRate", "1");
                    assertThat(f.getArgs()).containsEntry("redis-rate-limiter.burstCapacity", "3");
                });

        var unauth = MockServerWebExchange.from(
                MockServerHttpRequest.post("/api/recommendations/review-assist/scores").build());
        filter.filter(unauth, chain).block();
        assertThat(unauth.getResponse().getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        verify(chain, never()).filter(any());
    }
}
