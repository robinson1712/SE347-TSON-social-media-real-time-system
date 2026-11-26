package com.socialapp.gateway.observability;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.classic.spi.ThrowableProxyUtil;
import ch.qos.logback.core.read.ListAppender;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.gateway.ratelimit.InMemorySlidingWindowRateLimiter;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.boot.actuate.info.Info;
import org.springframework.cloud.gateway.route.Route;
import org.springframework.cloud.gateway.support.ServerWebExchangeUtils;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.mock.http.server.reactive.MockServerHttpRequest;
import org.springframework.mock.web.server.MockServerWebExchange;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.server.WebFilterChain;
import reactor.core.publisher.Mono;

import java.io.IOException;
import java.net.ConnectException;
import java.net.URI;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class ObservabilityAndLogMaskingTest {

    private MutableClock clock;
    private UpstreamHealthTracker healthTracker;
    private RequestObservabilityWebFilter filter;
    private GatewayErrorWebExceptionHandler errorHandler;
    private ListAppender<ILoggingEvent> logAppender;
    private Logger rootLogger;
    private final ObjectMapper objectMapper = new ObjectMapper();

    @BeforeEach
    void setUp() {
        clock = new MutableClock(Instant.parse("2026-11-25T01:00:00Z"));
        healthTracker = new UpstreamHealthTracker(clock);
        filter = new RequestObservabilityWebFilter(healthTracker, clock);
        errorHandler = new GatewayErrorWebExceptionHandler();
        rootLogger = (Logger) LoggerFactory.getLogger(org.slf4j.Logger.ROOT_LOGGER_NAME);
        logAppender = new ListAppender<>();
        logAppender.start();
        rootLogger.addAppender(logAppender);
    }

    @AfterEach
    void tearDown() {
        rootLogger.detachAppender(logAppender);
    }

    private List<String> allRootLogTexts() {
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
    void masksTokensPasswordsWebsocketAuthAndPhoneNumbersWithoutCorruptingUuidsOrIps() {
        String sampleJwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhbGljZSJ9.signature12345";
        String input = "Authorization=Bearer " + sampleJwt
                + " Sec-WebSocket-Protocol=v12.stomp, auth." + sampleJwt
                + " {\"password\":\"P@ssw0rd!\",\"currentPassword\":\"OldPass1!\",\"newPassword\":\"NewPass2!\","
                + "\"refreshToken\":\"ref-secret-999\",\"phone\":\"+84901234567\"}"
                + " localPhone=0901234567 formattedPhone=+84 901 234 567 vn84=84912345678"
                + " uuid=550e8400-e29b-41d4-a716-446655440000 ip=198.51.100.9";

        String masked = SensitiveDataMasker.mask(input);

        assertThat(masked).doesNotContain(sampleJwt);
        assertThat(masked).doesNotContain("P@ssw0rd!");
        assertThat(masked).doesNotContain("OldPass1!");
        assertThat(masked).doesNotContain("NewPass2!");
        assertThat(masked).doesNotContain("ref-secret-999");
        assertThat(masked).doesNotContain("+84901234567");
        assertThat(masked).doesNotContain("0901234567");
        assertThat(masked).doesNotContain("+84 901 234 567");
        assertThat(masked).doesNotContain("84912345678");
        assertThat(masked).contains("v12.stomp");
        assertThat(masked).contains("550e8400-e29b-41d4-a716-446655440000");
        assertThat(masked).contains("198.51.100.9");

        String maskedQuery = SensitiveDataMasker.maskQuery(
                "page=1&token=" + sampleJwt + "&password=MySecret1&phone=%2B84901234567&q=0909888777");
        assertThat(maskedQuery).contains("page=1");
        assertThat(maskedQuery).doesNotContain(sampleJwt);
        assertThat(maskedQuery).doesNotContain("MySecret1");
        assertThat(maskedQuery).doesNotContain("84901234567");
        assertThat(maskedQuery).doesNotContain("0909888777");

        assertThat(SensitiveDataMasker.maskHeaderValue("Authorization", "Bearer " + sampleJwt))
                .isEqualTo(SensitiveDataMasker.REDACTED);
        assertThat(SensitiveDataMasker.maskHeaderValue("Sec-WebSocket-Protocol", "v12.stomp, auth." + sampleJwt))
                .isEqualTo("v12.stomp, auth.[REDACTED]");
    }

    @Test
    void propagatesOrGeneratesCorrelationIdAndSanitizesRequestLogs() {
        String sampleJwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhbGljZSJ9.signature99999";
        AtomicReference<String> downstreamRequestId = new AtomicReference<>();

        var generatedExchange = MockServerWebExchange.from(
                MockServerHttpRequest.get("/api/users/0901234567?token=" + sampleJwt + "&password=SecretPassword1&phone=0912345678")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + sampleJwt)
                        .build());
        WebFilterChain chain = exchange -> {
            downstreamRequestId.set(exchange.getRequest().getHeaders().getFirst(RequestObservabilityWebFilter.REQUEST_ID_HEADER));
            clock.advance(Duration.ofMillis(42));
            exchange.getResponse().setStatusCode(HttpStatus.OK);
            return Mono.empty();
        };

        filter.filter(generatedExchange, chain).block();

        String responseRequestId = generatedExchange.getResponse().getHeaders()
                .getFirst(RequestObservabilityWebFilter.REQUEST_ID_HEADER);
        assertThat(responseRequestId).isNotBlank();
        assertThat(downstreamRequestId.get()).isEqualTo(responseRequestId);

        List<String> messages = allRootLogTexts();
        assertThat(messages).anyMatch(msg -> msg.contains("requestId=" + responseRequestId) && msg.contains("durationMs=42"));
        assertThat(messages).noneMatch(msg -> msg.contains(sampleJwt)
                || msg.contains("SecretPassword1")
                || msg.contains("0901234567")
                || msg.contains("0912345678"));

        // Valid client-supplied X-Request-Id is preserved; CRLF-injected value is replaced.
        var customExchange = MockServerWebExchange.from(MockServerHttpRequest.get("/api/places")
                .header(RequestObservabilityWebFilter.REQUEST_ID_HEADER, "client-corr-123").build());
        filter.filter(customExchange, ex -> Mono.empty()).block();
        assertThat(customExchange.getResponse().getHeaders().getFirst(RequestObservabilityWebFilter.REQUEST_ID_HEADER))
                .isEqualTo("client-corr-123");

        var injectedExchange = MockServerWebExchange.from(MockServerHttpRequest.get("/api/places")
                .header(RequestObservabilityWebFilter.REQUEST_ID_HEADER, "bad\r\nid").build());
        filter.filter(injectedExchange, ex -> Mono.empty()).block();
        String sanitizedId = injectedExchange.getResponse().getHeaders().getFirst(RequestObservabilityWebFilter.REQUEST_ID_HEADER);
        assertThat(sanitizedId).doesNotContain("\r").doesNotContain("\n").isNotEqualTo("bad\r\nid");
    }

    @Test
    void tracksUpstreamDownAndRecoveryTransitionsWithRequestIdAndMaskedErrors() {
        Route postRoute = Route.async()
                .id("post-service")
                .uri(URI.create("lb://POST-SERVICE"))
                .predicate(ex -> true)
                .build();

        // 1. Healthy request
        var okExchange = MockServerWebExchange.from(MockServerHttpRequest.get("/api/reviews/rev-1/rating-summary")
                .header(RequestObservabilityWebFilter.REQUEST_ID_HEADER, "req-healthy-1").build());
        okExchange.getAttributes().put(ServerWebExchangeUtils.GATEWAY_ROUTE_ATTR, postRoute);
        filter.filter(okExchange, ex -> {
            clock.advance(Duration.ofMillis(15));
            ex.getResponse().setStatusCode(HttpStatus.OK);
            return Mono.empty();
        }).block();

        assertThat(healthTracker.get("post-service")).isPresent();
        assertThat(healthTracker.get("post-service").get().state()).isEqualTo(UpstreamHealthTracker.State.UP);
        assertThat(healthTracker.get("post-service").get().lastDurationMs()).isEqualTo(15L);

        // 2. Service shut down -> ConnectException carrying sensitive data gets masked and marks DOWN
        var downExchange = MockServerWebExchange.from(MockServerHttpRequest.get("/api/reviews/rev-1/rating-summary")
                .header(RequestObservabilityWebFilter.REQUEST_ID_HEADER, "req-down-2").build());
        downExchange.getAttributes().put(ServerWebExchangeUtils.GATEWAY_ROUTE_ATTR, postRoute);
        assertThatThrownBy(() -> filter.filter(downExchange, ex -> {
            clock.advance(Duration.ofMillis(120));
            return Mono.error(new ConnectException("Connection refused for phone=0901234567 password=TopSecret!"));
        }).block()).hasCauseInstanceOf(ConnectException.class);

        var downState = healthTracker.get("post-service").orElseThrow();
        assertThat(downState.state()).isEqualTo(UpstreamHealthTracker.State.DOWN);
        assertThat(downState.consecutiveFailures()).isEqualTo(1);
        assertThat(downState.lastRequestId()).isEqualTo("req-down-2");
        assertThat(downState.lastDurationMs()).isEqualTo(120L);
        assertThat(downState.lastError()).doesNotContain("0901234567").doesNotContain("TopSecret!");

        // 3. Service restarts -> next 200 transitions DOWN -> UP (RECOVERED)
        var recoveredExchange = MockServerWebExchange.from(MockServerHttpRequest.get("/api/reviews/rev-1/rating-summary")
                .header(RequestObservabilityWebFilter.REQUEST_ID_HEADER, "req-recovered-3").build());
        recoveredExchange.getAttributes().put(ServerWebExchangeUtils.GATEWAY_ROUTE_ATTR, postRoute);
        filter.filter(recoveredExchange, ex -> {
            clock.advance(Duration.ofMillis(25));
            ex.getResponse().setStatusCode(HttpStatus.OK);
            return Mono.empty();
        }).block();

        var recoveredState = healthTracker.get("post-service").orElseThrow();
        assertThat(recoveredState.state()).isEqualTo(UpstreamHealthTracker.State.UP);
        assertThat(recoveredState.consecutiveFailures()).isZero();
        assertThat(recoveredState.lastRequestId()).isEqualTo("req-recovered-3");
        assertThat(recoveredState.lastRecoveredAt()).isNotNull();

        List<String> messages = allRootLogTexts();
        assertThat(messages).anyMatch(m -> m.contains("Upstream service DOWN") && m.contains("service=post-service") && m.contains("requestId=req-down-2"));
        assertThat(messages).anyMatch(m -> m.contains("Upstream service RECOVERED") && m.contains("service=post-service") && m.contains("requestId=req-recovered-3"));
        assertThat(messages).noneMatch(m -> m.contains("0901234567") || m.contains("TopSecret!"));
    }

    @Test
    void customErrorHandlerMasksAllLogsOnUpstream5xxAndPreservesResponseStatusExceptions() throws Exception {
        String sampleJwt = "eyJhbGciOiJIUzUxMiJ9.eyJzdWIiOiJ0ZXN0LXVzZXIifQ.sig5xx123456";

        // 1. Upstream ConnectException -> 503 SERVICE_UNAVAILABLE with traceId and masked root logs
        var connectExchange = MockServerWebExchange.from(
                MockServerHttpRequest.get("/api/reviews/rev-1/rating-summary?phone=+84901234567&token=" + sampleJwt + "&password=secret")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + sampleJwt)
                        .header(RequestObservabilityWebFilter.REQUEST_ID_HEADER, "req-503-down")
                        .build());
        errorHandler.handle(connectExchange,
                new ConnectException("Connection refused to /api/reviews?phone=+84901234567&token=" + sampleJwt + "&password=secret"))
                .block();

        assertThat(connectExchange.getResponse().getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
        assertThat(connectExchange.getResponse().getHeaders().getFirst(RequestObservabilityWebFilter.REQUEST_ID_HEADER))
                .isEqualTo("req-503-down");
        JsonNode json503 = objectMapper.readTree(connectExchange.getResponse().getBodyAsString().block());
        assertThat(json503.path("success").asBoolean()).isFalse();
        assertThat(json503.path("code").asText()).isEqualTo("SERVICE_UNAVAILABLE");
        assertThat(json503.path("traceId").asText()).isEqualTo("req-503-down");
        assertThat(json503.path("timestamp").asText()).isNotBlank();
        assertThat(json503.toString()).doesNotContain("+84901234567").doesNotContain(sampleJwt).doesNotContain("secret");

        // 2. Upstream IOException -> 502 BAD_GATEWAY
        var ioExchange = MockServerWebExchange.from(
                MockServerHttpRequest.get("/api/posts/1?phone=+84901234567&token=" + sampleJwt)
                        .header(RequestObservabilityWebFilter.REQUEST_ID_HEADER, "req-502-io")
                        .build());
        errorHandler.handle(ioExchange, new IOException("Connection reset by peer")).block();
        assertThat(ioExchange.getResponse().getStatusCode()).isEqualTo(HttpStatus.BAD_GATEWAY);
        JsonNode json502 = objectMapper.readTree(ioExchange.getResponse().getBodyAsString().block());
        assertThat(json502.path("code").asText()).isEqualTo("BAD_GATEWAY");
        assertThat(json502.path("traceId").asText()).isEqualTo("req-502-io");

        // 3. Upstream TimeoutException -> 504 GATEWAY_TIMEOUT
        var timeoutExchange = MockServerWebExchange.from(
                MockServerHttpRequest.get("/api/posts/1")
                        .header(RequestObservabilityWebFilter.REQUEST_ID_HEADER, "req-504-timeout")
                        .build());
        errorHandler.handle(timeoutExchange, new TimeoutException("Read timed out")).block();
        assertThat(timeoutExchange.getResponse().getStatusCode()).isEqualTo(HttpStatus.GATEWAY_TIMEOUT);
        JsonNode json504 = objectMapper.readTree(timeoutExchange.getResponse().getBodyAsString().block());
        assertThat(json504.path("code").asText()).isEqualTo("GATEWAY_TIMEOUT");
        assertThat(json504.path("traceId").asText()).isEqualTo("req-504-timeout");

        // 4. ResponseStatusException preserves exact 4xx status codes (404, 400, 401, 429)
        for (HttpStatus expectedStatus : List.of(HttpStatus.NOT_FOUND, HttpStatus.BAD_REQUEST, HttpStatus.UNAUTHORIZED, HttpStatus.TOO_MANY_REQUESTS)) {
            var statusExchange = MockServerWebExchange.from(
                    MockServerHttpRequest.get("/api/test?phone=+84901234567&password=secret")
                            .header(RequestObservabilityWebFilter.REQUEST_ID_HEADER, "req-" + expectedStatus.value())
                            .build());
            errorHandler.handle(statusExchange, new ResponseStatusException(expectedStatus, "failed for token=" + sampleJwt)).block();
            assertThat(statusExchange.getResponse().getStatusCode()).isEqualTo(expectedStatus);
            JsonNode json = objectMapper.readTree(statusExchange.getResponse().getBodyAsString().block());
            assertThat(json.path("success").asBoolean()).isFalse();
            assertThat(json.path("traceId").asText()).isEqualTo("req-" + expectedStatus.value());
        }

        // Assert NO logger attached to root ever leaked raw phone, JWT, or password
        List<String> rootLogs = allRootLogTexts();
        assertThat(rootLogs).anyMatch(msg -> msg.contains("gateway_error") && msg.contains("requestId=req-503-down") && msg.contains("status=503"));
        assertThat(rootLogs).noneMatch(msg -> msg.contains(sampleJwt)
                || msg.contains("+84901234567")
                || msg.contains("84901234567")
                || msg.contains("password=secret")
                || msg.contains("secret"));
    }

    @Test
    @SuppressWarnings("unchecked")
    void publicActuatorInfoExposesOnlyUpDownWhileAdminDiagnosticsEndpointRetainsMaskedDetails() {
        healthTracker.recordFailure("post-service", 503, "corr-secret-req", 120L,
                "ConnectException for phone=+84901234567 password=secret");

        var limiter = new InMemorySlidingWindowRateLimiter(10, Duration.ofSeconds(60), clock);
        var publicActuator = new UpstreamObservabilityActuator(healthTracker, limiter);
        var adminEndpoint = new UpstreamDiagnosticsEndpoint(healthTracker);

        Info.Builder builder = new Info.Builder();
        publicActuator.contribute(builder);
        Info info = builder.build();

        Map<String, Object> gatewayDetail = (Map<String, Object>) info.getDetails().get("gateway");
        Map<String, Object> publicServices = (Map<String, Object>) gatewayDetail.get("upstreamServices");
        Map<String, Object> publicPost = (Map<String, Object>) publicServices.get("post-service");

        assertThat(publicPost).containsOnlyKeys("status");
        assertThat(publicPost.get("status")).isEqualTo("DOWN");
        assertThat(publicPost).doesNotContainKeys("lastError", "lastRequestId", "lastFailedAt", "consecutiveFailures");

        Map<String, Object> adminPayload = adminEndpoint.upstreams();
        Map<String, Object> adminServices = (Map<String, Object>) adminPayload.get("upstreamServices");
        Map<String, Object> adminPost = (Map<String, Object>) adminServices.get("post-service");
        assertThat(adminPost.get("status")).isEqualTo("DOWN");
        assertThat(adminPost.get("lastRequestId")).isEqualTo("corr-secret-req");
        assertThat(String.valueOf(adminPost.get("lastError")))
                .doesNotContain("+84901234567")
                .doesNotContain("secret");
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
