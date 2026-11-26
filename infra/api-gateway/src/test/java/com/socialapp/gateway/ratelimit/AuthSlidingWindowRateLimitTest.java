package com.socialapp.gateway.ratelimit;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.security.JwtTokenProvider;
import com.socialapp.gateway.config.TrustedProxyClientIpResolver;
import com.socialapp.gateway.filter.AuthSlidingWindowRateLimitFilter;
import com.socialapp.gateway.filter.JwtAuthenticationFilter;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.cloud.gateway.filter.GatewayFilterChain;
import org.springframework.data.redis.core.ReactiveStringRedisTemplate;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.mock.http.server.reactive.MockServerHttpRequest;
import org.springframework.mock.web.server.MockServerWebExchange;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

import java.net.InetSocketAddress;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class AuthSlidingWindowRateLimitTest {

    private static final String SECRET = "test-secret-that-is-at-least-256-bits-long-for-hmac-sha-256";

    private MutableClock clock;
    private InMemorySlidingWindowRateLimiter limiter;
    private JwtTokenProvider tokenProvider;
    private AuthSlidingWindowRateLimitFilter filter;
    private GatewayFilterChain chain;
    private final ObjectMapper objectMapper = new ObjectMapper();

    @BeforeEach
    void setUp() {
        clock = new MutableClock(Instant.parse("2026-11-25T00:00:00Z"));
        limiter = new InMemorySlidingWindowRateLimiter(10, Duration.ofSeconds(60), clock);
        tokenProvider = new JwtTokenProvider(SECRET, 60_000, 60_000);
        TrustedProxyClientIpResolver ipResolver = new TrustedProxyClientIpResolver("127.0.0.1,::1");
        filter = new AuthSlidingWindowRateLimitFilter(limiter, ipResolver, tokenProvider, true);
        chain = mock(GatewayFilterChain.class);
        when(chain.filter(any())).thenReturn(Mono.empty());
    }

    @Test
    void allowsFirstTenAuthRequestsAndReturns429RateLimitedOnEleventhWithin60sWindow() throws Exception {
        for (int i = 1; i <= 10; i++) {
            String path = (i % 2 == 0) ? "/api/auth/login" : "/api/auth/password-reset/request";
            var exchange = exchangeFromIp(path, "198.51.100.10");
            filter.filter(exchange, chain).block();
            assertThat(exchange.getResponse().getStatusCode()).isNull();
            assertThat(exchange.getResponse().getHeaders().getFirst(AuthSlidingWindowRateLimitFilter.HEADER_LIMIT)).isEqualTo("10");
            assertThat(exchange.getResponse().getHeaders().getFirst(AuthSlidingWindowRateLimitFilter.HEADER_REMAINING))
                    .isEqualTo(Integer.toString(10 - i));
        }

        // 59.999 seconds later: all 10 requests are still inside the sliding 60-second window.
        clock.advance(Duration.ofMillis(59_999));
        var eleventh = exchangeFromIp("/api/auth/login", "198.51.100.10");
        filter.filter(eleventh, chain).block();

        assertThat(eleventh.getResponse().getStatusCode()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
        assertThat(eleventh.getResponse().getHeaders().getFirst(HttpHeaders.RETRY_AFTER)).isEqualTo("1");
        String body = eleventh.getResponse().getBodyAsString().block();
        JsonNode json = objectMapper.readTree(body);
        assertThat(json.path("success").asBoolean()).isFalse();
        assertThat(json.path("code").asText()).isEqualTo("RATE_LIMITED");
        assertThat(json.path("message").asText()).isNotBlank();
        assertThat(json.path("timestamp").asText()).isNotBlank();
        verify(chain, times(10)).filter(any());

        // 1ms later (exact 60s): earliest requests fall out of the sliding window -> allowed again.
        clock.advance(Duration.ofMillis(1));
        var afterWindow = exchangeFromIp("/api/auth/login", "198.51.100.10");
        filter.filter(afterWindow, chain).block();
        assertThat(afterWindow.getResponse().getStatusCode()).isNull();
        verify(chain, times(11)).filter(any());
    }

    @Test
    void enforcesTrueSlidingWindowRatherThanFixedWindow() {
        // 4 requests at t = 0s
        for (int i = 0; i < 4; i++) {
            var ex = exchangeFromIp("/api/auth/login", "203.0.113.5");
            filter.filter(ex, chain).block();
            assertThat(ex.getResponse().getStatusCode()).isNull();
        }
        // 6 requests at t = 30s -> total 10 in last 60s
        clock.advance(Duration.ofSeconds(30));
        for (int i = 0; i < 6; i++) {
            var ex = exchangeFromIp("/api/auth/register", "203.0.113.5");
            filter.filter(ex, chain).block();
            assertThat(ex.getResponse().getStatusCode()).isNull();
        }
        // At t = 45s -> still 10 in [t-60, t], rejected with Retry-After = 15s
        clock.advance(Duration.ofSeconds(15));
        var deniedAt45 = exchangeFromIp("/api/auth/refresh", "203.0.113.5");
        filter.filter(deniedAt45, chain).block();
        assertThat(deniedAt45.getResponse().getStatusCode()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
        assertThat(deniedAt45.getResponse().getHeaders().getFirst(HttpHeaders.RETRY_AFTER)).isEqualTo("15");

        // At t = 60s -> the 4 requests from t = 0s expired, 6 from t = 30s remain -> exactly 4 more allowed
        clock.advance(Duration.ofSeconds(15));
        for (int i = 0; i < 4; i++) {
            var ex = exchangeFromIp("/api/auth/login", "203.0.113.5");
            filter.filter(ex, chain).block();
            assertThat(ex.getResponse().getStatusCode()).isNull();
        }
        // 5th request at t = 60s hits limit again; oldest remaining is from t = 30s -> Retry-After = 30s
        var deniedAt60 = exchangeFromIp("/api/auth/login", "203.0.113.5");
        filter.filter(deniedAt60, chain).block();
        assertThat(deniedAt60.getResponse().getStatusCode()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
        assertThat(deniedAt60.getResponse().getHeaders().getFirst(HttpHeaders.RETRY_AFTER)).isEqualTo("30");
    }

    @Test
    void separatesQuotaByAuthenticatedUserIdAndSourceIpAndIgnoresSpoofedHeaders() {
        String aliceToken = tokenProvider.generateAccessToken("alice", List.of("USER"));
        String bobToken = tokenProvider.generateAccessToken("bob", List.of("USER"));

        // Alice sends 5 requests via stamped attribute from IP-1 and 5 via Bearer token from IP-2 -> 10 total for user:alice
        for (int i = 0; i < 5; i++) {
            var ex = MockServerWebExchange.from(MockServerHttpRequest.post("/api/auth/password/change")
                    .remoteAddress(new InetSocketAddress("198.51.100.1", 10000))
                    .build());
            ex.getAttributes().put(JwtAuthenticationFilter.AUTHENTICATED_USER_ID_ATTR, "alice");
            filter.filter(ex, chain).block();
            assertThat(ex.getResponse().getStatusCode()).isNull();
        }
        for (int i = 0; i < 5; i++) {
            var ex = MockServerWebExchange.from(MockServerHttpRequest.post("/api/auth/logout")
                    .remoteAddress(new InetSocketAddress("198.51.100.2", 10000))
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + aliceToken)
                    .build());
            filter.filter(ex, chain).block();
            assertThat(ex.getResponse().getStatusCode()).isNull();
        }

        // Alice's 11th request from IP-3 is throttled
        var alice11 = MockServerWebExchange.from(MockServerHttpRequest.get("/api/auth/me")
                .remoteAddress(new InetSocketAddress("198.51.100.3", 10000))
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + aliceToken)
                .build());
        filter.filter(alice11, chain).block();
        assertThat(alice11.getResponse().getStatusCode()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);

        // Bob on the exact same IP-1 is unaffected
        var bobReq = MockServerWebExchange.from(MockServerHttpRequest.get("/api/auth/me")
                .remoteAddress(new InetSocketAddress("198.51.100.1", 10000))
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + bobToken)
                .build());
        filter.filter(bobReq, chain).block();
        assertThat(bobReq.getResponse().getStatusCode()).isNull();

        // Anonymous caller on IP-1 trying to spoof X-User-Id: bob is bucketed by IP, NOT user:bob
        var spoofed = MockServerWebExchange.from(MockServerHttpRequest.post("/api/auth/login")
                .remoteAddress(new InetSocketAddress("198.51.100.1", 10000))
                .header("X-User-Id", "bob")
                .build());
        filter.filter(spoofed, chain).block();
        assertThat(spoofed.getResponse().getStatusCode()).isNull();
        assertThat(spoofed.getResponse().getHeaders().getFirst(AuthSlidingWindowRateLimitFilter.HEADER_REMAINING)).isEqualTo("9");
    }

    @Test
    void doesNotThrottleNonAuthRoutesSuchAsWebSocketOrMediaUploadEvenWhenAuthQuotaIsExhausted() {
        for (int i = 0; i < 11; i++) {
            filter.filter(exchangeFromIp("/api/auth/login", "198.51.100.77"), chain).block();
        }
        // Auth is now throttled
        var authDenied = exchangeFromIp("/api/auth/login", "198.51.100.77");
        filter.filter(authDenied, chain).block();
        assertThat(authDenied.getResponse().getStatusCode()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);

        // WebSocket, media upload, posts, reviews, shares bypass auth rate limiter completely
        for (String path : List.of("/ws/websocket", "/ws-notifications/websocket", "/api/media/upload",
                "/api/posts/p-1", "/api/reviews/r-1/rating-summary", "/api/shares/s-1")) {
            var ex = exchangeFromIp(path, "198.51.100.77");
            filter.filter(ex, chain).block();
            assertThat(ex.getResponse().getStatusCode()).isNull();
        }
    }

    @Test
    @SuppressWarnings("unchecked")
    void redisSlidingWindowLimiterExecutesLuaScriptAndFallsBackLocallyOnRedisFailure() {
        ReactiveStringRedisTemplate redisTemplate = mock(ReactiveStringRedisTemplate.class);
        InMemorySlidingWindowRateLimiter fallback = new InMemorySlidingWindowRateLimiter(10, Duration.ofSeconds(60), clock);
        RedisSlidingWindowRateLimiter redisLimiter = new RedisSlidingWindowRateLimiter(
                redisTemplate, fallback, 10, Duration.ofSeconds(60), clock);

        when(redisTemplate.execute(any(), anyList(), anyList()))
                .thenReturn(Flux.just(List.of(1L, 9L, 0L)))
                .thenReturn(Flux.just(List.of(0L, 0L, 14_200L)))
                .thenReturn(Flux.error(new RuntimeException("Redis connection refused")));

        RateLimitDecision allowed = redisLimiter.tryAcquire("ip:198.51.100.1").block();
        assertThat(allowed).isNotNull();
        assertThat(allowed.allowed()).isTrue();
        assertThat(allowed.remaining()).isEqualTo(9);

        RateLimitDecision denied = redisLimiter.tryAcquire("ip:198.51.100.1").block();
        assertThat(denied).isNotNull();
        assertThat(denied.allowed()).isFalse();
        assertThat(denied.retryAfterSeconds()).isEqualTo(15L);

        // Redis failure transparently falls back to local sliding-window store without failing the pipeline
        RateLimitDecision fallbackAllowed = redisLimiter.tryAcquire("ip:198.51.100.1").block();
        assertThat(fallbackAllowed).isNotNull();
        assertThat(fallbackAllowed.allowed()).isTrue();
        assertThat(fallbackAllowed.remaining()).isEqualTo(9);
    }

    private MockServerWebExchange exchangeFromIp(String path, String ip) {
        return MockServerWebExchange.from(MockServerHttpRequest.post(path)
                .remoteAddress(new InetSocketAddress(ip, 12345))
                .build());
    }

    static final class MutableClock extends Clock {
        private final AtomicReference<Instant> current;

        MutableClock(Instant initial) {
            this.current = new AtomicReference<>(initial);
        }

        void advance(Duration delta) {
            current.updateAndGet(now -> now.plus(delta));
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return current.get();
        }
    }
}
