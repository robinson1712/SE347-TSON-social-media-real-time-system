package com.socialapp.gateway;

import com.socialapp.common.security.JwtTokenProvider;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.cloud.gateway.filter.ratelimit.RateLimiter;
import org.springframework.cloud.gateway.filter.ratelimit.RedisRateLimiter;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.reactive.server.WebTestClient;
import org.springframework.web.reactive.socket.WebSocketHandler;
import org.springframework.web.reactive.socket.WebSocketMessage;
import org.springframework.web.reactive.socket.WebSocketSession;
import org.springframework.web.reactive.socket.client.ReactorNettyWebSocketClient;
import reactor.core.publisher.Mono;
import reactor.netty.DisposableServer;
import reactor.netty.http.server.WebsocketServerSpec;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.when;

/**
 * PB-37 (Issue #81) AC4 Gateway WebSocket & Fanpage/Chat routing security tests:
 * - Rejects expired JWT, invalid JWT, refresh token, missing token with forged X-User-Id, and
 *   duplicate auth.* subprotocols on WebSocket handshake with 401 before reaching chat-service.
 * - Accepts valid JWT via Sec-WebSocket-Protocol: auth.<jwt>, strips credential, overwrites forged
 *   X-User-Id/X-User-Roles, and negotiates v12.stomp cleanly.
 * - Verifies PB-32/PB-34 protected routes and ensures /internal/** is never routed externally.
 */
@SpringBootTest(
        classes = ApiGatewayApplication.class,
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
                "eureka.client.enabled=false",
                "spring.cloud.config.enabled=false",
                "spring.config.import=",
                "app.rate-limit.auth.storage=memory",
                "management.health.redis.enabled=false",
                "management.tracing.enabled=false",
                "jwt.secret=pb37-gateway-test-secret-that-is-at-least-256-bits-long-for-hmac"
        }
)
class Pb37GatewayWebSocketSecurityTest {

    private static final String SECRET = "pb37-gateway-test-secret-that-is-at-least-256-bits-long-for-hmac";

    private static HttpServer postServer;
    private static HttpServer fanpageServer;
    private static DisposableServer chatWsServer;
    private static int postPort;
    private static int fanpagePort;
    private static int chatPort;

    private static final AtomicReference<CapturedHttp> lastPost = new AtomicReference<>();
    private static final AtomicReference<CapturedHttp> lastFanpage = new AtomicReference<>();
    private static final AtomicReference<CapturedWs> lastWs = new AtomicReference<>();
    private static final AtomicInteger wsUpstreamHits = new AtomicInteger();

    @LocalServerPort
    private int gatewayPort;

    @Autowired
    private WebTestClient webTestClient;

    @Autowired
    private JwtTokenProvider jwtTokenProvider;

    @MockBean
    private RedisRateLimiter redisRateLimiter;

    @BeforeAll
    static void startUpstreams() throws Exception {
        postServer = echoServer("post-service", lastPost);
        postPort = postServer.getAddress().getPort();
        fanpageServer = echoServer("fanpage-service", lastFanpage);
        fanpagePort = fanpageServer.getAddress().getPort();
        chatWsServer = startChatUpstream();
        chatPort = chatWsServer.port();
    }

    @AfterAll
    static void stopUpstreams() {
        if (postServer != null) postServer.stop(0);
        if (fanpageServer != null) fanpageServer.stop(0);
        if (chatWsServer != null) chatWsServer.disposeNow();
    }

    @DynamicPropertySource
    static void registerUpstreams(DynamicPropertyRegistry registry) {
        registry.add("spring.cloud.discovery.client.simple.instances.POST-SERVICE[0].uri", () -> "http://127.0.0.1:" + postPort);
        registry.add("spring.cloud.discovery.client.simple.instances.FANPAGE-SERVICE[0].uri", () -> "http://127.0.0.1:" + fanpagePort);
        registry.add("spring.cloud.discovery.client.simple.instances.CHAT-SERVICE[0].uri", () -> "http://127.0.0.1:" + chatPort);
    }

    @BeforeEach
    void setUp() {
        when(redisRateLimiter.isAllowed(anyString(), anyString()))
                .thenReturn(Mono.just(new RateLimiter.Response(true, Map.of())));
        lastPost.set(null);
        lastFanpage.set(null);
        lastWs.set(null);
        wsUpstreamHits.set(0);
    }

