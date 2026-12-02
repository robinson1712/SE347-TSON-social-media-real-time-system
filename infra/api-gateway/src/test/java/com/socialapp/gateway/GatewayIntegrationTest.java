package com.socialapp.gateway;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.classic.spi.ThrowableProxyUtil;
import ch.qos.logback.core.read.ListAppender;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.security.JwtTokenProvider;
import com.socialapp.gateway.observability.RequestObservabilityWebFilter;
import com.socialapp.gateway.observability.UpstreamHealthTracker;
import com.socialapp.gateway.ratelimit.InMemorySlidingWindowRateLimiter;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.cloud.gateway.filter.ratelimit.RateLimiter;
import org.springframework.cloud.gateway.filter.ratelimit.RedisRateLimiter;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.reactive.server.WebTestClient;
import org.springframework.web.reactive.socket.WebSocketMessage;
import org.springframework.web.reactive.socket.client.ReactorNettyWebSocketClient;
import reactor.core.publisher.Mono;
import reactor.netty.DisposableServer;
import reactor.netty.http.server.WebsocketServerSpec;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.when;

@SpringBootTest(
        classes = {ApiGatewayApplication.class, GatewayIntegrationTest.TestClockConfig.class},
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
                "eureka.client.enabled=false",
                "spring.cloud.config.enabled=false",
                "spring.config.import=",
                "app.rate-limit.auth.storage=memory",
                "app.rate-limit.auth.max-requests=10",
                "app.rate-limit.auth.window-seconds=60",
                "app.security.trusted-proxies=127.0.0.1,::1",
                "management.health.redis.enabled=false",
                "management.tracing.enabled=false",
                "management.prometheus.metrics.export.enabled=true",
                "jwt.secret=integration-test-secret-that-is-at-least-256-bits-long-for-hmac-sha-256"
        }
)
class GatewayIntegrationTest {

    private static HttpServer authServer;
    private static HttpServer postServer;
    private static HttpServer mediaServer;
    private static DisposableServer chatWsServer;
    private static int authPort;
    private static int postPort;
    private static int mediaPort;
    private static int chatWsPort;

    private static final AtomicReference<CapturedRequest> lastPostRequest = new AtomicReference<>();
    private static final AtomicReference<CapturedRequest> lastMediaRequest = new AtomicReference<>();
    private static final AtomicReference<CapturedWsHandshake> lastWsHandshake = new AtomicReference<>();

    @LocalServerPort
    private int gatewayPort;

    @Autowired
    private WebTestClient webTestClient;

    @Autowired
    private JwtTokenProvider jwtTokenProvider;

    @Autowired
    private MutableTestClock testClock;

    @Autowired
    private InMemorySlidingWindowRateLimiter authRateLimiter;

    @Autowired
    private UpstreamHealthTracker healthTracker;

    @MockBean
    private RedisRateLimiter redisRateLimiter;

    private final ObjectMapper objectMapper = new ObjectMapper();
    private ListAppender<ILoggingEvent> logAppender;
    private Logger rootLogger;

    @TestConfiguration
    static class TestClockConfig {
        @Bean
        @Primary
        MutableTestClock mutableTestClock() {
            return new MutableTestClock(Instant.parse("2026-11-25T02:00:00Z"));
        }
    }

    @BeforeAll
    static void startMockUpstreams() throws Exception {
        authServer = createEchoServer(0, "auth-service", null);
        authPort = authServer.getAddress().getPort();

        postServer = createEchoServer(0, "post-service", lastPostRequest);
        postPort = postServer.getAddress().getPort();

        mediaServer = createMediaServer(0, lastMediaRequest);
        mediaPort = mediaServer.getAddress().getPort();

        chatWsServer = startChatWebSocketServer();
        chatWsPort = chatWsServer.port();
    }

    @AfterAll
    static void stopMockUpstreams() {
        if (authServer != null) authServer.stop(0);
        if (postServer != null) postServer.stop(0);
        if (mediaServer != null) mediaServer.stop(0);
        if (chatWsServer != null) chatWsServer.disposeNow();
    }

