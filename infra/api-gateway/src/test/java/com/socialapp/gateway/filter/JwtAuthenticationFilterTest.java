package com.socialapp.gateway.filter;

import com.socialapp.common.security.JwtTokenProvider;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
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

class JwtAuthenticationFilterTest {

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

    @Test
    void stripsClientIdentityHeadersBeforePublicRouteBypass() {
        MockServerWebExchange exchange = MockServerWebExchange.from(
                MockServerHttpRequest.get("/api/auth/login")
                        .header("X-User-Id", "admin")
                        .header("X-User-Roles", "ADMIN")
                        .build());

        filter.filter(exchange, chain).block();

        org.mockito.ArgumentCaptor<ServerWebExchange> forwarded = org.mockito.ArgumentCaptor.forClass(ServerWebExchange.class);
        verify(chain).filter(forwarded.capture());
        assertThat(forwarded.getValue().getRequest().getHeaders().getFirst("X-User-Id")).isNull();
        assertThat(forwarded.getValue().getRequest().getHeaders().getFirst("X-User-Roles")).isNull();
    }

    @Test
    void overwritesClientIdentityWithValidatedAccessTokenClaims() {
        String token = tokenProvider.generateAccessToken("alice", List.of("USER"));
        MockServerWebExchange exchange = MockServerWebExchange.from(
                MockServerHttpRequest.get("/api/users/me")
                        .header("Authorization", "Bearer " + token)
                        .header("X-User-Id", "admin")
                        .header("X-User-Roles", "ADMIN")
                        .build());

        filter.filter(exchange, chain).block();

        org.mockito.ArgumentCaptor<ServerWebExchange> forwarded = org.mockito.ArgumentCaptor.forClass(ServerWebExchange.class);
        verify(chain).filter(forwarded.capture());
        assertThat(forwarded.getValue().getRequest().getHeaders().getFirst("X-User-Id")).isEqualTo("alice");
        assertThat(forwarded.getValue().getRequest().getHeaders().getFirst("X-User-Roles")).isEqualTo("USER");
    }

    @Test
    void rejectsRefreshTokensForProtectedRoutes() {
        String refresh = tokenProvider.generateRefreshToken("alice");
        MockServerWebExchange exchange = MockServerWebExchange.from(
                MockServerHttpRequest.get("/api/users/me").header("Authorization", "Bearer " + refresh).build());

        filter.filter(exchange, chain).block();

        assertThat(exchange.getResponse().getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        verify(chain, never()).filter(any());
    }

    @Test
    void authenticatesNativeSocketAndOnlyForwardsStompProtocols() {
        String access = tokenProvider.generateAccessToken("alice", List.of("USER"));
        MockServerWebExchange exchange = MockServerWebExchange.from(
                MockServerHttpRequest.get("/ws/websocket")
                        .header("Upgrade", "websocket")
                        .header("Sec-WebSocket-Protocol", "v12.stomp, auth." + access, "v11.stomp")
                        .build());
        filter.filter(exchange, chain).block();

        var forwarded = org.mockito.ArgumentCaptor.forClass(ServerWebExchange.class);
        verify(chain).filter(forwarded.capture());
        var headers = forwarded.getValue().getRequest().getHeaders();
        assertThat(headers.getFirst("X-User-Id")).isEqualTo("alice");
        assertThat(headers.getFirst("Sec-WebSocket-Protocol")).isEqualTo("v12.stomp, v11.stomp");
    }

    @Test
    void acceptsLogoutWithoutAnAccessTokenSoAuthServiceCanRevokeTheRefreshToken() {
        var exchange = MockServerWebExchange.from(MockServerHttpRequest.post("/api/auth/logout").build());
        filter.filter(exchange, chain).block();
        verify(chain).filter(any());
    }

    @Test
    void allowsGuestPlaceReadsButStripsSpoofedIdentity() {
        for (String path : List.of("/api/places/place-1", "/api/places/place-1/posts", "/api/places/place-1/rating")) {
            var exchange = MockServerWebExchange.from(MockServerHttpRequest.get(path)
                    .header("X-User-Id", "admin").header("X-User-Roles", "ADMIN").build());
            filter.filter(exchange, chain).block();
            var forwarded = org.mockito.ArgumentCaptor.forClass(ServerWebExchange.class);
            verify(chain).filter(forwarded.capture());
            var headers = forwarded.getValue().getRequest().getHeaders();
            assertThat(headers.getFirst("X-User-Id")).isNull();
            assertThat(headers.getFirst("X-User-Roles")).isNull();
            org.mockito.Mockito.clearInvocations(chain);
        }
    }

    @Test
    void keepsValidViewerIdentityForPlacePostsAndDoesNotIgnoreAnInvalidToken() {
        String access = tokenProvider.generateAccessToken("alice", List.of("USER"));
        var exchange = MockServerWebExchange.from(MockServerHttpRequest.get("/api/places/place-1/posts")
                .header("Authorization", "Bearer " + access).build());
        filter.filter(exchange, chain).block();
        var forwarded = org.mockito.ArgumentCaptor.forClass(ServerWebExchange.class);
        verify(chain).filter(forwarded.capture());
        assertThat(forwarded.getValue().getRequest().getHeaders().getFirst("X-User-Id")).isEqualTo("alice");

        org.mockito.Mockito.clearInvocations(chain);
        var invalid = MockServerWebExchange.from(MockServerHttpRequest.get("/api/places/place-1/posts")
                .header("Authorization", "Bearer invalid").build());
        filter.filter(invalid, chain).block();
        assertThat(invalid.getResponse().getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        verify(chain, never()).filter(any());
    }

    @Test
    void requiresAuthenticationForPlaceManagementAndProposalCreation() {
        for (var request : List.of(MockServerHttpRequest.patch("/api/places/place-1"),
                MockServerHttpRequest.delete("/api/places/place-1"),
                MockServerHttpRequest.post("/api/place-proposals"),
                MockServerHttpRequest.get("/api/places/place-1/private"),
                MockServerHttpRequest.get("/api/place-proposals"))) {
            var exchange = MockServerWebExchange.from(request.build());
            filter.filter(exchange, chain).block();
            assertThat(exchange.getResponse().getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        }
        verify(chain, never()).filter(any());
    }
}
