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
    void activeUserAccessTokenCanCreateAPostUntilItExpires() {
        String token = tokenProvider.generateAccessToken("active-user", List.of("USER"));
        MockServerWebExchange exchange = MockServerWebExchange.from(
                MockServerHttpRequest.post("/api/posts").header("Authorization", "Bearer " + token).build());

        filter.filter(exchange, chain).block();

        org.mockito.ArgumentCaptor<ServerWebExchange> forwarded = org.mockito.ArgumentCaptor.forClass(ServerWebExchange.class);
        verify(chain).filter(forwarded.capture());
        assertThat(forwarded.getValue().getRequest().getHeaders().getFirst("X-User-Id")).isEqualTo("active-user");
        assertThat(forwarded.getValue().getRequest().getHeaders().getFirst("X-User-Roles")).isEqualTo("USER");

        String expired = new JwtTokenProvider(SECRET, -1_000, 60_000).generateAccessToken("active-user", List.of("USER"));
        MockServerWebExchange afterExpiry = MockServerWebExchange.from(
                MockServerHttpRequest.post("/api/posts").header("Authorization", "Bearer " + expired).build());

        filter.filter(afterExpiry, chain).block();

        assertThat(afterExpiry.getResponse().getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        verify(chain).filter(any());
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

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings={"/api/auth/password-reset/request","/api/auth/password-reset/confirm"})
    void passwordResetCanBeCalledWithoutJwt(String path) {
        var exchange=MockServerWebExchange.from(MockServerHttpRequest.post(path).build());
        filter.filter(exchange,chain).block();
        verify(chain).filter(any());
        assertThat(exchange.getResponse().getStatusCode()).isNotEqualTo(HttpStatus.UNAUTHORIZED);
    }

    @Test
    void passwordChangeRequiresAccessTokenAndForwardsOnlyTheTokenIdentity() {
        var anonymous = MockServerWebExchange.from(MockServerHttpRequest.post("/api/auth/password/change")
                .header("X-User-Id", "victim").build());
        filter.filter(anonymous, chain).block();
        assertThat(anonymous.getResponse().getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        verify(chain, never()).filter(any());

        String access = tokenProvider.generateAccessToken("alice", List.of("USER"));
        var signedIn = MockServerWebExchange.from(MockServerHttpRequest.post("/api/auth/password/change")
                .header("Authorization", "Bearer " + access).header("X-User-Id", "victim").build());
        filter.filter(signedIn, chain).block();
        var forwarded = org.mockito.ArgumentCaptor.forClass(ServerWebExchange.class);
        verify(chain).filter(forwarded.capture());
        assertThat(forwarded.getValue().getRequest().getHeaders().getFirst("X-User-Id")).isEqualTo("alice");
    }


    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings = {
            "/api/places/branch-a", "/api/places/branch-a/posts", "/api/places/branch-a/rating"})
    void permitsGuestPlaceDetailWithoutForwardingIdentityHeaders(String path) {
        var exchange = MockServerWebExchange.from(MockServerHttpRequest.get(path)
                .header("X-User-Id", "admin").header("X-User-Roles", "ADMIN").build());
        filter.filter(exchange, chain).block();
        var forwarded = org.mockito.ArgumentCaptor.forClass(ServerWebExchange.class);
        verify(chain).filter(forwarded.capture());
        assertThat(forwarded.getValue().getRequest().getHeaders()).doesNotContainKeys("X-User-Id", "X-User-Roles");
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings = {"/api/places", "/api/categories"})
    void permitsGuestPlaceListWithoutForwardingIdentityHeaders(String path) {
        var exchange = MockServerWebExchange.from(MockServerHttpRequest.get(path)
                .header("X-User-Id", "admin").header("X-User-Roles", "ADMIN").build());
        filter.filter(exchange, chain).block();
        var forwarded = org.mockito.ArgumentCaptor.forClass(ServerWebExchange.class);
        verify(chain).filter(forwarded.capture());
        assertThat(forwarded.getValue().getRequest().getHeaders()).doesNotContainKeys("X-User-Id", "X-User-Roles");
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings = {
            "/api/places/branch-a", "/api/places/branch-a/posts", "/api/places/branch-a/rating"})
    void validatesAuthorizationWhenPresentOnPlaceDetail(String path) {
        var exchange = MockServerWebExchange.from(MockServerHttpRequest.get(path)
                .header("Authorization", "Bearer " + tokenProvider.generateRefreshToken("alice")).build());
        filter.filter(exchange, chain).block();
        assertThat(exchange.getResponse().getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        verify(chain, never()).filter(any());
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings = {"/api/places", "/api/categories"})
    void rejectsInvalidOptionalAuthorizationOnPlaceList(String path) {
        var exchange = MockServerWebExchange.from(MockServerHttpRequest.get(path)
                .header("Authorization", "Bearer invalid").build());
        filter.filter(exchange, chain).block();
        assertThat(exchange.getResponse().getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        verify(chain, never()).filter(any());
    }

    @Test
    void optionalAuthDoesNotApplyToPlaceWritesOrUnknownChildRoutes() {
        var write = MockServerWebExchange.from(MockServerHttpRequest.patch("/api/places/branch-a").build());
        var child = MockServerWebExchange.from(MockServerHttpRequest.get("/api/places/branch-a/private").build());
        var categoryWrite = MockServerWebExchange.from(MockServerHttpRequest.post("/api/categories").build());
        var categoryChild = MockServerWebExchange.from(MockServerHttpRequest.get("/api/categories/cafe").build());
        for (var exchange : List.of(write, child, categoryWrite, categoryChild)) {
            filter.filter(exchange, chain).block();
            assertThat(exchange.getResponse().getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        }
        verify(chain, never()).filter(any());
    }
    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings={"/api/media/media-1","/api/media/media-1/content/image.png"})
    void anonymousRequestsCannotUseInternalMetadataExceptionThroughGateway(String path) {
        var exchange=MockServerWebExchange.from(MockServerHttpRequest.get(path).header("X-User-Id","alice").build());
        filter.filter(exchange,chain).block();
        assertThat(exchange.getResponse().getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        verify(chain,never()).filter(any());
    }


    @Test
    void guestPostDetailStripsForgedIdentity() {
        var exchange = MockServerWebExchange.from(MockServerHttpRequest.get("/api/posts/post-1")
                .header("X-User-Id", "author").header("X-User-Roles", "ADMIN").build());
        filter.filter(exchange, chain).block();
        var forwarded = org.mockito.ArgumentCaptor.forClass(ServerWebExchange.class);
        verify(chain).filter(forwarded.capture());
        assertThat(forwarded.getValue().getRequest().getHeaders()).doesNotContainKeys("X-User-Id", "X-User-Roles");
    }

    @Test
    void postDetailValidatesOptionalTokenInsteadOfIgnoringInvalidHeader() {
        var exchange = MockServerWebExchange.from(MockServerHttpRequest.get("/api/posts/post-1")
                .header("Authorization", "Bearer " + tokenProvider.generateRefreshToken("author")).build());
        filter.filter(exchange, chain).block();
        assertThat(exchange.getResponse().getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        verify(chain, never()).filter(any());
    }

    @Test
    void postWritesBatchAndSearchStillRequireAuthentication() {
        var write = MockServerWebExchange.from(MockServerHttpRequest.post("/api/posts/post-1").build());
        var batch = MockServerWebExchange.from(MockServerHttpRequest.get("/api/posts/batch").build());
        var search = MockServerWebExchange.from(MockServerHttpRequest.get("/api/posts/search").build());
        filter.filter(write, chain).block();
        filter.filter(batch, chain).block();
        filter.filter(search, chain).block();
        assertThat(write.getResponse().getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(batch.getResponse().getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(search.getResponse().getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        verify(chain, never()).filter(any());
    }

    @Test
    void corsPreflightAcceptsIdempotencyKeyFromConfiguredOrigin() {
        var exchange = MockServerWebExchange.from(MockServerHttpRequest.options("http://localhost/api/posts")
                .header("Origin", "http://localhost:3000")
                .header("Access-Control-Request-Method", "POST")
                .header("Access-Control-Request-Headers", "authorization,content-type,idempotency-key").build());
        new com.socialapp.gateway.config.GatewayConfig().corsWebFilter("http://localhost:3000")
                .filter(exchange, ignored -> Mono.empty()).block();
        assertThat(exchange.getResponse().getHeaders().getAccessControlAllowHeaders())
                .anyMatch(value -> value.equalsIgnoreCase("idempotency-key"));
        assertThat(exchange.getResponse().getStatusCode()).isNotEqualTo(HttpStatus.FORBIDDEN);
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings = {"/api/users/me", "/api/users/me/avatar", "/api/users/me/cover"})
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
        var forwarded = org.mockito.ArgumentCaptor.forClass(ServerWebExchange.class);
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
        var forwarded = org.mockito.ArgumentCaptor.forClass(ServerWebExchange.class);
        verify(chain).filter(forwarded.capture());
        assertThat(forwarded.getValue().getRequest().getHeaders().getFirst("X-User-Id")).isEqualTo("user-b");
    }
}
