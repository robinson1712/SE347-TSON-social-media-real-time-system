package com.socialapp.notification;

import com.socialapp.common.dto.ContentAccessResponse;
import com.socialapp.common.event.CommentCreatedEvent;
import com.socialapp.common.event.PostTaggedEvent;
import com.socialapp.notification.client.NotificationCommentAccessClient;
import com.socialapp.notification.client.NotificationPostAccessClient;
import com.socialapp.notification.document.Notification;
import com.socialapp.notification.event.NotificationEventListener;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.when;

/**
 * PB-65 smoke: the real notification-service context (Feign clients, listeners, REST) against a real
 * MongoDB, so the unique sourceEventId index is the one that stops duplicates. post-service and
 * comment-service lookups are stubbed; Kafka listeners are invoked directly.
 * Run with RUN_NATIVE_MONGO_TESTS=true and NOTIFICATION_TEST_MONGO_URI=mongodb://host:port.
 */
@EnabledIfEnvironmentVariable(named = "RUN_NATIVE_MONGO_TESTS", matches = "true")
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "spring.cloud.config.enabled=false",
        "app.security.require-gateway-auth=false",
        "spring.config.import=",
        "eureka.client.enabled=false",
        "spring.cloud.discovery.enabled=false",
        "management.tracing.enabled=false",
        "spring.kafka.listener.auto-startup=false",
        "app.security.allowed-origins=http://localhost:3000"
})
class NotificationMongoSmokeTest {

    private static final String DATABASE = "notification_smoke_" + UUID.randomUUID().toString().replace("-", "");
    private static MongoTemplate cleanup;

    @DynamicPropertySource
    static void mongo(DynamicPropertyRegistry registry) {
        String base = System.getenv().getOrDefault("NOTIFICATION_TEST_MONGO_URI", "mongodb://127.0.0.1:27017");
        registry.add("spring.data.mongodb.uri", () -> base.replaceAll("/+$", "") + "/" + DATABASE);
    }

    @Autowired
    private NotificationEventListener listener;
    @Autowired
    private TestRestTemplate rest;
    @Autowired
    private MongoTemplate mongo;

    @MockBean
    private NotificationPostAccessClient posts;
    @MockBean
    private NotificationCommentAccessClient comments;

    private final String run = UUID.randomUUID().toString().substring(0, 8);
    private final String alice = "alice-" + run, bob = "bob-" + run, eve = "eve-" + run;

    @BeforeEach
    void access() {
        cleanup = mongo;
        when(posts.check(anyString(), anyString())).thenReturn(new ContentAccessResponse(true, true, bob));
    }

    @AfterAll
    static void dropDatabase() {
        if (cleanup != null) {
            cleanup.getDb().drop();
        }
    }

    @Test
    void ac2_ac5_concurrentRedeliveryOfOneEventStoresOneNotification() throws Exception {
        CommentCreatedEvent event = new CommentCreatedEvent("c-" + run, "POST", "post-" + run, alice, bob, null, Instant.now());
        ExecutorService pool = Executors.newFixedThreadPool(8);
        try {
            CountDownLatch start = new CountDownLatch(1);
            List<Future<?>> deliveries = new ArrayList<>();
            for (int i = 0; i < 8; i++) {
                deliveries.add(pool.submit(() -> {
                    start.await();
                    listener.onCommentCreated(event);
                    return null;
                }));
            }
            start.countDown();
            for (Future<?> delivery : deliveries) {
                delivery.get(30, TimeUnit.SECONDS);
            }
        } finally {
            pool.shutdownNow();
        }
        assertThat(mongo.count(Query.query(Criteria.where("recipientId").is(bob)), Notification.class)).isEqualTo(1);
        assertThat(unreadCount(bob)).isEqualTo(1);
    }

    @Test
    void ac1_ac4_onlyTheOwnerReadsAndMarksAndRepeatsChangeNothing() {
        listener.onCommentCreated(new CommentCreatedEvent("c2-" + run, "POST", "post-" + run, alice, bob, null, Instant.now()));
        listener.onCommentCreated(new CommentCreatedEvent("c3-" + run, "POST", "post-" + run, alice, bob, null, Instant.now()));
        List<Map<String, Object>> mine = page(bob);
        assertThat(mine).hasSize(2);
        assertThat(mine.get(0)).doesNotContainKey("sourceEventId");
        String id = (String) mine.get(0).get("id");

        // Another account: its own list is empty and the id behaves like a missing one.
        assertThat(page(eve)).isEmpty();
        assertThat(exchange(eve, "/api/notifications/" + id + "/read", HttpMethod.PUT).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(exchange(eve, "/api/notifications/" + id, HttpMethod.DELETE).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(exchange(null, "/api/notifications/me", HttpMethod.GET).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);

        assertThat(exchange(bob, "/api/notifications/" + id + "/read", HttpMethod.PUT).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(exchange(bob, "/api/notifications/" + id + "/read", HttpMethod.PUT).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(unreadCount(bob)).isEqualTo(1);
        // A second "tab" reloading sees the stored state.
        assertThat(page(bob)).filteredOn(item -> id.equals(item.get("id"))).singleElement()
                .satisfies(item -> assertThat(item.get("read")).isEqualTo(true));
        exchange(bob, "/api/notifications/read-all", HttpMethod.PUT);
        exchange(bob, "/api/notifications/read-all", HttpMethod.PUT);
        assertThat(unreadCount(bob)).isZero();
    }

    @Test
    void ac6_ac7_pendingPostsNotifyNobodyAndAnonymousReadersGetNoActor() {
        when(posts.check("pending-" + run, bob)).thenReturn(new ContentAccessResponse(true, false, null));
        when(posts.check("review-" + run, eve)).thenReturn(new ContentAccessResponse(true, false, null, false, true));

        listener.onPostTagged(new PostTaggedEvent("pending-" + run, alice, bob, Instant.now()));
        listener.onPostTagged(new PostTaggedEvent("review-" + run, alice, eve, Instant.now()));

        assertThat(mongo.count(Query.query(Criteria.where("recipientId").is(bob)), Notification.class)).isZero();
        List<Map<String, Object>> outsider = page(eve);
        assertThat(outsider).singleElement().satisfies(item -> {
            assertThat(item.get("actorId")).isNull();
            assertThat(item.toString()).doesNotContain(alice);
        });
    }

    // ---- helpers ----

    private long unreadCount(String userId) {
        Map<String, Object> body = exchange(userId, "/api/notifications/unread-count", HttpMethod.GET).getBody();
        @SuppressWarnings("unchecked")
        Map<String, Object> data = (Map<String, Object>) body.get("data");
        return ((Number) data.get("count")).longValue();
    }

    @SuppressWarnings("unchecked")
    private List<Map<String, Object>> page(String userId) {
        Map<String, Object> body = exchange(userId, "/api/notifications/me?size=50", HttpMethod.GET).getBody();
        return (List<Map<String, Object>>) ((Map<String, Object>) body.get("data")).get("content");
    }

    private ResponseEntity<Map<String, Object>> exchange(String userId, String path, HttpMethod method) {
        HttpHeaders headers = new HttpHeaders();
        if (userId != null) {
            headers.set("X-User-Id", userId);
            headers.set("X-User-Roles", "USER");
        }
        return rest.exchange(path, method, new HttpEntity<>(headers), new ParameterizedTypeReference<>() {});
    }
}