    @Test
    void ac4_websocketRejectsExpiredInvalidRefreshForgedAndDuplicateTokensWith401() {
        String expired = new JwtTokenProvider(SECRET, -5_000, 60_000).generateAccessToken("alice", List.of("USER"));
        String refresh = jwtTokenProvider.generateRefreshToken("alice");
        String valid = jwtTokenProvider.generateAccessToken("alice", List.of("USER"));

        // 1. Expired JWT on WebSocket upgrade -> 401 UNAUTHORIZED, upstream never reached.
        webTestClient.get().uri("/ws/websocket")
                .header("Upgrade", "websocket")
                .header("Connection", "Upgrade")
                .header("Sec-WebSocket-Protocol", "v12.stomp, auth." + expired)
                .exchange()
                .expectStatus().isUnauthorized()
                .expectBody().jsonPath("$.code").isEqualTo("UNAUTHENTICATED");

        // 2. Tampered / malformed JWT -> 401 UNAUTHORIZED.
        webTestClient.get().uri("/ws/websocket")
                .header("Upgrade", "websocket")
                .header("Connection", "Upgrade")
                .header("Sec-WebSocket-Protocol", "v12.stomp, auth.not-a-valid-jwt")
                .exchange()
                .expectStatus().isUnauthorized()
                .expectBody().jsonPath("$.code").isEqualTo("UNAUTHENTICATED");

        // 3. Refresh token used for WebSocket upgrade -> 401 UNAUTHORIZED.
        webTestClient.get().uri("/ws/websocket")
                .header("Upgrade", "websocket")
                .header("Connection", "Upgrade")
                .header("Sec-WebSocket-Protocol", "v12.stomp, auth." + refresh)
                .exchange()
                .expectStatus().isUnauthorized()
                .expectBody().jsonPath("$.code").isEqualTo("UNAUTHENTICATED");

        // 4. Missing token with forged X-User-Id / X-User-Roles -> 401 UNAUTHORIZED.
        webTestClient.get().uri("/ws/websocket")
                .header("Upgrade", "websocket")
                .header("Connection", "Upgrade")
                .header("X-User-Id", "victim-user")
                .header("X-User-Roles", "ADMIN")
                .header("Sec-WebSocket-Protocol", "v12.stomp")
                .exchange()
                .expectStatus().isUnauthorized()
                .expectBody().jsonPath("$.code").isEqualTo("UNAUTHENTICATED");

        // 5. Two auth.* subprotocols -> ambiguous credential -> 401 UNAUTHORIZED.
        webTestClient.get().uri("/ws/websocket")
                .header("Upgrade", "websocket")
                .header("Connection", "Upgrade")
                .header("Sec-WebSocket-Protocol", "v12.stomp, auth." + valid + ", auth." + valid)
                .exchange()
                .expectStatus().isUnauthorized();

        // 6. Real Netty WebSocket client attempting handshake with expired token fails cleanly (no session opened).
        ReactorNettyWebSocketClient wsClient = new ReactorNettyWebSocketClient();
        URI wsUri = URI.create("ws://127.0.0.1:" + gatewayPort + "/ws/websocket");
        assertThatThrownBy(() -> wsClient.execute(wsUri, new WebSocketHandler() {
            @Override
            public List<String> getSubProtocols() {
                return List.of("v12.stomp", "auth." + expired);
            }

            @Override
            public Mono<Void> handle(WebSocketSession session) {
                return Mono.empty();
            }
        }).block(Duration.ofSeconds(5))).isInstanceOf(RuntimeException.class);

        assertThat(wsUpstreamHits.get()).isZero();
        assertThat(lastWs.get()).isNull();
    }

    @Test
    void ac4_websocketWithValidJwtUpgradesStripsCredentialAndOverwritesForgedIdentity() {
        String valid = jwtTokenProvider.generateAccessToken("verified-alice", List.of("USER"));
        ReactorNettyWebSocketClient wsClient = new ReactorNettyWebSocketClient();
        HttpHeaders headers = new HttpHeaders();
        headers.add("X-User-Id", "forged-admin");
        headers.add("X-User-Roles", "ADMIN");

        AtomicReference<String> received = new AtomicReference<>();
        URI wsUri = URI.create("ws://127.0.0.1:" + gatewayPort + "/ws/websocket");
        wsClient.execute(wsUri, headers, new WebSocketHandler() {
            @Override
            public List<String> getSubProtocols() {
                return List.of("v12.stomp", "auth." + valid);
            }

            @Override
            public Mono<Void> handle(WebSocketSession session) {
                Mono<Void> send = session.send(Mono.just(session.textMessage("CONNECT\naccept-version:1.2\n\n\0")));
                Mono<Void> receive = session.receive().map(WebSocketMessage::getPayloadAsText).next()
                        .doOnNext(received::set).then();
                return send.then(receive);
            }
        }).block(Duration.ofSeconds(10));

        assertThat(received.get()).startsWith("CONNECTED\nversion:1.2\nuser:verified-alice");
        assertThat(wsUpstreamHits.get()).isEqualTo(1);
        assertThat(lastWs.get()).isNotNull();
        assertThat(lastWs.get().userId()).isEqualTo("verified-alice");
        assertThat(lastWs.get().userRoles()).isEqualTo("USER");
        assertThat(lastWs.get().protocols()).isEqualTo("v12.stomp");
    }

