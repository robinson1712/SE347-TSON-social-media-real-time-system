package com.socialapp.post.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.post.client.PostAccountClient;
import com.socialapp.post.client.PostMediaClient;
import com.socialapp.post.client.PostRelationshipClient;
import com.socialapp.post.controller.PostPayloadExceptionHandler;
import com.socialapp.post.controller.ReviewEditController;
import com.socialapp.post.repository.PlaceLinkedPostRepository;
import com.socialapp.post.repository.PlaceReadRepository;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.aop.framework.ProxyFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionInterceptor;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** PB-22: 30×24h REVIEW cooldown and PATCH /api/reviews/{id} with two shared edits. */
@EnabledIfEnvironmentVariable(named = "POST_TEST_POSTGRES_URL", matches = "jdbc:postgresql:.*")
class ReviewEditPostgresTest {
    private final ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
    private final PostAccountClient accounts = mock(PostAccountClient.class);
    private final PostRelationshipClient relationships = mock(PostRelationshipClient.class);
    private final Instant now = Instant.parse("2026-11-01T10:00:00Z");
    private String url;
    private String user;
    private String password;
    private JdbcTemplate jdbc;
    private JdbcTemplate admin;
    private String schema;
    private PlaceLinkedPostRepository repository;
    private TransactionInterceptor transactions;
    private ReviewEditService reviews;
    private MockMvc mvc;

    @BeforeEach
    void setup() {
        url = System.getenv("POST_TEST_POSTGRES_URL");
        user = System.getenv().getOrDefault("POST_TEST_POSTGRES_USER", "postgres");
        password = System.getenv().getOrDefault("POST_TEST_POSTGRES_PASSWORD", "");
        admin = new JdbcTemplate(new DriverManagerDataSource(url, user, password));
        schema = "review_edit_" + UUID.randomUUID().toString().replace("-", "");
        admin.execute("create schema " + schema);
        Flyway.configure().dataSource(url, user, password).defaultSchema(schema).load().migrate();
        var dataSource = new DriverManagerDataSource(url + (url.contains("?") ? "&" : "?") + "currentSchema=" + schema, user, password);
        jdbc = new JdbcTemplate(dataSource);
        repository = new PlaceLinkedPostRepository(jdbc, schema);
        transactions = new TransactionInterceptor(new DataSourceTransactionManager(dataSource), new AnnotationTransactionAttributeSource());
        reviews = proxy(new ReviewEditService(repository, new TypedEditSupport(repository, accounts, mock(PostMediaClient.class), mapper),
                new com.socialapp.post.repository.PlaceSummaryRepository(jdbc, schema),
                Clock.fixed(now.plusSeconds(3600), ZoneOffset.UTC)));
        mvc = MockMvcBuilders.standaloneSetup(new ReviewEditController(reviews))
                .setControllerAdvice(new PostPayloadExceptionHandler(), new com.socialapp.common.exception.GlobalExceptionHandler()).build();
        jdbc.update("insert into places(id,name,primary_category_id) values ('place','Cafe','cafe'),('other-place','Cafe 2','cafe')");
        when(accounts.get(anyString())).thenAnswer(call -> ApiResponse.success(new PostAccountClient.Account(call.getArgument(0), "ACTIVE")));
        when(relationships.get(anyString(), anyString())).thenReturn(new PostRelationshipClient.Relationship(false, true));
        CurrentUserContext.setForTests("actor", List.of("USER"));
    }

    @SuppressWarnings("unchecked")
    private <T> T proxy(T target) {
        var factory = new ProxyFactory(target);
        factory.setProxyTargetClass(true);
        factory.addAdvice(transactions);
        return (T) factory.getProxy();
    }

    private PlaceLinkedPostService creatorAt(Instant at) {
        return proxy(new PlaceLinkedPostService(repository, mock(PostMediaClient.class), accounts, relationships, mapper,
                Clock.fixed(at, ZoneOffset.UTC)));
    }

    @AfterEach
    void cleanup() {
        CurrentUserContext.clearForTests();
        if (schema != null) admin.execute("drop schema " + schema + " cascade");
    }

    @Test
    void ac1DeletingReviewDoesNotResetThirtyDayCooldown() throws Exception {
        String id = creatorAt(now).create(review("place", 4), "first").path("postId").asText();
        jdbc.update("update posts set publish_status='DELETED' where id=?", id); // deleted on 2026-11-05
        jdbc.update("delete from posts where id=?", id);

        assertThatThrownBy(() -> creatorAt(Instant.parse("2026-12-01T09:59:00Z")).create(review("place", 5), "too-soon"))
                .isInstanceOfSatisfying(PostPayloadFailure.class, f -> {
                    assertThat(f.status()).isEqualTo(409);
                    assertThat(f.code()).isEqualTo("REVIEW_COOLDOWN");
                    assertThat(f.details()).containsEntry("retryAt", "2026-12-01T10:00:00Z");
                });
        assertThat(creatorAt(Instant.parse("2026-12-01T10:00:00Z")).create(review("place", 5), "on-time")
                .path("publishStatus").asText()).isEqualTo("PUBLISHED");
    }