    @DynamicPropertySource
    static void configureDiscoveryInstances(DynamicPropertyRegistry registry) {
        registry.add("spring.cloud.discovery.client.simple.instances.AUTH-SERVICE[0].uri", () -> "http://127.0.0.1:" + authPort);
        registry.add("spring.cloud.discovery.client.simple.instances.POST-SERVICE[0].uri", () -> "http://127.0.0.1:" + postPort);
        registry.add("spring.cloud.discovery.client.simple.instances.MEDIA-SERVICE[0].uri", () -> "http://127.0.0.1:" + mediaPort);
        registry.add("spring.cloud.discovery.client.simple.instances.CHAT-SERVICE[0].uri", () -> "http://127.0.0.1:" + chatWsPort);
    }

    @BeforeEach
    void setUp() {
        when(redisRateLimiter.isAllowed(anyString(), anyString()))
                .thenReturn(Mono.just(new RateLimiter.Response(true, Map.of())));
        authRateLimiter.clear();
        healthTracker.clear();
        lastPostRequest.set(null);
        lastMediaRequest.set(null);
        lastWsHandshake.set(null);

        rootLogger = (Logger) LoggerFactory.getLogger(org.slf4j.Logger.ROOT_LOGGER_NAME);
        logAppender = new ListAppender<>();
        logAppender.start();
        rootLogger.addAppender(logAppender);
    }

    @AfterEach
    void tearDown() throws Exception {
        if (rootLogger != null && logAppender != null) {
            rootLogger.detachAppender(logAppender);
        }
        // Ensure postServer is always back up after shutdown/recovery test.
        if (postServer == null) {
            postServer = createEchoServer(postPort, "post-service", lastPostRequest);
        }
    }

    private List<String> allCapturedRootLogs() {
        return List.copyOf(logAppender.list).stream()
                .map(event -> {
                    String msg = event.getFormattedMessage() == null ? "" : event.getFormattedMessage();
                    if (event.getThrowableProxy() != null) {
                        return msg + "\n" + ThrowableProxyUtil.asString(event.getThrowableProxy());
                    }
                    return msg;
                })
                .toList();
    }

    @Test
    void ac1AuthSlidingWindowEnforces10Per60sAndReturns429RateLimitedAcrossClients() {
        for (int i = 1; i <= 10; i++) {
            webTestClient.post().uri("/api/auth/login")
                    .header("X-Forwarded-For", "198.51.100.41")
                    .contentType(MediaType.APPLICATION_JSON)
                    .bodyValue("{\"email\":\"user@example.com\",\"password\":\"SecretPass123!\"}")
                    .exchange()
                    .expectStatus().isOk()
                    .expectHeader().exists(RequestObservabilityWebFilter.REQUEST_ID_HEADER)
                    .expectHeader().valueEquals("X-RateLimit-Limit", "10")
                    .expectHeader().valueEquals("X-RateLimit-Remaining", Integer.toString(10 - i));
        }

        // 11th request within 60s returns 429 RATE_LIMITED
        webTestClient.post().uri("/api/auth/login")
                .header("X-Forwarded-For", "198.51.100.41")
                .header(RequestObservabilityWebFilter.REQUEST_ID_HEADER, "req-rate-11")
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue("{\"email\":\"user@example.com\",\"password\":\"SecretPass123!\"}")
                .exchange()
                .expectStatus().isEqualTo(HttpStatus.TOO_MANY_REQUESTS)
                .expectHeader().valueEquals(RequestObservabilityWebFilter.REQUEST_ID_HEADER, "req-rate-11")
                .expectHeader().exists(HttpHeaders.RETRY_AFTER)
                .expectBody()
                .jsonPath("$.success").isEqualTo(false)
                .jsonPath("$.code").isEqualTo("RATE_LIMITED")
                .jsonPath("$.traceId").isEqualTo("req-rate-11");

        // Another unauthenticated IP is completely independent
        webTestClient.post().uri("/api/auth/login")
                .header("X-Forwarded-For", "198.51.100.42")
                .exchange()
                .expectStatus().isOk();

        // An authenticated user calling /api/auth/me from the throttled IP uses userId bucket, not IP bucket
        String aliceToken = jwtTokenProvider.generateAccessToken("alice-ac1", List.of("USER"));
        webTestClient.get().uri("/api/auth/me")
                .header("X-Forwarded-For", "198.51.100.41")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + aliceToken)
                .exchange()
                .expectStatus().isOk();

