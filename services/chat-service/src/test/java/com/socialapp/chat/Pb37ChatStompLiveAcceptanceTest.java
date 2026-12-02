package com.socialapp.chat;

import com.socialapp.chat.client.ChatFanpageClient;
import com.socialapp.chat.client.ChatRelationshipClient;
import com.socialapp.chat.document.Conversation;
import com.socialapp.chat.document.Message;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.mockito.Answers;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.messaging.converter.MappingJackson2MessageConverter;
import org.springframework.messaging.simp.stomp.StompFrameHandler;
import org.springframework.messaging.simp.stomp.StompHeaders;
import org.springframework.messaging.simp.stomp.StompSession;
import org.springframework.messaging.simp.stomp.StompSessionHandlerAdapter;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.web.socket.WebSocketHttpHeaders;
import org.springframework.web.socket.client.standard.StandardWebSocketClient;
import org.springframework.web.socket.messaging.WebSocketStompClient;

import java.lang.reflect.Type;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.when;

/**
 * PB-37 (Issue #81) AC3 & AC4 Live WebSocket STOMP + Real MongoDB acceptance test:
 * runs the real chat-service on a random port backed by a real MongoDB instance and real STOMP
 * clients. Run with RUN_NATIVE_MONGO_TESTS=true and CHAT_TEST_MONGO_URI=mongodb://127.0.0.1:27137.
 */
@EnabledIfEnvironmentVariable(named = "RUN_NATIVE_MONGO_TESTS", matches = "true")
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "spring.cloud.config.enabled=false",
        "app.security.require-gateway-auth=false",
        "spring.config.import=",
        "eureka.client.enabled=false",
        "spring.cloud.discovery.enabled=false",
        "management.tracing.enabled=false",
        "app.security.allowed-origins=http://localhost:3000",
        "stomp.limits.send-burst=100"
})
class Pb37ChatStompLiveAcceptanceTest {

    private static final String DATABASE = "pb37_chat_live_" + UUID.randomUUID().toString().replace("-", "");
    private static MongoTemplate cleanup;

    @DynamicPropertySource
    static void mongo(DynamicPropertyRegistry registry) {
        String base = System.getenv().getOrDefault("CHAT_TEST_MONGO_URI", "mongodb://127.0.0.1:27017");
        registry.add("spring.data.mongodb.uri", () -> base.replaceAll("/+$", "") + "/" + DATABASE);
    }

    @LocalServerPort
    private int port;
    @Autowired
    private TestRestTemplate rest;
    @Autowired
    private MongoTemplate mongo;

    @MockBean
    private ChatRelationshipClient relationships;
    @MockBean
    private ChatFanpageClient fanpages;
    @MockBean
    private KafkaTemplate<String, Object> kafkaTemplate;
    @MockBean(answer = Answers.RETURNS_DEEP_STUBS)
    private StringRedisTemplate redis;

    private String run;
    private String friendA, friendB, observer;
    private String strangerReject, strangerAccept, recipient;
    private String ownerA, managerA, pageOfficial, pagePending;

    @BeforeEach
    void setUp() {
        cleanup = mongo;
        run = UUID.randomUUID().toString().substring(0, 8);
        friendA = "friend-a-" + run;
        friendB = "friend-b-" + run;
        observer = "observer-" + run;
        strangerReject = "stranger-rej-" + run;
        strangerAccept = "stranger-acc-" + run;
        recipient = "recipient-" + run;
        ownerA = "owner-a-" + run;
        managerA = "manager-a-" + run;
        pageOfficial = "page-official-" + run;
        pagePending = "page-pending-" + run;

        when(relationships.get(anyString(), anyString())).thenReturn(new ChatRelationshipClient.Relationship(false, false));
        when(relationships.get(friendA, friendB)).thenReturn(new ChatRelationshipClient.Relationship(false, true));
        when(relationships.get(friendB, friendA)).thenReturn(new ChatRelationshipClient.Relationship(false, true));

        when(fanpages.chatAccess(anyString(), anyString())).thenReturn(new ChatFanpageClient.ChatAccess(false, false));
        when(fanpages.chatAccess(pageOfficial, ownerA)).thenReturn(new ChatFanpageClient.ChatAccess(true, true));
        when(fanpages.chatAccess(pageOfficial, managerA)).thenReturn(new ChatFanpageClient.ChatAccess(true, true));
        when(fanpages.chatManagers(anyString())).thenReturn(List.of());
        when(fanpages.chatManagers(pageOfficial)).thenReturn(List.of(ownerA, managerA));
    }

