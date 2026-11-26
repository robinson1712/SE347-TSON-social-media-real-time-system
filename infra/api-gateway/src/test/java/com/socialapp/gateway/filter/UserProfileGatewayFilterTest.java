package com.socialapp.gateway.filter;

import com.socialapp.common.security.JwtTokenProvider;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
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

class UserProfileGatewayFilterTest {

    private static final String SECRET = "test-secret-that-is-at-least-256-bits-long-for-hmac-sha-256";

    private JwtTokenProvider tokenProvider;
    private JwtAuthenticationFilter filter;
    private GatewayFilterChain chain;

    @BeforeEach
    void setUp() {
        tokenProvider = new JwtTokenProvider(SECRET, 60_000, 60_000);
        filter = new JwtAuthenticationFilter(tokenProvider);
        chain = mock(GatewayFilterChain.class);
        when(chain.filter(any())).thenReturn(Mono.empty());
    }

    @ParameterizedTest
    @ValueSource(strings = {"/api/users/me", "/api/users/me/avatar", "/api/users/me/cover"})
    void pb63Ac3_profileWritesRejectGuestAndBindIdentityStrictlyToCallerToken(String path) {
        var guest = MockServerWebExchange.from(MockServerHttpRequest.put(path)
                .header("X-User-Id", "user-a")
                .header("X-User-Roles", "ADMIN")
                .build());
        filter.filter(guest, chain).block();
        assertThat(guest.getResponse().getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        verify(chain, never()).filter(any());

        String tokenB = tokenProvider.generateAccessToken("user-b", List.of("USER"));
        var callerB = MockServerWebExchange.from(MockServerHttpRequest.put(path)
                .header("Authorization", "Bearer " + tokenB)
                .header("X-User-Id", "user-a")
                .build());
        filter.filter(callerB, chain).block();
        var forwarded = ArgumentCaptor.forClass(ServerWebExchange.class);
        verify(chain).filter(forwarded.capture());
        assertThat(forwarded.getValue().getRequest().getHeaders().getFirst("X-User-Id")).isEqualTo("user-b");
    }

    @Test
    void pb63Ac1_profileReadRequiresValidAccessTokenAndForwardsViewerIdentity() {
        var guest = MockServerWebExchange.from(MockServerHttpRequest.get("/api/users/user-a")
                .header("X-User-Id", "user-a").build());
        filter.filter(guest, chain).block();
        assertThat(guest.getResponse().getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        verify(chain, never()).filter(any());

        String tokenB = tokenProvider.generateAccessToken("user-b", List.of("USER"));
        var callerB = MockServerWebExchange.from(MockServerHttpRequest.get("/api/users/user-a")
                .header("Authorization", "Bearer " + tokenB)
                .header("X-User-Id", "user-a").build());
        filter.filter(callerB, chain).block();
        var forwarded = ArgumentCaptor.forClass(ServerWebExchange.class);
        verify(chain).filter(forwarded.capture());
        assertThat(forwarded.getValue().getRequest().getHeaders().getFirst("X-User-Id")).isEqualTo("user-b");
    }
}
