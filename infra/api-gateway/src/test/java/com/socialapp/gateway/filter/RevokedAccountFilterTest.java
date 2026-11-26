package com.socialapp.gateway.filter;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.cloud.gateway.filter.GatewayFilterChain;
import org.springframework.data.redis.core.ReactiveStringRedisTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.mock.http.server.reactive.MockServerHttpRequest;
import org.springframework.mock.web.server.MockServerWebExchange;
import reactor.core.publisher.Mono;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class RevokedAccountFilterTest {

    private ReactiveStringRedisTemplate redis;
    private GatewayFilterChain chain;

    @BeforeEach
    void setUp() {
        redis = mock(ReactiveStringRedisTemplate.class);
        chain = mock(GatewayFilterChain.class);
        when(chain.filter(any())).thenReturn(Mono.empty());
    }

    private static MockServerWebExchange authenticated(String userId) {
        MockServerWebExchange exchange = MockServerWebExchange.from(MockServerHttpRequest.get("/api/posts/feed").build());
        exchange.getAttributes().put(JwtAuthenticationFilter.AUTHENTICATED_USER_ID_ATTR, userId);
        return exchange;
    }

    @Test
    void bannedAccountWithValidAccessToken_isRejectedWith401() {
        when(redis.hasKey("auth:revoked-account:banned-user")).thenReturn(Mono.just(true));
        MockServerWebExchange exchange = authenticated("banned-user");

        new RevokedAccountFilter(redis, true).filter(exchange, chain).block();

        assertThat(exchange.getResponse().getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(exchange.getResponse().getBodyAsString().block()).contains("ACCOUNT_DISABLED");
        verify(chain, never()).filter(any());
    }

    @Test
    void activeAccount_passesThrough() {
        when(redis.hasKey("auth:revoked-account:alice")).thenReturn(Mono.just(false));
        MockServerWebExchange exchange = authenticated("alice");

        new RevokedAccountFilter(redis, true).filter(exchange, chain).block();

        verify(chain).filter(exchange);
    }

    @Test
    void anonymousRequest_skipsRedis() {
        MockServerWebExchange exchange = MockServerWebExchange.from(MockServerHttpRequest.get("/api/places").build());

        new RevokedAccountFilter(redis, true).filter(exchange, chain).block();

        verify(redis, never()).hasKey(anyString());
        verify(chain).filter(exchange);
    }

    @Test
    void redisFailure_failsOpen() {
        when(redis.hasKey(anyString())).thenReturn(Mono.error(new IllegalStateException("redis down")));
        MockServerWebExchange exchange = authenticated("alice");

        new RevokedAccountFilter(redis, true).filter(exchange, chain).block();

        verify(chain).filter(exchange);
    }

    @Test
    void disabledOrWithoutRedis_passesThrough() {
        MockServerWebExchange exchange = authenticated("alice");
        new RevokedAccountFilter(redis, false).filter(exchange, chain).block();
        new RevokedAccountFilter((ReactiveStringRedisTemplate) null, true).filter(exchange, chain).block();

        verify(redis, never()).hasKey(anyString());
    }
}