    @AfterAll
    static void dropDatabase() {
        if (cleanup != null) {
            cleanup.getDb().drop();
        }
    }

    @Test
    void ac3_friendsExchangeStompWithoutLeakingToObserverAndReconnectDeliversOnceWithoutDuplicates() throws Exception {
        ResponseEntity<Map<String, Object>> created = post(friendA, "/api/chat/conversations",
                Map.of("participantIds", List.of(friendB)));
        assertThat(created.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        String convId = (String) data(created).get("id");

        try (StompClient a = connect(friendA); StompClient obs = connect(observer)) {
            // Session 1 for friendB
            try (StompClient bSession1 = connect(friendB)) {
                a.send(convId, "Tin nhắn 1 trước reconnect", "pb37-m1");
                Map<String, Object> m1 = bSession1.messages.poll(5, TimeUnit.SECONDS);
                assertThat(m1).isNotNull()
                        .containsEntry("conversationId", convId)
                        .containsEntry("senderId", friendA)
                        .containsEntry("content", "Tin nhắn 1 trước reconnect");
                assertThat(a.messages.poll(5, TimeUnit.SECONDS))
                        .containsEntry("content", "Tin nhắn 1 trước reconnect");
                assertThat(obs.messages.poll(300, TimeUnit.MILLISECONDS)).isNull();
            }

            // friendB is now disconnected; friendA sends offline message M2.
            Thread.sleep(200);
            a.send(convId, "Tin nhắn 2 lúc mất kết nối", "pb37-m2");
            assertThat(a.messages.poll(5, TimeUnit.SECONDS)).containsEntry("content", "Tin nhắn 2 lúc mất kết nối");

            // Session 2 for friendB reconnects cleanly.
            try (StompClient bSession2 = connect(friendB)) {
                // Reconnect does not replay/duplicate M1 or M2 spontaneously over STOMP.
                assertThat(bSession2.messages.poll(300, TimeUnit.MILLISECONDS)).isNull();

                // Loading history returns exactly 2 distinct messages (M2, M1).
                @SuppressWarnings("unchecked")
                List<Map<String, Object>> history = (List<Map<String, Object>>) data(
                        get(friendB, "/api/chat/conversations/" + convId + "/messages?page=0&size=20")).get("content");
                assertThat(history).hasSize(2);
                assertThat(history).extracting(m -> m.get("id")).doesNotHaveDuplicates();

                // friendA sends M3 after reconnect -> friendB receives EXACTLY 1 STOMP frame (no stale-session duplicate!).
                a.send(convId, "Tin nhắn 3 sau reconnect", "pb37-m3");
                Map<String, Object> m3 = bSession2.messages.poll(5, TimeUnit.SECONDS);
                assertThat(m3).isNotNull().containsEntry("content", "Tin nhắn 3 sau reconnect");
                assertThat(bSession2.messages.poll(500, TimeUnit.MILLISECONDS)).isNull();
                assertThat(obs.messages.poll(300, TimeUnit.MILLISECONDS)).isNull();
            }
        }

        assertThat(mongo.count(Query.query(Criteria.where("conversationId").is(convId)), Message.class)).isEqualTo(3);
    }

    @Test
    void ac3_strangerRejectVsAcceptAndOfficialFanpageIdentityIsolation() throws Exception {
        // 1. Stranger DM directly is refused.
        assertThat(post(strangerReject, "/api/chat/conversations", Map.of("participantIds", List.of(recipient)))
                .getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);

        // 2. Stranger 1 sends request -> Recipient REJECTS -> 0 conversation, still refused.
        String rejReqId = (String) data(post(strangerReject, "/api/chat/requests", Map.of("recipientId", recipient))).get("id");
        ResponseEntity<Map<String, Object>> rejected = post(recipient, "/api/chat/requests/" + rejReqId + "/reject", Map.of());
        assertThat(rejected.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(data(rejected)).containsEntry("status", "REJECTED");
        assertThat(mongo.count(Query.query(Criteria.where("participantIds").all(strangerReject, recipient)), Conversation.class)).isZero();
        assertThat(post(strangerReject, "/api/chat/conversations", Map.of("participantIds", List.of(recipient)))
                .getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);

        // 3. Stranger 2 sends request -> Recipient ACCEPTS -> opens conversation -> live STOMP works both ways.
        try (StompClient r = connect(recipient); StompClient s = connect(strangerAccept)) {
            ResponseEntity<Map<String, Object>> createdReq = post(strangerAccept, "/api/chat/requests",
                    Map.of("recipientId", recipient));
            assertThat(createdReq.getStatusCode()).isEqualTo(HttpStatus.CREATED);
            String accReqId = (String) data(createdReq).get("id");
            assertThat(r.requests.poll(5, TimeUnit.SECONDS)).containsEntry("id", accReqId).containsEntry("status", "PENDING");

            ResponseEntity<Map<String, Object>> accepted = post(recipient, "/api/chat/requests/" + accReqId + "/accept", Map.of());
            assertThat(accepted.getStatusCode()).isEqualTo(HttpStatus.OK);
            String convId = (String) data(accepted).get("conversationId");
            assertThat(convId).isNotBlank();
            assertThat(s.requests.poll(5, TimeUnit.SECONDS)).containsEntry("id", accReqId).containsEntry("status", "ACCEPTED");

            s.send(convId, "Xin chào sau khi được chấp nhận", "pb37-s1");
            assertThat(r.messages.poll(5, TimeUnit.SECONDS)).containsEntry("content", "Xin chào sau khi được chấp nhận");
            assertThat(s.messages.poll(5, TimeUnit.SECONDS)).containsEntry("content", "Xin chào sau khi được chấp nhận");
            r.send(convId, "Chào bạn nhé", "pb37-r1");
            assertThat(s.messages.poll(5, TimeUnit.SECONDS)).containsEntry("content", "Chào bạn nhé");
        }

        // 4. Unverified Fanpage is refused; Official Fanpage opens dm-page:{page}:{recipient} bound to Fanpage identity.
        ResponseEntity<Map<String, Object>> unverifiedRefused = post(ownerA, "/api/chat/requests",
                Map.of("recipientId", recipient, "fanpageId", pagePending));
        assertThat(unverifiedRefused.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(unverifiedRefused.getBody()).containsEntry("code", "FANPAGE_CHAT_NOT_ALLOWED");

        ResponseEntity<Map<String, Object>> pageReq = post(ownerA, "/api/chat/requests",
                Map.of("recipientId", recipient, "fanpageId", pageOfficial));
        assertThat(pageReq.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        String pageReqId = (String) data(pageReq).get("id");

        String pageConvId = (String) data(post(recipient, "/api/chat/requests/" + pageReqId + "/accept", Map.of()))
                .get("conversationId");
        assertThat(pageConvId).isEqualTo("dm-page:" + pageOfficial + ":" + recipient);

        try (StompClient own = connect(ownerA); StompClient mgr = connect(managerA); StompClient rec = connect(recipient)) {
            own.send(pageConvId, "Fanpage hỗ trợ bạn nhé", "pb37-fp1");
            Map<String, Object> msgToCustomer = rec.messages.poll(5, TimeUnit.SECONDS);
            assertThat(msgToCustomer)
                    .containsEntry("senderId", pageOfficial)
                    .containsEntry("content", "Fanpage hỗ trợ bạn nhé")
                    .doesNotContainKey("actingUserId");
            assertThat(mgr.messages.poll(5, TimeUnit.SECONDS)).containsEntry("senderId", pageOfficial);
        }
    }

    @Test
    void ac4_blockStopsBothDirectionsOverRestAndStompAndMissingIdentityHandshakeFails() throws Exception {
        // 1. Friends open conversation, then Block is applied -> both REST and STOMP blocked in both directions.
        String convId = (String) data(post(friendA, "/api/chat/conversations",
                Map.of("participantIds", List.of(friendB)))).get("id");
        when(relationships.get(friendA, friendB)).thenReturn(new ChatRelationshipClient.Relationship(true, false));
        when(relationships.get(friendB, friendA)).thenReturn(new ChatRelationshipClient.Relationship(true, false));

        ResponseEntity<Map<String, Object>> blockedRest = post(friendA, "/api/chat/conversations",
                Map.of("participantIds", List.of(friendB)));
        assertThat(blockedRest.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(blockedRest.getBody()).containsEntry("code", "BLOCKED");

        try (StompClient a = connect(friendA); StompClient b = connect(friendB)) {
            a.send(convId, "Tin bị chặn chiều A->B", "pb37-blk-ab");
            assertThat(a.errors.poll(5, TimeUnit.SECONDS))
                    .containsEntry("code", "BLOCKED")
                    .containsEntry("status", 403)
                    .containsEntry("clientMessageId", "pb37-blk-ab");
            assertThat(b.messages.poll(400, TimeUnit.MILLISECONDS)).isNull();

            b.send(convId, "Tin bị chặn chiều B->A", "pb37-blk-ba");
            assertThat(b.errors.poll(5, TimeUnit.SECONDS))
                    .containsEntry("code", "BLOCKED")
                    .containsEntry("status", 403)
                    .containsEntry("clientMessageId", "pb37-blk-ba");
            assertThat(a.messages.poll(400, TimeUnit.MILLISECONDS)).isNull();
        }
        assertThat(mongo.count(Query.query(Criteria.where("conversationId").is(convId)), Message.class)).isZero();

        // 2. Direct WebSocket handshake without X-User-Id header is rejected at handshake level.
        WebSocketStompClient rawClient = new WebSocketStompClient(new StandardWebSocketClient());
        rawClient.setMessageConverter(new MappingJackson2MessageConverter());
        try {
            assertThatThrownBy(() -> rawClient.connectAsync(
                    "ws://localhost:" + port + "/ws/websocket",
                    new WebSocketHttpHeaders(),
                    new StompSessionHandlerAdapter() {}).get(5, TimeUnit.SECONDS))
                    .isInstanceOf(ExecutionException.class);
        } finally {
            rawClient.stop();
        }
    }

    // ---- helpers ----

    private ResponseEntity<Map<String, Object>> post(String userId, String path, Object body) {
        return rest.exchange(path, HttpMethod.POST, new HttpEntity<>(body, headers(userId)),
                new ParameterizedTypeReference<>() {});
    }

    private ResponseEntity<Map<String, Object>> get(String userId, String path) {
        return rest.exchange(path, HttpMethod.GET, new HttpEntity<>(headers(userId)),
                new ParameterizedTypeReference<>() {});
    }

    private static HttpHeaders headers(String userId) {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.set("X-User-Id", userId);
        headers.set("X-User-Roles", "USER");
        return headers;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> data(ResponseEntity<Map<String, Object>> response) {
        assertThat(response.getBody()).as("body of %s", response.getStatusCode()).isNotNull();
        return (Map<String, Object>) response.getBody().get("data");
    }

    private StompClient connect(String userId) throws Exception {
        WebSocketStompClient stomp = new WebSocketStompClient(new StandardWebSocketClient());
        stomp.setMessageConverter(new MappingJackson2MessageConverter());
        WebSocketHttpHeaders handshake = new WebSocketHttpHeaders();
        handshake.add("X-User-Id", userId);
        StompSession session = stomp.connectAsync("ws://localhost:" + port + "/ws/websocket", handshake,
                new StompSessionHandlerAdapter() {}).get(10, TimeUnit.SECONDS);
        StompClient client = new StompClient(stomp, session);
        client.subscribe("/user/queue/messages", client.messages);
        client.subscribe("/user/queue/errors", client.errors);
        client.subscribe("/user/queue/chat-requests", client.requests);
        Thread.sleep(200);
        return client;
    }

    private static final class StompClient implements AutoCloseable {
        private final WebSocketStompClient stomp;
        private final StompSession session;
        private final BlockingQueue<Map<String, Object>> messages = new LinkedBlockingQueue<>();
        private final BlockingQueue<Map<String, Object>> errors = new LinkedBlockingQueue<>();
        private final BlockingQueue<Map<String, Object>> requests = new LinkedBlockingQueue<>();

        private StompClient(WebSocketStompClient stomp, StompSession session) {
            this.stomp = stomp;
            this.session = session;
        }

        private void subscribe(String destination, BlockingQueue<Map<String, Object>> sink) {
            session.subscribe(destination, new StompFrameHandler() {
                @Override
                public Type getPayloadType(StompHeaders headers) {
                    return Map.class;
                }

                @Override
                @SuppressWarnings("unchecked")
                public void handleFrame(StompHeaders headers, Object payload) {
                    sink.add((Map<String, Object>) payload);
                }
            });
        }

        private void send(String conversationId, String content, String clientMessageId) {
            Map<String, Object> body = new HashMap<>();
            body.put("conversationId", conversationId);
            body.put("content", content);
            body.put("clientMessageId", clientMessageId);
            session.send("/app/chat.send", body);
        }

        @Override
        public void close() {
            if (session.isConnected()) {
                session.disconnect();
            }
            stomp.stop();
        }
    }
}