    @Test
    void ac1Ac2_gatewayEnforcesAuthOnFanpageAndChatRoutesAndHidesInternalEndpoints() {
        String ownerToken = jwtTokenProvider.generateAccessToken("owner-a", List.of("USER"));

        // Protected writes refuse unauthenticated callers.
        webTestClient.put().uri("/api/reviews/rev-1/fanpage-reply")
                .contentType(MediaType.APPLICATION_JSON).bodyValue("{\"content\":\"Hi\"}")
                .exchange().expectStatus().isUnauthorized();
        webTestClient.put().uri("/api/places/place-a/self-declared")
                .contentType(MediaType.APPLICATION_JSON).bodyValue("{\"amenityIds\":[\"wifi\"]}")
                .exchange().expectStatus().isUnauthorized();
        webTestClient.post().uri("/api/pages/page-a/admins")
                .contentType(MediaType.APPLICATION_JSON).bodyValue("{\"userId\":\"u2\",\"role\":\"ADMIN\"}")
                .exchange().expectStatus().isUnauthorized();
        webTestClient.post().uri("/api/chat/requests")
                .contentType(MediaType.APPLICATION_JSON).bodyValue("{\"recipientId\":\"u2\"}")
                .exchange().expectStatus().isUnauthorized();

        // Authenticated Fanpage reply forwards verified X-User-Id and X-Fanpage-Id, stripping forged headers.
        webTestClient.put().uri("/api/reviews/rev-1/fanpage-reply")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + ownerToken)
                .header("X-User-Id", "forged-other")
                .header("X-Fanpage-Id", "page-a-official")
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue("{\"content\":\"Cảm ơn bạn\"}")
                .exchange()
                .expectStatus().isOk()
                .expectBody().jsonPath("$.service").isEqualTo("post-service");
        assertThat(lastPost.get().userId()).isEqualTo("owner-a");
        assertThat(lastPost.get().fanpageId()).isEqualTo("page-a-official");

        // Authenticated /api/pages/** routes to fanpage-service.
        webTestClient.post().uri("/api/pages/page-a/admins")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + ownerToken)
                .header("X-User-Id", "forged-other")
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue("{\"userId\":\"u2\",\"role\":\"EDITOR\"}")
                .exchange()
                .expectStatus().isOk()
                .expectBody().jsonPath("$.service").isEqualTo("fanpage-service");
        assertThat(lastFanpage.get().userId()).isEqualTo("owner-a");

        // PB-47: admin ownership-transfer and dispute APIs reach fanpage-service, with JWT required.
        webTestClient.post().uri("/api/admin/fanpage-disputes")
                .contentType(MediaType.APPLICATION_JSON).bodyValue("{}")
                .exchange().expectStatus().isUnauthorized();
        for (String adminPath : List.of("/api/admin/pages/page-a/owner-transfer", "/api/admin/fanpage-disputes",
                "/api/admin/fanpage-disputes/d-1/resolve")) {
            webTestClient.post().uri(adminPath)
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + ownerToken)
                    .contentType(MediaType.APPLICATION_JSON).bodyValue("{}")
                    .exchange()
                    .expectStatus().isOk()
                    .expectBody().jsonPath("$.service").isEqualTo("fanpage-service");
            assertThat(lastFanpage.get().userId()).isEqualTo("owner-a");
        }

        // Private /internal/** endpoints are never exposed through Gateway.
        webTestClient.get().uri("/internal/fanpages/page-a/place-access?placeId=place-a&userId=owner-a")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + ownerToken)
                .exchange()
                .expectStatus().isNotFound();
    }

    private static HttpServer echoServer(String serviceName, AtomicReference<CapturedHttp> capture) throws IOException {
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.setExecutor(Executors.newCachedThreadPool());
        server.createContext("/", exchange -> {
            exchange.getRequestBody().readAllBytes();
            capture.set(new CapturedHttp(
                    exchange.getRequestURI().getPath(),
                    exchange.getRequestHeaders().getFirst("X-User-Id"),
                    exchange.getRequestHeaders().getFirst("X-User-Roles"),
                    exchange.getRequestHeaders().getFirst("X-Fanpage-Id")));
            byte[] resp = ("{\"success\":true,\"service\":\"" + serviceName + "\"}").getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, resp.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(resp);
            }
        });
        server.start();
        return server;
    }

    private static DisposableServer startChatUpstream() {
        return reactor.netty.http.server.HttpServer.create()
                .host("127.0.0.1")
                .port(0)
                .handle((req, res) -> {
                    wsUpstreamHits.incrementAndGet();
                    lastWs.set(new CapturedWs(
                            req.requestHeaders().get("X-User-Id"),
                            req.requestHeaders().get("X-User-Roles"),
                            req.requestHeaders().get("Sec-WebSocket-Protocol")));
                    WebsocketServerSpec spec = WebsocketServerSpec.builder().protocols("v12.stomp").build();
                    return res.sendWebsocket((in, out) -> out.sendString(in.receive().asString()
                            .map(f -> "CONNECTED\nversion:1.2\nuser:" + req.requestHeaders().get("X-User-Id") + "\n\n\0")), spec);
                })
                .bindNow();
    }

    private record CapturedHttp(String path, String userId, String userRoles, String fanpageId) {}
    private record CapturedWs(String userId, String userRoles, String protocols) {}
}