    @Test
    void ac2NewReviewStartsWithTwoEdits() throws Exception {
        JsonNode created = creatorAt(now).create(review("place", 4), "new");
        assertThat(created.path("editCount").asInt()).isZero();
        assertThat(created.path("remainingEdits").asInt()).isEqualTo(2);
        assertThat(jdbc.queryForObject("select edit_count from review_data where post_id=?", Integer.class,
                created.path("postId").asText())).isZero();
    }

    @Test
    void ac3Ac4Ac5SharedCounterRecalculatesAndRejectsThirdEdit() throws Exception {
        String id = creatorAt(now).create(review("place", 4), "r").path("postId").asText();
        var ratings = new PlaceReadRepository(jdbc, schema);

        // AC3: content only → edit 1, P and R unchanged.
        send(id, "k1", "{\"expectedVersion\":1,\"content\":\"Đồ uống ngon hơn\"}").andExpect(status().isOk())
                .andExpect(jsonPath("$.data.reviewId").value(id))
                .andExpect(jsonPath("$.data.editCount").value(1))
                .andExpect(jsonPath("$.data.remainingEdits").value(1))
                .andExpect(jsonPath("$.data.ratingRecalculation").value("NOT_NEEDED"));
        assertThat(ratings.rating("place").rating()).isEqualTo(4.0);
        // Stored summary row as left by an earlier vote (PB-21 writes it on votes/removals).
        new com.socialapp.post.repository.PlaceSummaryRepository(jdbc, schema).recalculateRatingSummary("place");
        long versionBefore = ratings.rating("place").summaryVersion();

        // AC4: score + attributes in one save → +1 only, P/R and attribute stats recalculated.
        send(id, "k2", "{\"expectedVersion\":2,\"authorScore\":2,\"attributes\":[{\"attributeId\":\"drink-quality\",\"score\":5},"
                + "{\"attributeId\":\"quiet-space\",\"score\":1}]}").andExpect(status().isOk())
                .andExpect(jsonPath("$.data.editCount").value(2))
                .andExpect(jsonPath("$.data.remainingEdits").value(0))
                .andExpect(jsonPath("$.data.version").value(3))
                .andExpect(jsonPath("$.data.ratingRecalculation").value("APPLIED"));
        assertThat(ratings.rating("place").rating()).isEqualTo(2.0);
        // PB-21 stored summary moves with the edit, not only the live computation.
        assertThat(jdbc.queryForObject("select rating from place_rating_summary where place_id='place'", java.math.BigDecimal.class))
                .isEqualByComparingTo("2");
        assertThat(jdbc.queryForList("select attribute_id||':'||score from review_attribute_answers where review_post_id=? order by 1",
                String.class, id)).containsExactly("drink-quality:5", "quiet-space:1");
        assertThat(ratings.rating("place").summaryVersion()).isGreaterThan(versionBefore);
        assertThat(jdbc.queryForList("select revision_no||'='||changed_fields from review_revision_history where post_id=? order by revision_no",
                String.class, id)).containsExactly("1=content", "2=authorScore,attributes");

        // AC5: third change refused, nothing changes.
        send(id, "k3", "{\"expectedVersion\":3,\"authorScore\":5}").andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("REVIEW_EDIT_LIMIT_REACHED"))
                .andExpect(jsonPath("$.details.editCount").value(2));
        assertThat(jdbc.queryForObject("select author_score from review_data where post_id=?", Integer.class, id)).isEqualTo(2);
        assertThat(jdbc.queryForObject("select version from posts where id=?", Long.class, id)).isEqualTo(3L);

