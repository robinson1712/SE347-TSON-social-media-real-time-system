package com.socialapp.chat;

import com.socialapp.chat.client.ChatFanpageClient;
import com.socialapp.chat.client.ChatRelationshipClient;
import com.socialapp.chat.document.ChatRequest;
import com.socialapp.chat.document.ChatRequestStatus;
import com.socialapp.chat.document.Conversation;
import com.socialapp.chat.document.ConversationType;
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
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.when;

/**
 * PB-34 smoke: the real chat-service on a random port, a real MongoDB and real STOMP clients
 * over WebSocket. Only the user-service/fanpage-service lookups, Kafka and Redis presence are
 * stubbed. Run with RUN_NATIVE_MONGO_TESTS=true and CHAT_TEST_MONGO_URI=mongodb://host:port
 * (each run uses and then drops its own database).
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
class ChatRequestStompSmokeTest {

    private static final String DATABASE = "chat_smoke_" + UUID.randomUUID().toString().replace("-", "");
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

    private final String run = UUID.randomUUID().toString().substring(0, 8);
    private final String friendA = "friend-a-" + run, friendB = "friend-b-" + run;
    private final String stranger = "stranger-" + run, follower = "follower-" + run, user = "user-" + run;
    private final String manager = "manager-" + run, page = "page-" + run, unverifiedPage = "unverified-" + run;
    private final String colleague = "colleague-" + run;

    @BeforeEach
    void relationships() {
        cleanup = mongo;
        when(relationships.get(anyString(), anyString())).thenReturn(new ChatRelationshipClient.Relationship(false, false));
        when(relationships.get(friendA, friendB)).thenReturn(new ChatRelationshipClient.Relationship(false, true));
        when(relationships.get(friendB, friendA)).thenReturn(new ChatRelationshipClient.Relationship(false, true));
        when(fanpages.chatAccess(anyString(), anyString())).thenReturn(new ChatFanpageClient.ChatAccess(false, false));
        when(fanpages.chatAccess(page, manager)).thenReturn(new ChatFanpageClient.ChatAccess(true, true));
        when(fanpages.chatAccess(page, colleague)).thenReturn(new ChatFanpageClient.ChatAccess(true, true));
        when(fanpages.chatManagers(anyString())).thenReturn(List.of());
        when(fanpages.chatManagers(page)).thenReturn(List.of(manager, colleague));
    }

    @AfterAll
    static void dropDatabase() {
        if (cleanup != null) {
            cleanup.getDb().drop();
        }
    }

    @Test
    void ac1_friendsShareOneConversationAndMessageOverStomp() throws Exception {
        ResponseEntity<Map<String, Object>> first = post(friendA, "/api/chat/conversations", Map.of("participantIds", List.of(friendB)));
        ResponseEntity<Map<String, Object>> second = post(friendB, "/api/chat/conversations", Map.of("participantIds", List.of(friendA)));
        assertThat(first.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        String conversationId = (String) data(first).get("id");
        assertThat(data(second).get("id")).isEqualTo(conversationId);

        try (Client a = connect(friendA); Client b = connect(friendB)) {
            a.send(conversationId, "chào bạn", "c-1");
            assertThat(b.messages.poll(5, TimeUnit.SECONDS)).containsEntry("content", "chào bạn");
            assertThat(a.errors.poll(300, TimeUnit.MILLISECONDS)).isNull();
        }
    }

    @Test
    void ac2_ac4_strangersAndFollowersCannotOpenOrWriteBeforeAnAcceptedRequest() throws Exception {
        ResponseEntity<Map<String, Object>> direct = post(stranger, "/api/chat/conversations", Map.of("participantIds", List.of(user)));
        assertThat(direct.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(direct.getBody()).containsEntry("code", "CHAT_REQUEST_REQUIRED");
        // A Follow is not a friendship.
        assertThat(post(follower, "/api/chat/conversations", Map.of("participantIds", List.of(user))).getStatusCode())
                .isEqualTo(HttpStatus.FORBIDDEN);

        // A conversation stored before chat requests existed cannot be used to bypass them.
        Conversation legacy = mongo.insert(Conversation.builder().id("legacy-" + run).type(ConversationType.PRIVATE)
                .participantIds(new ArrayList<>(List.of(stranger, user))).build());
        try (Client s = connect(stranger); Client u = connect(user)) {
            s.send(legacy.getId(), "xin chào", "draft-1");
            Map<String, Object> error = s.errors.poll(5, TimeUnit.SECONDS);
            assertThat(error).containsEntry("code", "CHAT_REQUEST_REQUIRED").containsEntry("clientMessageId", "draft-1");
            assertThat(u.messages.poll(500, TimeUnit.MILLISECONDS)).isNull();
            assertThat(s.messages.poll(10, TimeUnit.MILLISECONDS)).isNull();
        }
        assertThat(mongo.count(Query.query(Criteria.where("conversationId").is(legacy.getId())), Message.class)).isZero();

        // The request itself stays PENDING and still opens nothing.
        ResponseEntity<Map<String, Object>> request = post(stranger, "/api/chat/requests", Map.of("recipientId", user));
        assertThat(request.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        assertThat(data(request)).containsEntry("status", "PENDING");
        assertThat(post(stranger, "/api/chat/conversations", Map.of("participantIds", List.of(user))).getStatusCode())
                .isEqualTo(HttpStatus.FORBIDDEN);
    }

    @Test
    void ac3_ac5_duplicateRequestsAndConcurrentAcceptsOpenExactlyOneConversation() throws Exception {
        try (Client u = connect(user); Client s = connect(stranger)) {
            List<ResponseEntity<Map<String, Object>>> sends = concurrently(6,
                    () -> post(stranger, "/api/chat/requests", Map.of("recipientId", user)));
            Set<Object> ids = new HashSet<>();
            sends.forEach(response -> {
                assertThat(response.getStatusCode().is2xxSuccessful()).isTrue();
                ids.add(data(response).get("id"));
            });
            assertThat(ids).hasSize(1);
            assertThat(mongo.indexOps(ChatRequest.class).getIndexInfo())
                    .anySatisfy(index -> {
                        assertThat(index.getName()).isEqualTo("one_pending_per_pair");
                        assertThat(index.isUnique()).isTrue();
                        assertThat(index.getPartialFilterExpression()).contains("PENDING");
                    });
            assertThat(mongo.count(Query.query(Criteria.where("senderId").is(stranger).and("status").is("PENDING")),
                    ChatRequest.class)).isEqualTo(1);
            String requestId = (String) ids.iterator().next();
            assertThat(u.requests.poll(5, TimeUnit.SECONDS)).containsEntry("id", requestId).containsEntry("status", "PENDING");

            List<Map<String, Object>> incoming = list(get(user, "/api/chat/requests?box=incoming"));
            assertThat(incoming).extracting(view -> view.get("id")).containsExactly(requestId);

            List<ResponseEntity<Map<String, Object>>> accepts = concurrently(8,
                    () -> post(user, "/api/chat/requests/" + requestId + "/accept", Map.of()));
            Set<Object> conversations = new HashSet<>();
            accepts.forEach(response -> {
                assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
                conversations.add(data(response).get("conversationId"));
            });
            assertThat(conversations).hasSize(1).doesNotContainNull();
            assertThat(mongo.count(Query.query(Criteria.where("participantIds").all(stranger, user)), Conversation.class))
                    .isEqualTo(1);
            assertThat(s.requests.poll(5, TimeUnit.SECONDS)).containsEntry("status", "ACCEPTED");
            assertThat(s.requests.poll(300, TimeUnit.MILLISECONDS)).isNull(); // announced once

            String conversationId = (String) conversations.iterator().next();
            s.send(conversationId, "cảm ơn đã chấp nhận", "c-2");
            assertThat(u.messages.poll(5, TimeUnit.SECONDS)).containsEntry("content", "cảm ơn đã chấp nhận");
            u.send(conversationId, "không có gì", "c-3");
            assertThat(s.messages.poll(5, TimeUnit.SECONDS)).isNotNull();

            // Rejecting after acceptance is refused; the conversation stays.
            assertThat(post(user, "/api/chat/requests/" + requestId + "/reject", Map.of()).getStatusCode())
                    .isEqualTo(HttpStatus.CONFLICT);
        }
    }

    @Test
    void ac3_ac5_rejectOpensNothingAndAcceptRejectRaceHasOneOutcome() throws Exception {
        String requestId = (String) data(post(stranger, "/api/chat/requests", Map.of("recipientId", user))).get("id");
        // Not the recipient: looks like a missing request.
        assertThat(post(stranger, "/api/chat/requests/" + requestId + "/accept", Map.of()).getStatusCode())
                .isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(data(post(user, "/api/chat/requests/" + requestId + "/reject", Map.of()))).containsEntry("status", "REJECTED");
        assertThat(post(user, "/api/chat/requests/" + requestId + "/accept", Map.of()).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(mongo.count(Query.query(Criteria.where("participantIds").all(stranger, user)), Conversation.class)).isZero();
        assertThat(post(stranger, "/api/chat/conversations", Map.of("participantIds", List.of(user))).getStatusCode())
                .isEqualTo(HttpStatus.FORBIDDEN);

        String raced = (String) data(post(follower, "/api/chat/requests", Map.of("recipientId", user))).get("id");
        List<ResponseEntity<Map<String, Object>>> outcomes = concurrently(6, new Callable<>() {
            private int calls;
            @Override
            public synchronized ResponseEntity<Map<String, Object>> call() {
                String action = calls++ % 2 == 0 ? "accept" : "reject";
                return post(user, "/api/chat/requests/" + raced + "/" + action, Map.of());
            }
        });
        ChatRequest stored = mongo.findById(raced, ChatRequest.class);
        assertThat(stored.getStatus()).isIn(ChatRequestStatus.ACCEPTED, ChatRequestStatus.REJECTED);
        long conversations = mongo.count(Query.query(Criteria.where("participantIds").all(follower, user)), Conversation.class);
        assertThat(conversations).isEqualTo(stored.getStatus() == ChatRequestStatus.ACCEPTED ? 1 : 0);
        outcomes.forEach(response -> assertThat(response.getStatusCode()).isIn(HttpStatus.OK, HttpStatus.CONFLICT));
    }

    @Test
    void officialFanpageRequestOpensASeparateConversationAndUnverifiedPagesAreRefused() throws Exception {
        ResponseEntity<Map<String, Object>> refused = post(manager, "/api/chat/requests",
                Map.of("recipientId", user, "fanpageId", unverifiedPage));
        assertThat(refused.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(refused.getBody()).containsEntry("code", "FANPAGE_CHAT_NOT_ALLOWED");

        String requestId = (String) data(post(manager, "/api/chat/requests", Map.of("recipientId", user, "fanpageId", page))).get("id");
        // A second manager of the same Fanpage gets the same PENDING request, not a duplicate.
        ResponseEntity<Map<String, Object>> again = post(colleague, "/api/chat/requests", Map.of("recipientId", user, "fanpageId", page));
        assertThat(again.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(data(again)).containsEntry("id", requestId);
        List<Map<String, Object>> incoming = list(get(user, "/api/chat/requests?box=incoming")).stream()
                .filter(view -> page.equals(view.get("fanpageId"))).toList();
        assertThat(incoming).singleElement().satisfies(view -> assertThat(view).containsEntry("senderId", null));

        String conversationId = (String) data(post(user, "/api/chat/requests/" + requestId + "/accept", Map.of())).get("conversationId");
        assertThat(conversationId).isEqualTo("dm-page:" + page + ":" + user);
        Conversation conversation = mongo.findById(conversationId, Conversation.class);
        assertThat(conversation.getFanpageId()).isEqualTo(page);
        assertThat(conversation.getParticipantIds()).containsExactlyInAnyOrder(page, user);
        assertThat(post(colleague, "/api/chat/requests", Map.of("recipientId", user, "fanpageId", page)).getBody())
                .containsEntry("code", "CHAT_ALREADY_OPEN");

        try (Client m = connect(manager); Client c = connect(colleague); Client u = connect(user)) {
            m.send(conversationId, "Fanpage xin chào", "c-4");
            Map<String, Object> received = u.messages.poll(5, TimeUnit.SECONDS);
            assertThat(received).containsEntry("content", "Fanpage xin chào").containsEntry("senderId", page)
                    .doesNotContainKey("actingUserId");
            assertThat(c.messages.poll(5, TimeUnit.SECONDS)).containsEntry("senderId", page);
            assertThat(m.messages.poll(5, TimeUnit.SECONDS)).containsEntry("senderId", page);

            // The other manager takes over the same conversation.
            c.send(conversationId, "Bên mình hỗ trợ tiếp nhé", "c-5");
            assertThat(u.messages.poll(5, TimeUnit.SECONDS)).containsEntry("senderId", page);

            // Nothing the user can read names a manager.
            String seenByUser = String.valueOf(get(user, "/api/chat/conversations").getBody())
                    + get(user, "/api/chat/conversations/" + conversationId + "/messages").getBody();
            assertThat(seenByUser).contains(page).doesNotContain(manager).doesNotContain(colleague);

            // The manager is removed from the Fanpage: no more reading, writing or live delivery.
            when(fanpages.chatAccess(page, manager)).thenReturn(new ChatFanpageClient.ChatAccess(true, false));
            when(fanpages.chatManagers(page)).thenReturn(List.of(colleague));
            m.messages.clear();
            c.messages.clear();
            m.send(conversationId, "vẫn còn quyền?", "c-6");
            assertThat(m.errors.poll(5, TimeUnit.SECONDS)).containsEntry("status", 403);
            assertThat(u.messages.poll(500, TimeUnit.MILLISECONDS)).isNull();

            u.send(conversationId, "Cảm ơn shop", "c-7");
            assertThat(c.messages.poll(5, TimeUnit.SECONDS)).containsEntry("content", "Cảm ơn shop");
            assertThat(m.messages.poll(500, TimeUnit.MILLISECONDS)).isNull();
        }
        assertThat(get(manager, "/api/chat/conversations/" + conversationId + "/messages").getStatusCode())
                .isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(get(manager, "/api/chat/conversations?fanpageId=" + page).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(String.valueOf(get(manager, "/api/chat/conversations").getBody())).doesNotContain(conversationId);
        assertThat(list(get(colleague, "/api/chat/conversations?fanpageId=" + page)))
                .extracting(view -> view.get("id")).containsExactly(conversationId);
    }

    @Test
    void blockAfterAcceptStopsMessagesOverStomp() throws Exception {
        String requestId = (String) data(post(stranger, "/api/chat/requests", Map.of("recipientId", user))).get("id");
        String conversationId = (String) data(post(user, "/api/chat/requests/" + requestId + "/accept", Map.of())).get("conversationId");
        when(relationships.get(stranger, user)).thenReturn(new ChatRelationshipClient.Relationship(true, false));
        try (Client s = connect(stranger); Client u = connect(user)) {
            s.send(conversationId, "còn đó không?", "c-6");
            assertThat(s.errors.poll(5, TimeUnit.SECONDS)).containsEntry("code", "BLOCKED");
            assertThat(u.messages.poll(500, TimeUnit.MILLISECONDS)).isNull();
        }
    }

    // ---- helpers ----

    private ResponseEntity<Map<String, Object>> post(String userId, String path, Object body) {
        return rest.exchange(path, HttpMethod.POST, new HttpEntity<>(body, headers(userId)),
                new ParameterizedTypeReference<>() {});
    }

    private ResponseEntity<Map<String, Object>> get(String userId, String path) {
        return rest.exchange(path, HttpMethod.GET, new HttpEntity<>(headers(userId)), new ParameterizedTypeReference<>() {});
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

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> list(ResponseEntity<Map<String, Object>> response) {
        return (List<Map<String, Object>>) response.getBody().get("data");
    }

    private static <T> List<T> concurrently(int count, Callable<T> call) throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(count);
        try {
            CountDownLatch start = new CountDownLatch(1);
            List<Future<T>> futures = new ArrayList<>();
            for (int i = 0; i < count; i++) {
                futures.add(pool.submit(() -> {
                    start.await();
                    return call.call();
                }));
            }
            start.countDown();
            List<T> results = new ArrayList<>();
            for (Future<T> future : futures) {
                results.add(future.get(30, TimeUnit.SECONDS));
            }
            return results;
        } finally {
            pool.shutdownNow();
        }
    }

    private Client connect(String userId) throws Exception {
        WebSocketStompClient stomp = new WebSocketStompClient(new StandardWebSocketClient());
        stomp.setMessageConverter(new MappingJackson2MessageConverter());
        WebSocketHttpHeaders handshake = new WebSocketHttpHeaders();
        handshake.add("X-User-Id", userId);
        StompSession session = stomp.connectAsync("ws://localhost:" + port + "/ws/websocket", handshake,
                new StompSessionHandlerAdapter() {}).get(10, TimeUnit.SECONDS);
        Client client = new Client(stomp, session);
        client.subscribe("/user/queue/messages", client.messages);
        client.subscribe("/user/queue/errors", client.errors);
        client.subscribe("/user/queue/chat-requests", client.requests);
        Thread.sleep(200); // let the broker register the subscriptions
        return client;
    }

    private static final class Client implements AutoCloseable {
        private final WebSocketStompClient stomp;
        private final StompSession session;
        private final BlockingQueue<Map<String, Object>> messages = new LinkedBlockingQueue<>();
        private final BlockingQueue<Map<String, Object>> errors = new LinkedBlockingQueue<>();
        private final BlockingQueue<Map<String, Object>> requests = new LinkedBlockingQueue<>();

        private Client(WebSocketStompClient stomp, StompSession session) {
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
            Map<String, Object> body = new java.util.HashMap<>();
            body.put("conversationId", conversationId);
            body.put("content", content);
            body.put("clientMessageId", clientMessageId);
            session.send("/app/chat.send", body);
        }

        @Override
        public void close() {
            session.disconnect();
            stomp.stop();
        }
    }
}