        // Advance past 60s sliding window -> original IP is allowed again
        testClock.advance(Duration.ofSeconds(60));
        webTestClient.post().uri("/api/auth/login")
                .header("X-Forwarded-For", "198.51.100.41")
                .exchange()
                .expectStatus().isOk();
    }

    @Test
    void ac2EnforcesActuatorNarrowingAndSprint2RoutesWithOptionalAuth() {
        // Public actuator endpoints: health and info
        webTestClient.get().uri("/actuator/health")
                .exchange()
                .expectStatus().isOk()
                .expectHeader().exists(RequestObservabilityWebFilter.REQUEST_ID_HEADER)
                .expectBody()
                .jsonPath("$.status").isEqualTo("UP");

        webTestClient.get().uri("/actuator/info")
                .exchange()
                .expectStatus().isOk()
                .expectBody()
                .jsonPath("$.gateway.authRateLimit.maxRequests").isEqualTo(10)
                .jsonPath("$.gateway.authRateLimit.windowSeconds").isEqualTo(60);

        // Sensitive actuator endpoints: blocked for anonymous (401) and regular USER (403);
        // ADMIN passes the actuator access filter (Prometheus returns 200; gateway actuator stays disabled by default -> not 401/403).
        String userToken = jwtTokenProvider.generateAccessToken("regular-user", List.of("USER"));
        String adminToken = jwtTokenProvider.generateAccessToken("admin-user", List.of("USER", "ADMIN"));

        for (String sensitivePath : List.of("/actuator/gateway/routes", "/actuator/prometheus", "/actuator/upstreams")) {
            webTestClient.get().uri(sensitivePath)
                    .exchange()
                    .expectStatus().isUnauthorized()
                    .expectBody().jsonPath("$.code").isEqualTo("UNAUTHENTICATED");

            webTestClient.get().uri(sensitivePath)
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + userToken)
                    .exchange()
                    .expectStatus().isForbidden()
                    .expectBody().jsonPath("$.code").isEqualTo("PERMISSION_DENIED");
        }

        webTestClient.get().uri("/actuator/prometheus")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken)
                .exchange()
                .expectStatus().isOk();

        webTestClient.get().uri("/actuator/upstreams")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken)
                .exchange()
                .expectStatus().isOk();

        webTestClient.get().uri("/actuator/gateway/routes")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken)
                .exchange()
                .expectStatus().value(status -> assertThat(status).isNotIn(401, 403));

        // Sprint 2 optional-auth: GET /api/reviews/{id}/rating-summary routed to post-service
        webTestClient.get().uri("/api/reviews/rev-42/rating-summary")
                .header("X-User-Id", "forged-admin")
                .header("X-User-Roles", "ADMIN")
                .exchange()
                .expectStatus().isOk()
                .expectBody().jsonPath("$.service").isEqualTo("post-service");
        assertThat(lastPostRequest.get().userId()).isNull();
        assertThat(lastPostRequest.get().userRoles()).isNull();

        webTestClient.get().uri("/api/reviews/rev-42/rating-summary")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + userToken)
                .header("X-User-Id", "forged-admin")
                .exchange()
                .expectStatus().isOk();
        assertThat(lastPostRequest.get().userId()).isEqualTo("regular-user");
        assertThat(lastPostRequest.get().userRoles()).isEqualTo("USER");

        webTestClient.get().uri("/api/reviews/rev-42/rating-summary")
                .header(HttpHeaders.AUTHORIZATION, "Bearer invalid-token")
                .exchange()
                .expectStatus().isUnauthorized();

        // PB-23 optional-auth: GET /api/places/{id}/attributes routed to post-service
        webTestClient.get().uri("/api/places/place-25/attributes?expanded=false")
                .header("X-User-Id", "forged-admin")
                .header("X-User-Roles", "ADMIN")
                .exchange()
                .expectStatus().isOk()
                .expectBody().jsonPath("$.service").isEqualTo("post-service");
        assertThat(lastPostRequest.get().path()).isEqualTo("/api/places/place-25/attributes");
        assertThat(lastPostRequest.get().userId()).isNull();
        assertThat(lastPostRequest.get().userRoles()).isNull();

        webTestClient.get().uri("/api/places/place-25/attributes?expanded=true")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + userToken)
                .header("X-User-Id", "forged-admin")
                .exchange()
                .expectStatus().isOk()
                .expectBody().jsonPath("$.service").isEqualTo("post-service");
        assertThat(lastPostRequest.get().userId()).isEqualTo("regular-user");
        assertThat(lastPostRequest.get().userRoles()).isEqualTo("USER");

        webTestClient.get().uri("/api/places/place-25/attributes")
                .header(HttpHeaders.AUTHORIZATION, "Bearer invalid-token")
                .exchange()
                .expectStatus().isUnauthorized();

        // PB-46: redirect is a public optional-auth read; merge/relocate need JWT and reach post-service
        webTestClient.get().uri("/api/places/place-25/redirect")
                .header("X-User-Id", "forged-admin")
                .exchange()
                .expectStatus().isOk()
                .expectBody().jsonPath("$.service").isEqualTo("post-service");
        assertThat(lastPostRequest.get().path()).isEqualTo("/api/places/place-25/redirect");
        assertThat(lastPostRequest.get().userId()).isNull();

        for (String action : List.of("merge", "relocate")) {
            webTestClient.post().uri("/api/places/place-25/" + action)
                    .contentType(MediaType.APPLICATION_JSON)
                    .bodyValue("{}")
                    .exchange()
                    .expectStatus().isUnauthorized();
            webTestClient.post().uri("/api/places/place-25/" + action)
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + userToken)
                    .contentType(MediaType.APPLICATION_JSON)
                    .bodyValue("{}")
                    .exchange()
                    .expectStatus().isOk()
                    .expectBody().jsonPath("$.service").isEqualTo("post-service");
            assertThat(lastPostRequest.get().path()).isEqualTo("/api/places/place-25/" + action);
            assertThat(lastPostRequest.get().userId()).isEqualTo("regular-user");
        }

        // Sprint 2 mutations on /api/reviews/** and /api/shares/** require valid JWT and route to post-service
        webTestClient.patch().uri("/api/reviews/rev-42")
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue("{\"expectedVersion\":1,\"content\":\"updated\"}")
                .exchange()
                .expectStatus().isUnauthorized();

        webTestClient.patch().uri("/api/reviews/rev-42")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + userToken)
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue("{\"expectedVersion\":1,\"content\":\"updated\"}")
                .exchange()
                .expectStatus().isOk()
                .expectBody().jsonPath("$.service").isEqualTo("post-service");
        assertThat(lastPostRequest.get().path()).isEqualTo("/api/reviews/rev-42");
        assertThat(lastPostRequest.get().userId()).isEqualTo("regular-user");

        webTestClient.put().uri("/api/reviews/rev-42/community-rating")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + userToken)
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue("{\"score\":5}")
                .exchange()
                .expectStatus().isOk()
                .expectBody().jsonPath("$.service").isEqualTo("post-service");

        webTestClient.patch().uri("/api/shares/share-99")
                .exchange()
                .expectStatus().isUnauthorized();

        webTestClient.patch().uri("/api/shares/share-99")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + userToken)
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue("{\"expectedVersion\":1,\"content\":\"edited\"}")
                .exchange()
                .expectStatus().isOk()
                .expectBody().jsonPath("$.service").isEqualTo("post-service");
        assertThat(lastPostRequest.get().path()).isEqualTo("/api/shares/share-99");

        // Sprint 2 optional-auth: GET /api/media/{id}/content/** works for guest & authenticated; metadata GET /api/media/{id} stays protected
        webTestClient.get().uri("/api/media/m-1")
                .header("X-User-Id", "forged")
                .exchange()
                .expectStatus().isUnauthorized();

        webTestClient.get().uri("/api/media/m-1/content/media.png")
                .header("X-User-Id", "forged")
                .exchange()
                .expectStatus().isOk();
        assertThat(lastMediaRequest.get().userId()).isNull();

        webTestClient.get().uri("/api/media/m-1/content/media.png")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + userToken)
                .exchange()
                .expectStatus().isOk();
        assertThat(lastMediaRequest.get().userId()).isEqualTo("regular-user");

        webTestClient.get().uri("/api/media/m-1/content/media.png")
                .header(HttpHeaders.AUTHORIZATION, "Bearer broken-jwt")
                .exchange()
                .expectStatus().isUnauthorized();
    }

    @Test
    void ac3ObservesUpstreamShutdownAndRecoveryWithCorrelationIdAndMaskedLogs() throws Exception {
        String userToken = jwtTokenProvider.generateAccessToken("observer-user", List.of("USER"));
        String adminToken = jwtTokenProvider.generateAccessToken("observer-admin", List.of("USER", "ADMIN"));

        // 1. Upstream healthy
        webTestClient.get().uri("/api/reviews/rev-1/rating-summary?phone=0901234567&password=PlainPassword123")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + userToken)
                .header(RequestObservabilityWebFilter.REQUEST_ID_HEADER, "corr-up-1")
                .exchange()
                .expectStatus().isOk()
                .expectHeader().valueEquals(RequestObservabilityWebFilter.REQUEST_ID_HEADER, "corr-up-1");
        assertThat(lastPostRequest.get().requestId()).isEqualTo("corr-up-1");

        JsonNode infoUp = fetchActuatorInfo();
        JsonNode publicUpPost = infoUp.at("/gateway/upstreamServices/post-service");
        assertThat(publicUpPost.path("status").asText()).isEqualTo("UP");
        assertThat(publicUpPost.size()).isEqualTo(1);
        assertThat(publicUpPost.path("lastRequestId").isMissingNode()).isTrue();
        assertThat(publicUpPost.path("lastError").isMissingNode()).isTrue();

        // 2. Shut down post-service to simulate service failure -> custom ErrorWebExceptionHandler returns 503 JSON with traceId
        postServer.stop(0);
        postServer = null;

        webTestClient.get().uri("/api/reviews/rev-1/rating-summary?phone=+84901234567&token=" + userToken + "&password=secret")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + userToken)
                .header(RequestObservabilityWebFilter.REQUEST_ID_HEADER, "corr-down-2")
                .exchange()
                .expectStatus().isEqualTo(HttpStatus.SERVICE_UNAVAILABLE)
                .expectHeader().valueEquals(RequestObservabilityWebFilter.REQUEST_ID_HEADER, "corr-down-2")
                .expectHeader().contentTypeCompatibleWith(MediaType.APPLICATION_JSON)
                .expectBody()
                .jsonPath("$.success").isEqualTo(false)
                .jsonPath("$.code").isEqualTo("SERVICE_UNAVAILABLE")
                .jsonPath("$.traceId").isEqualTo("corr-down-2")
                .jsonPath("$.timestamp").isNotEmpty();

        // Public /actuator/info exposes ONLY UP/DOWN status, never lastError or lastRequestId
        JsonNode infoDown = fetchActuatorInfo();
        JsonNode publicDownPost = infoDown.at("/gateway/upstreamServices/post-service");
        assertThat(publicDownPost.path("status").asText()).isEqualTo("DOWN");
        assertThat(publicDownPost.size()).isEqualTo(1);
        assertThat(publicDownPost.path("lastRequestId").isMissingNode()).isTrue();
        assertThat(publicDownPost.path("lastError").isMissingNode()).isTrue();

        // Detailed diagnostics are available only to ADMIN on /actuator/upstreams
        JsonNode adminDown = fetchAdminUpstreams(adminToken);
        assertThat(adminDown.at("/upstreamServices/post-service/status").asText()).isEqualTo("DOWN");
        assertThat(adminDown.at("/upstreamServices/post-service/lastRequestId").asText()).isEqualTo("corr-down-2");
        assertThat(adminDown.at("/upstreamServices/post-service/lastError").asText())
                .isNotBlank()
                .doesNotContain(userToken)
                .doesNotContain("+84901234567")
                .doesNotContain("secret");

        // Unmatched route error also uses custom ErrorWebExceptionHandler (404 JSON + traceId + masked logs)
        webTestClient.get().uri("/api/nonexistent-endpoint?phone=+84901234567&token=" + userToken + "&password=secret")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + userToken)
                .header(RequestObservabilityWebFilter.REQUEST_ID_HEADER, "corr-404-check")
                .exchange()
                .expectStatus().isNotFound()
                .expectHeader().valueEquals(RequestObservabilityWebFilter.REQUEST_ID_HEADER, "corr-404-check")
                .expectBody()
                .jsonPath("$.success").isEqualTo(false)
                .jsonPath("$.code").isEqualTo("NOT_FOUND")
                .jsonPath("$.traceId").isEqualTo("corr-404-check");

        // 3. Restart post-service on the same port to simulate recovery
        postServer = createEchoServer(postPort, "post-service", lastPostRequest);

        webTestClient.get().uri("/api/reviews/rev-1/rating-summary")
                .header(RequestObservabilityWebFilter.REQUEST_ID_HEADER, "corr-recovered-3")
                .exchange()
                .expectStatus().isOk()
                .expectHeader().valueEquals(RequestObservabilityWebFilter.REQUEST_ID_HEADER, "corr-recovered-3");

        JsonNode infoRecovered = fetchActuatorInfo();
        JsonNode publicRecoveredPost = infoRecovered.at("/gateway/upstreamServices/post-service");
        assertThat(publicRecoveredPost.path("status").asText()).isEqualTo("UP");
        assertThat(publicRecoveredPost.size()).isEqualTo(1);
        assertThat(publicRecoveredPost.path("lastRequestId").isMissingNode()).isTrue();
        assertThat(publicRecoveredPost.path("lastError").isMissingNode()).isTrue();

        JsonNode adminRecovered = fetchAdminUpstreams(adminToken);
        assertThat(adminRecovered.at("/upstreamServices/post-service/status").asText()).isEqualTo("UP");
        assertThat(adminRecovered.at("/upstreamServices/post-service/lastRequestId").asText()).isEqualTo("corr-recovered-3");
        assertThat(adminRecovered.at("/upstreamServices/post-service/lastRecoveredAt").asText()).isNotBlank();

        // Assert against EVERY logger attached to the ROOT logger (including Spring WebFlux / Netty / Gateway)
        List<ILoggingEvent> allEvents = List.copyOf(logAppender.list);
        assertThat(allEvents).noneMatch(event -> event.getLoggerName() != null
                && event.getLoggerName().contains("AbstractErrorWebExceptionHandler"));

        List<String> logs = allCapturedRootLogs();
        assertThat(logs).anyMatch(msg -> msg.contains("Upstream service DOWN") && msg.contains("service=post-service") && msg.contains("requestId=corr-down-2"));
        assertThat(logs).anyMatch(msg -> msg.contains("Upstream service RECOVERED") && msg.contains("service=post-service") && msg.contains("requestId=corr-recovered-3"));
        assertThat(logs).anyMatch(msg -> msg.contains("gateway_error") && msg.contains("requestId=corr-down-2") && msg.contains("status=503"));
        assertThat(logs).anyMatch(msg -> msg.contains("durationMs="));
        assertThat(logs).noneMatch(msg -> msg.contains(userToken)
                || msg.contains("PlainPassword123")
                || msg.contains("secret")
                || msg.contains("0901234567")
                || msg.contains("+84901234567")
                || msg.contains("84901234567"));
    }

    @Test
    void ac4PreservesLargeMultipartUploadAndStompWebSocketEvenWhenAuthIsThrottled() throws Exception {
        String userToken = jwtTokenProvider.generateAccessToken("uploader-chatter", List.of("USER"));

        // Exhaust /api/auth/** quota for this user so auth returns 429
        for (int i = 0; i < 10; i++) {
            webTestClient.get().uri("/api/auth/me")
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + userToken)
                    .exchange()
                    .expectStatus().isOk();
        }
        webTestClient.get().uri("/api/auth/me")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + userToken)
                .exchange()
                .expectStatus().isEqualTo(HttpStatus.TOO_MANY_REQUESTS);

        // 1. Large (2 MB) multipart/form-data upload streams intact through gateway without body truncation
        byte[] binaryPayload = new byte[2 * 1024 * 1024];
        for (int i = 0; i < binaryPayload.length; i++) {
            binaryPayload[i] = (byte) ((i * 31) & 0xFF);
        }
        String boundary = "----SE347PB29Boundary";
        byte[] prefix = ("--" + boundary + "\r\n"
                + "Content-Disposition: form-data; name=\"file\"; filename=\"large-photo.png\"\r\n"
                + "Content-Type: image/png\r\n\r\n").getBytes(StandardCharsets.UTF_8);
        byte[] suffix = ("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8);
        byte[] fullMultipart = new byte[prefix.length + binaryPayload.length + suffix.length];
        System.arraycopy(prefix, 0, fullMultipart, 0, prefix.length);
        System.arraycopy(binaryPayload, 0, fullMultipart, prefix.length, binaryPayload.length);
        System.arraycopy(suffix, 0, fullMultipart, prefix.length + binaryPayload.length, suffix.length);
        String expectedSha256 = sha256Hex(fullMultipart);

        webTestClient.mutate().responseTimeout(Duration.ofSeconds(15)).build()
                .post().uri("/api/media/upload?purpose=POST")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + userToken)
                .header(RequestObservabilityWebFilter.REQUEST_ID_HEADER, "req-upload-2mb")
                .header(HttpHeaders.CONTENT_TYPE, "multipart/form-data; boundary=" + boundary)
                .bodyValue(fullMultipart)
                .exchange()
                .expectStatus().isOk()
                .expectHeader().valueEquals(RequestObservabilityWebFilter.REQUEST_ID_HEADER, "req-upload-2mb")
                .expectBody()
                .jsonPath("$.bytesReceived").isEqualTo(fullMultipart.length)
                .jsonPath("$.sha256").isEqualTo(expectedSha256);

        assertThat(lastMediaRequest.get().userId()).isEqualTo("uploader-chatter");
        assertThat(lastMediaRequest.get().requestId()).isEqualTo("req-upload-2mb");
        assertThat(lastMediaRequest.get().contentType()).contains("multipart/form-data").contains(boundary);

        // 2. Native WebSocket STOMP handshake with auth.<jwt> subprotocol still works and masks token in logs
        ReactorNettyWebSocketClient wsClient = new ReactorNettyWebSocketClient();
        HttpHeaders wsHeaders = new HttpHeaders();
        wsHeaders.add(RequestObservabilityWebFilter.REQUEST_ID_HEADER, "req-ws-stomp-1");

        AtomicReference<String> receivedFrame = new AtomicReference<>();
        URI wsUri = URI.create("ws://127.0.0.1:" + gatewayPort + "/ws/websocket");
        org.springframework.web.reactive.socket.WebSocketHandler stompHandler =
                new org.springframework.web.reactive.socket.WebSocketHandler() {
                    @Override
                    public List<String> getSubProtocols() {
                        return List.of("v12.stomp", "auth." + userToken);
                    }

                    @Override
                    public Mono<Void> handle(org.springframework.web.reactive.socket.WebSocketSession session) {
                        String connectFrame = "CONNECT\naccept-version:1.2\n\n\0";
                        Mono<Void> send = session.send(Mono.just(session.textMessage(connectFrame)));
                        Mono<Void> receive = session.receive()
                                .map(WebSocketMessage::getPayloadAsText)
                                .next()
                                .doOnNext(receivedFrame::set)
                                .then();
                        return send.then(receive);
                    }
                };
        wsClient.execute(wsUri, wsHeaders, stompHandler).block(Duration.ofSeconds(10));

        assertThat(receivedFrame.get()).startsWith("CONNECTED\nversion:1.2");
        assertThat(lastWsHandshake.get()).isNotNull();
        assertThat(lastWsHandshake.get().userId()).isEqualTo("uploader-chatter");
        assertThat(lastWsHandshake.get().requestId()).isEqualTo("req-ws-stomp-1");
        assertThat(lastWsHandshake.get().protocols()).isEqualTo("v12.stomp");

        List<String> logs = allCapturedRootLogs();
        assertThat(logs).noneMatch(msg -> msg.contains(userToken));
    }

    private JsonNode fetchActuatorInfo() throws Exception {
        byte[] body = webTestClient.get().uri("/actuator/info")
                .exchange()
                .expectStatus().isOk()
                .expectBody()
                .returnResult()
                .getResponseBody();
        return objectMapper.readTree(body);
    }

    private JsonNode fetchAdminUpstreams(String adminToken) throws Exception {
        byte[] body = webTestClient.get().uri("/actuator/upstreams")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken)
                .exchange()
                .expectStatus().isOk()
                .expectBody()
                .returnResult()
                .getResponseBody();
        return objectMapper.readTree(body);
    }

    private static HttpServer createEchoServer(int port, String serviceName, AtomicReference<CapturedRequest> capture)
            throws IOException {
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", port), 0);
        server.setExecutor(Executors.newCachedThreadPool());
        server.createContext("/", exchange -> {
            byte[] body = exchange.getRequestBody().readAllBytes();
            if (capture != null) {
                capture.set(new CapturedRequest(
                        exchange.getRequestMethod(),
                        exchange.getRequestURI().getPath(),
                        exchange.getRequestHeaders().getFirst("X-User-Id"),
                        exchange.getRequestHeaders().getFirst("X-User-Roles"),
                        exchange.getRequestHeaders().getFirst(RequestObservabilityWebFilter.REQUEST_ID_HEADER),
                        exchange.getRequestHeaders().getFirst("Content-Type"),
                        body.length
                ));
            }
            sendJson(exchange, 200, "{\"success\":true,\"service\":\"" + serviceName + "\"}");
        });
        server.start();
        return server;
    }

    private static HttpServer createMediaServer(int port, AtomicReference<CapturedRequest> capture) throws IOException {
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", port), 0);
        server.setExecutor(Executors.newCachedThreadPool());
        server.createContext("/", exchange -> {
            byte[] body = exchange.getRequestBody().readAllBytes();
            capture.set(new CapturedRequest(
                    exchange.getRequestMethod(),
                    exchange.getRequestURI().getPath(),
                    exchange.getRequestHeaders().getFirst("X-User-Id"),
                    exchange.getRequestHeaders().getFirst("X-User-Roles"),
                    exchange.getRequestHeaders().getFirst(RequestObservabilityWebFilter.REQUEST_ID_HEADER),
                    exchange.getRequestHeaders().getFirst("Content-Type"),
                    body.length
            ));
            String responseJson = "{\"success\":true,\"bytesReceived\":" + body.length
                    + ",\"sha256\":\"" + sha256Hex(body) + "\"}";
            sendJson(exchange, 200, responseJson);
        });
        server.start();
        return server;
    }

    private static DisposableServer startChatWebSocketServer() {
        return reactor.netty.http.server.HttpServer.create()
                .host("127.0.0.1")
                .port(0)
                .handle((req, res) -> {
                    lastWsHandshake.set(new CapturedWsHandshake(
                            req.requestHeaders().get("X-User-Id"),
                            req.requestHeaders().get(RequestObservabilityWebFilter.REQUEST_ID_HEADER),
                            req.requestHeaders().get("Sec-WebSocket-Protocol")
                    ));
                    WebsocketServerSpec spec = WebsocketServerSpec.builder()
                            .protocols("v12.stomp")
                            .build();
                    return res.sendWebsocket((inbound, outbound) ->
                            outbound.sendString(inbound.receive().asString()
                                    .map(frame -> "CONNECTED\nversion:1.2\nuser:" + req.requestHeaders().get("X-User-Id") + "\n\n\0")),
                            spec);
                })
                .bindNow();
    }

    private static void sendJson(HttpExchange exchange, int status, String json) throws IOException {
        byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "application/json");
        exchange.sendResponseHeaders(status, bytes.length);
        try (OutputStream os = exchange.getResponseBody()) {
            os.write(bytes);
        }
    }

    private static String sha256Hex(byte[] bytes) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private record CapturedRequest(
            String method,
            String path,
            String userId,
            String userRoles,
            String requestId,
            String contentType,
            int bodyLength
    ) {
    }

    private record CapturedWsHandshake(
            String userId,
            String requestId,
            String protocols
    ) {
    }

    static final class MutableTestClock extends Clock {
        private final AtomicReference<Instant> current;

        MutableTestClock(Instant initial) {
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