        // No-op never spends an edit, even at the ceiling.
        send(id, "noop", "{\"expectedVersion\":3,\"authorScore\":2}").andExpect(status().isOk())
                .andExpect(jsonPath("$.data.editCount").value(2));
    }

    @Test
    void ac6ConcurrentDifferentKeysOneWinsAndRetryReplays() throws Exception {
        String id = creatorAt(now).create(review("place", 4), "r").path("postId").asText();
        jdbc.update("update review_data set edit_count=1 where post_id=?", id);
        jdbc.update("update posts set version=3 where id=?", id);
        var executor = Executors.newFixedThreadPool(2);
        var ready = new CountDownLatch(2);
        try {
            List<Callable<Object>> calls = new ArrayList<>();
            for (String key : List.of("K1", "K2")) {
                int score = key.equals("K1") ? 1 : 5;
                calls.add(() -> {
                    CurrentUserContext.setForTests("actor", List.of("USER"));
                    try {
                        ready.countDown();
                        ready.await(10, TimeUnit.SECONDS);
                        return reviews.patch(id, mapper.readTree("{\"expectedVersion\":3,\"authorScore\":" + score + "}"), key);
                    } catch (PostPayloadFailure failure) {
                        return failure;
                    } finally { CurrentUserContext.clearForTests(); }
                });
            }
            var results = new ArrayList<Object>();
            for (var future : executor.invokeAll(calls, 30, TimeUnit.SECONDS)) results.add(future.get());
            var winners = results.stream().filter(JsonNode.class::isInstance).map(JsonNode.class::cast).toList();
            assertThat(winners).hasSize(1);
            assertThat(winners.get(0).path("editCount").asInt()).isEqualTo(2);
            assertThat(results.stream().filter(PostPayloadFailure.class::isInstance).map(r -> ((PostPayloadFailure) r).code()))
                    .singleElement().isIn("CONCURRENT_MODIFICATION", "REVIEW_EDIT_LIMIT_REACHED");

            int winningScore = winners.get(0).equals(results.get(0)) ? 1 : 5;
            String winningKey = winningScore == 1 ? "K1" : "K2";
            JsonNode replay = reviews.patch(id, mapper.readTree("{\"expectedVersion\":3,\"authorScore\":" + winningScore + "}"), winningKey);
            assertThat(replay).isEqualTo(winners.get(0));
            assertThat(jdbc.queryForObject("select edit_count from review_data where post_id=?", Integer.class, id)).isEqualTo(2);
            assertThat(jdbc.queryForObject("select count(*) from review_revision_history where post_id=?", Long.class, id)).isEqualTo(1);
        } finally { executor.shutdownNow(); }
    }

    @Test
    void ac7PlaceAndTypeAreImmutableAndCooldownKept() throws Exception {
        String id = creatorAt(now).create(review("place", 4), "r").path("postId").asText();
        for (String forged : List.of("\"placeId\":\"other-place\"", "\"postType\":\"SHARE\"")) {
            send(id, "forged" + forged.length(), "{\"expectedVersion\":1,\"content\":\"x\"," + forged + "}")
                    .andExpect(status().isUnprocessableEntity());
        }
        var row = jdbc.queryForMap("select p.place_id, p.post_type, r.edit_count from posts p join review_data r on r.post_id=p.id where p.id=?", id);
        assertThat(row).containsEntry("place_id", "place").containsEntry("post_type", "REVIEW").containsEntry("edit_count", 0);
        assertThat(jdbc.queryForObject("select place_id from review_creation_ledger where review_post_id=?", String.class, id)).isEqualTo("place");
        assertThat(jdbc.queryForObject("select created_at from review_creation_ledger where review_post_id=?", java.sql.Timestamp.class, id)
                .toInstant()).isEqualTo(now);
    }

    @Test
    void ac8OnlyTheAuthorMayEdit() throws Exception {
        String id = creatorAt(now).create(review("place", 4), "r").path("postId").asText();
        CurrentUserContext.setForTests("user-b", List.of("USER"));
        send(id, "b", "{\"expectedVersion\":1,\"authorScore\":1}").andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));
        assertThat(jdbc.queryForObject("select edit_count from review_data where post_id=?", Integer.class, id)).isZero();
    }

    @Test
    void closedPlaceInvalidAttributesAndStaleVersionAreRejected() throws Exception {
        String id = creatorAt(now).create(review("place", 4), "r").path("postId").asText();
        send(id, "stale", "{\"expectedVersion\":9,\"content\":\"x\"}").andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CONCURRENT_MODIFICATION"));
        send(id, "attr", "{\"expectedVersion\":1,\"attributes\":[{\"attributeId\":\"style-variety\",\"score\":3}]}")
                .andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.code").value("INVALID_ATTRIBUTE"));
        send(id, "score", "{\"expectedVersion\":1,\"authorScore\":6}")
                .andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.code").value("INVALID_REVIEW_SCORE"));
        jdbc.update("update places set business_status='PERMANENTLY_CLOSED'");
        send(id, "closed", "{\"expectedVersion\":1,\"content\":\"x\"}").andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("PLACE_CLOSED"));
        assertThat(jdbc.queryForObject("select edit_count from review_data where post_id=?", Integer.class, id)).isZero();
    }

    private JsonNode review(String place, int score) throws Exception {
        return mapper.readTree("{\"postType\":\"REVIEW\",\"visibility\":\"PUBLIC\",\"placeId\":\"" + place
                + "\",\"content\":\"Nice cafe\",\"review\":{\"authorScore\":" + score + "}}");
    }

    private ResultActions send(String id, String key, String body) throws Exception {
        return mvc.perform(patch("/api/reviews/" + id).header("Idempotency-Key", key).contentType("application/json").content(body));
    }
}
