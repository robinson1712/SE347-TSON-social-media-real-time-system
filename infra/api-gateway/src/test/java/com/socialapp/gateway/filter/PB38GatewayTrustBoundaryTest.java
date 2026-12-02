package com.socialapp.gateway.filter;

import com.socialapp.common.security.GatewayTrustSignature;
import com.socialapp.common.security.JwtTokenProvider;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.springframework.cloud.gateway.filter.GatewayFilterChain;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.mock.http.server.reactive.MockServerHttpRequest;
import org.springframework.mock.web.server.MockServerWebExchange;
import org.springframework.web.server.ServerWebExchange;
import org.springframework.web.server.WebFilterChain;
import reactor.core.publisher.Mono;

import java.time.Instant;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** PB-38 AC1/AC5: the gateway is the only party that can tell a service who the caller is. */
class PB38GatewayTrustBoundaryTest {

    private static final String SECRET = "test-secret-that-is-at-least-256-bits-long-for-hmac-sha-256";

    private JwtTokenProvider tokens;
    private JwtAuthenticationFilter filter;
    private GatewayFilterChain chain;

    @BeforeEach
    void setUp() {
        tokens = new JwtTokenProvider(SECRET, 60_000, 60_000);
        filter = new JwtAuthenticationFilter(tokens, SECRET);
        chain = mock(GatewayFilterChain.class);
        when(chain.filter(any())).thenReturn(Mono.empty());
    }

    @Test
    void authenticatedRequestCarriesASignatureTheServiceCanVerify() {
        String token = tokens.generateAccessToken("alice", List.of("USER"));

        HttpHeaders forwarded = forward(MockServerHttpRequest.get("/api/feed/me")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + token).build());

        GatewayTrustSignature verifier = new GatewayTrustSignature(SECRET);
        assertThat(verifier.verify(forwarded.getFirst("X-User-Id"), forwarded.getFirst("X-User-Roles"),
                forwarded.getFirst(GatewayTrustSignature.TIMESTAMP_HEADER),
                forwarded.getFirst(GatewayTrustSignature.SIGNATURE_HEADER),
                Instant.now().getEpochSecond())).isTrue();
        assertThat(forwarded.getFirst("X-User-Id")).isEqualTo("alice");
    }

    @Test
    void clientSuppliedGatewayAndInternalHeadersNeverReachAService() {
        HttpHeaders forwarded = forward(MockServerHttpRequest.get("/api/auth/login")
                .header(GatewayTrustSignature.SIGNATURE_HEADER, "forged")
                .header(GatewayTrustSignature.TIMESTAMP_HEADER, "1")
                .header("X-Internal-Caller", "post-service")
                .header("X-User-Id", "admin")
                .header("X-User-Roles", "ADMIN")
                .build());

        assertThat(forwarded.getFirst(GatewayTrustSignature.SIGNATURE_HEADER)).isNull();
        assertThat(forwarded.getFirst(GatewayTrustSignature.TIMESTAMP_HEADER)).isNull();
        assertThat(forwarded.getFirst("X-Internal-Caller")).isNull();
        assertThat(forwarded.getFirst("X-User-Id")).isNull();
        assertThat(forwarded.getFirst("X-User-Roles")).isNull();
    }

    @Test
    void anonymousOptionalReadIsForwardedWithoutAnySignature() {
        HttpHeaders forwarded = forward(MockServerHttpRequest.get("/api/places/p1")
                .header(GatewayTrustSignature.SIGNATURE_HEADER, "forged").build());

        assertThat(forwarded.getFirst("X-User-Id")).isNull();
        assertThat(forwarded.getFirst(GatewayTrustSignature.SIGNATURE_HEADER)).isNull();
    }

    @Test
    void refreshTokenTamperedTokenAndForeignKeyAreAllRejected() {
        String refresh = tokens.generateRefreshToken("alice");
        String access = tokens.generateAccessToken("alice", List.of("USER"));
        String tampered = access.substring(0, access.length() - 2) + (access.endsWith("A") ? "BB" : "AA");
        String foreign = new JwtTokenProvider("another-secret-another-secret-another-secret-123", 60_000, 60_000)
                .generateAccessToken("alice", List.of("ADMIN"));

        for (String token : List.of(refresh, tampered, foreign)) {
            MockServerWebExchange exchange = MockServerWebExchange.from(MockServerHttpRequest.get("/api/chat/conversations")
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + token).build());
            filter.filter(exchange, chain).block();
            assertThat(exchange.getResponse().getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        }
        verify(chain, never()).filter(any());
    }

    @Test
    void expiredAccessTokenIsRejected() {
        JwtTokenProvider expiring = new JwtTokenProvider(SECRET, -1_000, 60_000);
        String expired = expiring.generateAccessToken("alice", List.of("USER"));
        MockServerWebExchange exchange = MockServerWebExchange.from(MockServerHttpRequest.get("/api/pages/p1")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + expired).build());

        filter.filter(exchange, chain).block();

        assertThat(exchange.getResponse().getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        verify(chain, never()).filter(any());
    }

    @Test
    void viewerSpecificResponsesAreMarkedPrivateUnlessTheServiceSaidOtherwise() {
        String token = tokens.generateAccessToken("alice", List.of("USER"));
        MockServerWebExchange exchange = MockServerWebExchange.from(MockServerHttpRequest.get("/api/feed/me")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + token).build());

        filter.filter(exchange, chain).then(exchange.getResponse().setComplete()).block();

        assertThat(exchange.getResponse().getHeaders().getCacheControl()).isEqualTo("no-store, private");
        assertThat(exchange.getResponse().getHeaders().getVary()).contains(HttpHeaders.AUTHORIZATION);
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "/internal/users/u1/friend-ids",
            "/INTERNAL/auth/accounts/u1",
            "/api/users/..%2Finternal/users/u1/friend-ids",
            "/api/%2569nternal/x",
            "/api/posts/;x=1/internal;y=2/a",
            "/api/x/%5Cinternal%5Cpages"
    })
    void internalPathsAreNeverServed(String path) {
        InternalPathBlockWebFilter block = new InternalPathBlockWebFilter();
        WebFilterChain next = mock(WebFilterChain.class);
        when(next.filter(any())).thenReturn(Mono.empty());
        MockServerWebExchange exchange = MockServerWebExchange.from(
                MockServerHttpRequest.method(org.springframework.http.HttpMethod.GET, java.net.URI.create(path)).build());

        block.filter(exchange, next).block();

        assertThat(exchange.getResponse().getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        verify(next, never()).filter(any());
    }

    @Test
    void ordinaryPathsPassTheInternalBlock() {
        assertThat(InternalPathBlockWebFilter.isInternalPath("/api/posts/internal-guide")).isFalse();
        assertThat(InternalPathBlockWebFilter.isInternalPath("/api/places/p1")).isFalse();
    }

    private HttpHeaders forward(MockServerHttpRequest request) {
        MockServerWebExchange exchange = MockServerWebExchange.from(request);
        filter.filter(exchange, chain).block();
        ArgumentCaptor<ServerWebExchange> forwarded = ArgumentCaptor.forClass(ServerWebExchange.class);
        verify(chain).filter(forwarded.capture());
        return forwarded.getValue().getRequest().getHeaders();
    }
}
