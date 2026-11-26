package com.socialapp.post.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.post.client.PostAccountClient;
import com.socialapp.post.client.PostMediaClient;
import com.socialapp.post.client.PostRelationshipClient;
import com.socialapp.post.controller.PostController;
import com.socialapp.post.controller.PostPayloadExceptionHandler;
import com.socialapp.post.repository.PlaceLinkedPostRepository;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.aop.framework.ProxyFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionInterceptor;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@EnabledIfEnvironmentVariable(named = "POST_TEST_POSTGRES_URL", matches = "jdbc:postgresql:.*")
class PlaceLinkedPostPostgresTest {
    private final ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
    private final PostAccountClient accounts = mock(PostAccountClient.class);
    private final PostMediaClient media = mock(PostMediaClient.class);
    private final PostRelationshipClient relationships = mock(PostRelationshipClient.class);
    private final Instant now = Instant.parse("2026-11-21T00:00:00Z");
    private JdbcTemplate jdbc;
    private JdbcTemplate admin;
    private String schema;
    private PlaceLinkedPostService service;
    private MockMvc mvc;
    private DataSourceTransactionManager transactions;

    @BeforeEach
    void setup() {
        String url = System.getenv("POST_TEST_POSTGRES_URL");
        String user = System.getenv().getOrDefault("POST_TEST_POSTGRES_USER", "postgres");
        String password = System.getenv().getOrDefault("POST_TEST_POSTGRES_PASSWORD", "");
        admin = new JdbcTemplate(new DriverManagerDataSource(url, user, password));
        schema = "typed_post_" + UUID.randomUUID().toString().replace("-", "");
        admin.execute("create schema " + schema);
        Flyway.configure().dataSource(url, user, password).defaultSchema(schema).load().migrate();
        var dataSource = new DriverManagerDataSource(url + (url.contains("?") ? "&" : "?") + "currentSchema=" + schema, user, password);
        jdbc = new JdbcTemplate(dataSource);
        var target = new PlaceLinkedPostService(new PlaceLinkedPostRepository(jdbc, schema), media, accounts,
                relationships, mapper, Clock.fixed(now, ZoneOffset.UTC));
        var proxy = new ProxyFactory(target);
        transactions = new DataSourceTransactionManager(dataSource);
        proxy.addAdvice(new TransactionInterceptor(transactions, new AnnotationTransactionAttributeSource()));
        service = (PlaceLinkedPostService) proxy.getProxy();
        mvc = MockMvcBuilders.standaloneSetup(new PostController(mock(PostService.class), mapper, service))
                .setControllerAdvice(new PostPayloadExceptionHandler(), new com.socialapp.common.exception.GlobalExceptionHandler()).build();
        jdbc.update("insert into places(id,name,primary_category_id) values ('place','Cafe','cafe')");
        jdbc.update("insert into place_proposals(id,proposer_id,name,primary_category_id) values ('proposal','actor','Cafe','cafe')");
        when(accounts.get(anyString())).thenAnswer(call -> ApiResponse.success(new PostAccountClient.Account(call.getArgument(0), "ACTIVE")));
        when(relationships.get(anyString(), anyString())).thenReturn(new PostRelationshipClient.Relationship(false, true));
        CurrentUserContext.setForTests("actor", List.of("USER"));
    }

    @AfterEach
    void cleanup() {
        CurrentUserContext.clearForTests();
        if (schema != null) admin.execute("drop schema " + schema + " cascade");
    }

    private JsonNode body(String type, boolean pending) throws Exception {
        return mapper.readTree("{\"postType\":\"" + type + "\",\"visibility\":\"FRIENDS\",\""
                + (pending ? "placeProposalId\":\"proposal" : "placeId\":\"place")
                + "\",\"content\":\"Nice cafe\"" + (type.equals("REVIEW") ? ",\"review\":{\"authorScore\":5}" : "") + "}");
    }

    @Test
    void httpCreationUsesAuthenticatedActorAndRejectsForgedAuthor() throws Exception {
        var request = (com.fasterxml.jackson.databind.node.ObjectNode) body("SHARE", false);
        mvc.perform(post("/api/posts").header("Idempotency-Key", "http-create")
                        .contentType("application/json").content(request.toString()))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.data.postType").value("SHARE"));
        assertThat(jdbc.queryForObject("select author_id from posts", String.class)).isEqualTo("actor");
        request.put("authorId", "someone-else");
        mvc.perform(post("/api/posts").header("Idempotency-Key", "http-forged")
                        .contentType("application/json").content(request.toString()))
                .andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.code").value("INVALID_POST_PAYLOAD"));
        assertThat(count("posts")).isEqualTo(1);
    }

    @Test
    void publishedReviewIsAtomicAndReplayDoesNotAddLedgerOrEvent() throws Exception {
        JsonNode body = body("REVIEW", false);
        var first = service.create(body, "request");
        assertThat(first.path("publishStatus").asText()).isEqualTo("PUBLISHED");
        assertThat(service.create(body, "request")).isEqualTo(first);
        assertThat(count("posts")).isEqualTo(1);
        assertThat(count("review_data")).isEqualTo(1);
        assertThat(count("review_creation_ledger")).isEqualTo(1);
        assertThat(count("post_outbox")).isEqualTo(1);
        assertThat(service.read(first.path("postId").asText(), "actor").orElseThrow().path("review").path("authorScore").asInt()).isEqualTo(5);
        ((com.fasterxml.jackson.databind.node.ObjectNode) body).put("content", "Changed");
        assertCode(() -> service.create(body, "request"), "IDEMPOTENCY_KEY_REUSED");
    }

    @Test
    void proposalPostIsOwnerStateOnlyAndDoesNotPublishAnyEvent() throws Exception {
        String id = service.create(body("REVIEW", true), "pending").path("postId").asText();
        mvc.perform(get("/api/posts/" + id)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.accessMode").value("OWNER_STATE"))
                .andExpect(jsonPath("$.data.author").doesNotExist())
                .andExpect(jsonPath("$.data.mediaUrls").doesNotExist());
        CurrentUserContext.setForTests("other", List.of("ADMIN"));
        mvc.perform(get("/api/posts/" + id)).andExpect(status().isNotFound());
        assertThat(count("post_outbox")).isZero();
        assertThat(count("review_creation_ledger")).isZero();
        assertThat(count("places")).isEqualTo(1);
    }

    @ParameterizedTest
    @CsvSource({"ACTIVE,SHARE,true", "ACTIVE,REVIEW,true", "TEMPORARILY_CLOSED,SHARE,true",
            "TEMPORARILY_CLOSED,REVIEW,false", "PERMANENTLY_CLOSED,SHARE,false", "PERMANENTLY_CLOSED,REVIEW,false",
            "RELOCATED,SHARE,false", "RELOCATED,REVIEW,false"})
    void placeStatusDecisionTable(String status, String type, boolean allowed) throws Exception {
        jdbc.update("update places set business_status=?", status);
        var request = body(type, false);
        if (allowed) assertThat(service.create(request, "status").path("publishStatus").asText()).isEqualTo("PUBLISHED");
        else {
            assertCode(() -> service.create(request, "status"), "PLACE_CLOSED");
            assertThat(count("posts")).isZero();
        }
    }

    @Test
    void foreignOrDecidedProposalAndArchivedPlaceAreRejected() throws Exception {
        JsonNode pending = body("SHARE", true);
        jdbc.update("update place_proposals set proposer_id='other'");
        assertCode(() -> service.create(pending, "foreign"), "PERMISSION_DENIED");
        jdbc.update("update place_proposals set proposer_id='actor',status='REJECTED'");
        assertCode(() -> service.create(pending, "decided"), "PROPOSAL_ALREADY_DECIDED");
        jdbc.update("update places set record_status='ARCHIVED'");
        JsonNode atPlace = body("SHARE", false);
        assertCode(() -> service.create(atPlace, "archived"), "PLACE_NOT_FOUND");
        assertThat(count("posts")).isZero();
    }

    @Test
    void inactiveActorAndForeignMediaAreRejectedBeforeAnyWrite() throws Exception {
        var request = (com.fasterxml.jackson.databind.node.ObjectNode) body("SHARE", false);
        when(accounts.get("actor")).thenReturn(ApiResponse.success(new PostAccountClient.Account("actor", "BANNED")));
        assertCode(() -> service.create(request, "inactive"), "PERMISSION_DENIED");
        when(accounts.get("actor")).thenReturn(ApiResponse.success(new PostAccountClient.Account("actor", "ACTIVE")));
        request.putArray("mediaIds").add("image");
        when(media.get("image")).thenReturn(ApiResponse.success(new PostMediaClient.Media("image", "other", "https://media/image", "image/jpeg")));
        assertCode(() -> service.create(request, "foreign-media"), "PERMISSION_DENIED");
        assertThat(count("posts")).isZero();
        assertThat(count("post_idempotency")).isZero();
    }

    @Test
    void friendsAndBlockAreCheckedOnDirectReads() throws Exception {
        String id = service.create(body("REVIEW", false), "read").path("postId").asText();
        assertThat(service.read(id, "friend").orElseThrow().path("author").path("id").asText()).isEqualTo("actor");
        when(relationships.get("actor", "stranger")).thenReturn(new PostRelationshipClient.Relationship(false, false));
        assertCode(() -> service.read(id, "stranger"), "RESOURCE_NOT_FOUND");
        when(relationships.get("actor", "blocked")).thenReturn(new PostRelationshipClient.Relationship(true, true));
        assertCode(() -> service.read(id, "blocked"), "RESOURCE_NOT_FOUND");
        assertCode(() -> service.read(id, null), "RESOURCE_NOT_FOUND");
    }

    @Test
    void pb28SharePublicAndFriendsEnforceAcceptedFriendshipAndBlockMatrix() throws Exception {
        String shareFriendsId = service.create(body("SHARE", false), "pb28-share-friends").path("postId").asText();
        var publicBody = (com.fasterxml.jackson.databind.node.ObjectNode) body("SHARE", false);
        publicBody.put("visibility", "PUBLIC");
        String sharePublicId = service.create(publicBody, "pb28-share-public").path("postId").asText();

        when(relationships.get("actor", "accepted-friend")).thenReturn(new PostRelationshipClient.Relationship(false, true));
        when(relationships.get("actor", "follower-or-pending")).thenReturn(new PostRelationshipClient.Relationship(false, false));
        when(relationships.get("actor", "blocked")).thenReturn(new PostRelationshipClient.Relationship(true, false));

        // Accepted friend reads both PUBLIC and SHARE FRIENDS.
        assertThat(service.read(sharePublicId, "accepted-friend").orElseThrow().path("visibility").asText()).isEqualTo("PUBLIC");
        assertThat(service.read(shareFriendsId, "accepted-friend").orElseThrow().path("visibility").asText()).isEqualTo("FRIENDS");

        // Follower / pending / unfollowed non-friend reads PUBLIC, never SHARE FRIENDS.
        assertThat(service.read(sharePublicId, "follower-or-pending").orElseThrow().path("visibility").asText()).isEqualTo("PUBLIC");
        assertCode(() -> service.read(shareFriendsId, "follower-or-pending"), "RESOURCE_NOT_FOUND");

        // Blocked viewer cannot read either PUBLIC or SHARE FRIENDS.
        assertCode(() -> service.read(sharePublicId, "blocked"), "RESOURCE_NOT_FOUND");
        assertCode(() -> service.read(shareFriendsId, "blocked"), "RESOURCE_NOT_FOUND");
    }

    @Test
    void cooldownSurvivesDeletionAndAllowsExactlyThirtyDays() throws Exception {
        var review = body("REVIEW", false);
        String id = service.create(review, "initial").path("postId").asText();
        jdbc.update("delete from posts where id=?", id);
        assertCode(() -> service.create(review, "too-soon"), "REVIEW_COOLDOWN");
        jdbc.update("update review_creation_ledger set created_at=?", java.sql.Timestamp.from(now.minusSeconds(30L*86400 - 1)));
        assertCode(() -> service.create(review, "one-second-before"), "REVIEW_COOLDOWN");
        jdbc.update("update review_creation_ledger set created_at=?", java.sql.Timestamp.from(now.minusSeconds(30L*86400)));
        assertThat(service.create(review, "exact-boundary").path("publishStatus").asText()).isEqualTo("PUBLISHED");
        assertThat(count("review_creation_ledger")).isEqualTo(2);
    }

    @Test
    void concurrentSameKeyCommitsOnePostAndOneEvent() throws Exception {
        var request = body("SHARE", false);
        var executor = Executors.newFixedThreadPool(2);
        var ready = new CountDownLatch(2);
        try {
            java.util.concurrent.Callable<JsonNode> create = () -> {
                CurrentUserContext.setForTests("actor", List.of("USER"));
                try {
                    ready.countDown();
                    if (!ready.await(10, TimeUnit.SECONDS)) throw new IllegalStateException("Concurrent test did not start");
                    return service.create(request, "same-key");
                } finally { CurrentUserContext.clearForTests(); }
            };
            var first = executor.submit(create);
            var second = executor.submit(create);
            assertThat(first.get(20, TimeUnit.SECONDS)).isEqualTo(second.get(20, TimeUnit.SECONDS));
            assertThat(count("posts")).isEqualTo(1);
            assertThat(count("post_outbox")).isEqualTo(1);
        } finally { executor.shutdownNow(); }
    }

    @Test
    void concurrentReviewsWithDifferentKeysStillRespectCooldown() throws Exception {
        var request = body("REVIEW", false);
        var ready = new CountDownLatch(2);
        var executor = Executors.newFixedThreadPool(2);
        try {
            java.util.function.Function<String, java.util.concurrent.Callable<Integer>> attempt = key -> () -> {
                CurrentUserContext.setForTests("actor", List.of("USER"));
                try {
                    ready.countDown();
                    if (!ready.await(10, TimeUnit.SECONDS)) throw new IllegalStateException("Concurrent test did not start");
                    service.create(request, key);
                    return 1;
                } catch (PostPayloadFailure failure) {
                    assertThat(failure.code()).isEqualTo("REVIEW_COOLDOWN");
                    return 0;
                } finally { CurrentUserContext.clearForTests(); }
            };
            var first = executor.submit(attempt.apply("first"));
            var second = executor.submit(attempt.apply("second"));
            assertThat(first.get(20, TimeUnit.SECONDS) + second.get(20, TimeUnit.SECONDS)).isEqualTo(1);
            assertThat(count("posts")).isEqualTo(1);
            assertThat(count("review_creation_ledger")).isEqualTo(1);
        } finally { executor.shutdownNow(); }
    }

    @Test
    void ownMediaAndMatchingAttributesArePersistedButUnknownAttributesAreRejected() throws Exception {
        jdbc.update("insert into attribute_definitions(id,name) values ('quality','Quality')");
        jdbc.update("insert into category_attributes(category_id,attribute_id) values ('cafe','quality')");
        String longMediaUrl = "https://media/" + "a".repeat(500);
        when(media.get("image")).thenReturn(ApiResponse.success(new PostMediaClient.Media("image", "actor", longMediaUrl, "image/jpeg")));
        var request = (com.fasterxml.jackson.databind.node.ObjectNode) body("REVIEW", false);
        request.putArray("mediaIds").add("image");
        ((com.fasterxml.jackson.databind.node.ObjectNode) request.path("review")).putArray("attributes")
                .addObject().put("attributeId", "quality").put("score", 4);
        String id = service.create(request, "media").path("postId").asText();
        JsonNode read = service.read(id, "actor").orElseThrow();
        assertThat(read.path("mediaUrls").get(0).asText()).isEqualTo(longMediaUrl);
        assertThat(read.path("review").path("attributes").get(0).path("score").asInt()).isEqualTo(4);

        var pending = (com.fasterxml.jackson.databind.node.ObjectNode) body("REVIEW", true);
        ((com.fasterxml.jackson.databind.node.ObjectNode) pending.path("review")).putArray("attributes")
                .addObject().put("attributeId", "wrong-category").put("score", 4);
        assertCode(() -> service.create(pending, "wrong-attribute"), "INVALID_ATTRIBUTE");
        assertThat(count("posts")).isEqualTo(1);
    }

    @Test
    void legacyReadAndInteractionPathsCannotExposePendingPost() throws Exception {
        String id = service.create(body("REVIEW", true), "pending-hidden").path("postId").asText();
        try (var factory = new org.hibernate.cfg.Configuration()
                .addAnnotatedClass(com.socialapp.post.entity.Post.class)
                .setPhysicalNamingStrategy(new org.hibernate.boot.model.naming.CamelCaseToUnderscoresNamingStrategy())
                .setProperty("hibernate.connection.url", System.getenv("POST_TEST_POSTGRES_URL"))
                .setProperty("hibernate.connection.username", System.getenv().getOrDefault("POST_TEST_POSTGRES_USER", "postgres"))
                .setProperty("hibernate.connection.password", System.getenv().getOrDefault("POST_TEST_POSTGRES_PASSWORD", ""))
                .setProperty("hibernate.default_schema", schema)
                .setProperty("hibernate.hbm2ddl.auto", "validate")
                .buildSessionFactory(); var session = factory.openSession()) {
            var repository = new org.springframework.data.jpa.repository.support.JpaRepositoryFactory(session)
                    .getRepository(com.socialapp.post.repository.PostRepository.class);
            var legacy = new PostService(repository, null, null, null);
            assertThatThrownBy(() -> legacy.getVisiblePost(id, "actor"))
                    .isInstanceOf(com.socialapp.common.exception.ResourceNotFoundException.class);
            assertThat(legacy.getVisiblePostsByIds(List.of(id), "actor")).isEmpty();
            assertThat(legacy.getPostsByIds(List.of(id))).isEmpty();
            assertThat(legacy.searchPublicPosts("Cafe", org.springframework.data.domain.PageRequest.of(0, 20)).getContent()).isEmpty();
            var authorPage = legacy.getPostsByAuthor("actor", org.springframework.data.domain.PageRequest.of(0, 20));
            assertThat(authorPage.getContent()).isEmpty();
            assertThat(authorPage.getTotalElements()).isZero();
            assertThat(legacy.commentAccess(id, "actor").accessible()).isFalse();
        }
    }

    @Test
    void rollbackOnLateFailureLeavesNoPostOrLedger() throws Exception {
        jdbc.execute("alter table post_outbox add constraint reject_test_event check (false)");
        var request = body("REVIEW", false);
        assertThatThrownBy(() -> service.create(request, "rollback")).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        assertThat(count("posts")).isZero();
        assertThat(count("review_creation_ledger")).isZero();
        assertThat(count("post_idempotency")).isZero();
    }

    @Test
    @SuppressWarnings("unchecked")
    void outboxKeepsFailedEventForRetryAndMarksAcknowledgedDelivery() throws Exception {
        service.create(body("SHARE", false), "outbox");
        org.springframework.kafka.core.KafkaTemplate<String,Object> kafka = mock(org.springframework.kafka.core.KafkaTemplate.class);
        when(kafka.send(anyString(), anyString(), any())).thenReturn(java.util.concurrent.CompletableFuture.failedFuture(new IllegalStateException("broker unavailable")));
        var proxy = new ProxyFactory(new PostOutboxPublisher(jdbc, kafka, mapper, schema));
        proxy.addAdvice(new TransactionInterceptor(transactions, new AnnotationTransactionAttributeSource()));
        var publisher = (PostOutboxPublisher) proxy.getProxy();
        assertThatThrownBy(publisher::publish).isInstanceOf(java.util.concurrent.ExecutionException.class);
        assertThat(jdbc.queryForObject("select count(*) from post_outbox where published_at is null", Long.class)).isEqualTo(1);
        when(kafka.send(anyString(), anyString(), any())).thenReturn(java.util.concurrent.CompletableFuture.completedFuture(null));
        publisher.publish();
        publisher.publish();
        assertThat(jdbc.queryForObject("select count(*) from post_outbox where published_at is null", Long.class)).isZero();
        verify(kafka, times(2)).send(anyString(), anyString(), any());
    }

    // ---- PB-16: SHARE/REVIEW must reference a Place or a pending Proposal ----

    private org.springframework.test.web.servlet.ResultActions send(String key, String json) throws Exception {
        return mvc.perform(post("/api/posts").header("Idempotency-Key", key).contentType("application/json").content(json));
    }

    @Test
    void pb16Ac1EveryNewPostReferencesExactlyOnePlaceOrProposalAndNoOrphanIsCreated() throws Exception {
        send("no-link", "{\"postType\":\"SHARE\",\"visibility\":\"PUBLIC\",\"content\":\"Orphan\"}")
                .andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.code").value("INVALID_PLACE_REFERENCE"));
        send("both", "{\"postType\":\"SHARE\",\"visibility\":\"PUBLIC\",\"content\":\"Both\",\"placeId\":\"place\",\"placeProposalId\":\"proposal\"}")
                .andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.code").value("INVALID_PLACE_REFERENCE"));
        mvc.perform(post("/api/posts").contentType("application/json").content("{\"content\":\"Legacy orphan\",\"privacy\":\"PUBLIC\"}"))
                .andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.code").value("INVALID_PLACE_REFERENCE"));
        assertThat(count("posts")).isZero();
        assertThat(count("post_idempotency")).isZero();

        send("to-place", body("SHARE", false).toString()).andExpect(status().isCreated())
                .andExpect(jsonPath("$.data.placeId").value("place")).andExpect(jsonPath("$.data.placeProposalId").doesNotExist());
        send("to-proposal", body("SHARE", true).toString()).andExpect(status().isCreated())
                .andExpect(jsonPath("$.data.placeProposalId").value("proposal")).andExpect(jsonPath("$.data.placeId").doesNotExist());
        assertThat(jdbc.queryForObject("select count(*) from posts where (place_id is null) = (place_proposal_id is null)", Long.class)).isZero();
        assertThat(count("posts")).isEqualTo(2);
    }

    @Test
    void pb16Ac2ShareAndReviewAreDistinguishedAndPostTypeIsImmutable() throws Exception {
        // (a) SHARE carrying an author score is rejected and nothing is created.
        send("share-score", "{\"postType\":\"SHARE\",\"visibility\":\"PUBLIC\",\"placeId\":\"place\",\"content\":\"x\",\"review\":{\"authorScore\":4}}")
                .andExpect(status().isUnprocessableEntity());
        send("share-top-score", "{\"postType\":\"SHARE\",\"visibility\":\"PUBLIC\",\"placeId\":\"place\",\"content\":\"x\",\"authorScore\":4}")
                .andExpect(status().isUnprocessableEntity());
        // (b) REVIEW without an author score.
        send("review-no-score", "{\"postType\":\"REVIEW\",\"visibility\":\"PUBLIC\",\"placeId\":\"place\",\"content\":\"x\"}")
                .andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.code").value("INVALID_REVIEW_SCORE"));
        send("review-empty-score", "{\"postType\":\"REVIEW\",\"visibility\":\"PUBLIC\",\"placeId\":\"place\",\"content\":\"x\",\"review\":{}}")
                .andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.code").value("INVALID_REVIEW_SCORE"));
        assertThat(count("posts")).isZero();
        assertThat(count("review_data")).isZero();

        // (c) REVIEW with A=4.
        String id = mapper.readTree(send("review-4", "{\"postType\":\"REVIEW\",\"visibility\":\"PUBLIC\",\"placeId\":\"place\",\"content\":\"Good\",\"review\":{\"authorScore\":4}}")
                .andExpect(status().isCreated()).andExpect(jsonPath("$.data.postType").value("REVIEW"))
                .andReturn().getResponse().getContentAsString()).path("data").path("postId").asText();
        assertThat(jdbc.queryForObject("select author_score from review_data where post_id=?", Integer.class, id)).isEqualTo(4);

        // (d) The type cannot be switched, neither through the API nor directly in the database.
        for (String type : new String[]{"SHARE", "REVIEW"}) {
            mvc.perform(put("/api/posts/" + id).contentType("application/json").content("{\"postType\":\"" + type + "\"}"))
                    .andExpect(status().isBadRequest());
        }
        assertThat(jdbc.queryForObject("select post_type from posts where id=?", String.class, id)).isEqualTo("REVIEW");
        assertThatThrownBy(() -> jdbc.update("update posts set post_type='SHARE' where id=?", id))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        mvc.perform(get("/api/posts/" + id)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.postType").value("REVIEW"))
                .andExpect(jsonPath("$.data.review.authorScore").value(4));
    }

    @Test
    void pb16Ac3ReviewOnPendingProposalStaysHiddenFromEveryoneButTheAuthor() throws Exception {
        String id = mapper.readTree(send("pending-review", body("REVIEW", true).toString())
                .andExpect(status().isCreated()).andExpect(jsonPath("$.data.publishStatus").value("PENDING_PLACE"))
                .andReturn().getResponse().getContentAsString()).path("data").path("postId").asText();
        assertThat(jdbc.queryForObject("select publish_status from posts where id=?", String.class, id)).isEqualTo("PENDING_PLACE");
        assertThat(jdbc.queryForObject("select published_at from posts where id=?", java.sql.Timestamp.class, id)).isNull();
        assertThat(count("post_outbox")).as("no feed fan-out event").isZero();
        mvc.perform(get("/api/posts/" + id)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.publishStatus").value("PENDING_PLACE"));
        CurrentUserContext.setForTests("friend", List.of("USER"));
        mvc.perform(get("/api/posts/" + id)).andExpect(status().isNotFound());
        CurrentUserContext.clearForTests();
        mvc.perform(get("/api/posts/" + id)).andExpect(status().isNotFound());
    }

    @Test
    void pb16Ac5ShareHasNoCooldownWhileReviewKeepsIt() throws Exception {
        send("share-1", body("SHARE", false).toString()).andExpect(status().isCreated())
                .andExpect(jsonPath("$.data.publishStatus").value("PUBLISHED"));
        send("share-2", body("SHARE", false).toString()).andExpect(status().isCreated())
                .andExpect(jsonPath("$.data.publishStatus").value("PUBLISHED"));
        assertThat(jdbc.queryForObject("select count(*) from posts where post_type='SHARE' and place_id='place'", Long.class)).isEqualTo(2);
        assertThat(count("review_creation_ledger")).isZero();
        assertThat(count("review_data")).as("SHARE never stores an author score").isZero();

        send("review-1", body("REVIEW", false).toString()).andExpect(status().isCreated());
        send("review-2", body("REVIEW", false).toString()).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("REVIEW_COOLDOWN"));
        send("share-3", body("SHARE", false).toString()).andExpect(status().isCreated());
        for (int score : new int[]{0, 6}) {
            send("review-score-" + score, "{\"postType\":\"REVIEW\",\"visibility\":\"PUBLIC\",\"placeId\":\"place\",\"content\":\"x\",\"review\":{\"authorScore\":" + score + "}}")
                    .andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.code").value("INVALID_REVIEW_SCORE"));
        }
    }

    // ---- PB-17: one-way visibility patch & seeded review attributes ----

    @Test
    void pb17Ac5VisibilitySupportsOneWayFriendsToPublicAndRejectsDowngradeAndInvalidStates() throws Exception {
        String id = mapper.readTree(send("friends-review", body("REVIEW", false).toString())
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.data.visibility").value("FRIENDS"))
                .andExpect(jsonPath("$.data.version").value(1))
                .andReturn().getResponse().getContentAsString()).path("data").path("postId").asText();

        // Stranger and guest cannot read a FRIENDS post directly; friend can.
        when(relationships.get("actor", "stranger")).thenReturn(new PostRelationshipClient.Relationship(false, false));
        CurrentUserContext.setForTests("stranger", List.of("USER"));
        mvc.perform(get("/api/posts/" + id)).andExpect(status().isNotFound());
        mvc.perform(patch("/api/posts/" + id + "/visibility").header("Idempotency-Key", "stranger-patch")
                        .contentType("application/json").content("{\"visibility\":\"PUBLIC\",\"expectedVersion\":1}"))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));
        CurrentUserContext.clearForTests();
        mvc.perform(get("/api/posts/" + id)).andExpect(status().isNotFound());

        // Author stale expectedVersion fails with CONCURRENT_MODIFICATION without changing visibility.
        CurrentUserContext.setForTests("actor", List.of("USER"));
        mvc.perform(patch("/api/posts/" + id + "/visibility").header("Idempotency-Key", "stale-v")
                        .contentType("application/json").content("{\"visibility\":\"PUBLIC\",\"expectedVersion\":2}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CONCURRENT_MODIFICATION"))
                .andExpect(jsonPath("$.details.currentVersion").value(1));

        // Same-value patch is idempotent and does not increment version.
        mvc.perform(patch("/api/posts/" + id + "/visibility").header("Idempotency-Key", "noop-friends")
                        .contentType("application/json").content("{\"visibility\":\"FRIENDS\",\"expectedVersion\":1}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.visibility").value("FRIENDS"))
                .andExpect(jsonPath("$.data.version").value(1));

        // FRIENDS -> PUBLIC succeeds, increments version, and replays identically on the same key.
        String upgradeBody = "{\"visibility\":\"PUBLIC\",\"expectedVersion\":1}";
        mvc.perform(patch("/api/posts/" + id + "/visibility").header("Idempotency-Key", "upgrade-1")
                        .contentType("application/json").content(upgradeBody))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.visibility").value("PUBLIC"))
                .andExpect(jsonPath("$.data.version").value(2));
        mvc.perform(patch("/api/posts/" + id + "/visibility").header("Idempotency-Key", "upgrade-1")
                        .contentType("application/json").content(upgradeBody))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.visibility").value("PUBLIC"))
                .andExpect(jsonPath("$.data.version").value(2));
        mvc.perform(patch("/api/posts/" + id + "/visibility").header("Idempotency-Key", "upgrade-1")
                        .contentType("application/json").content("{\"visibility\":\"FRIENDS\",\"expectedVersion\":2}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("IDEMPOTENCY_KEY_REUSED"));

        // Stranger and guest can now read the upgraded PUBLIC post.
        CurrentUserContext.setForTests("stranger", List.of("USER"));
        mvc.perform(get("/api/posts/" + id)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.visibility").value("PUBLIC"))
                .andExpect(jsonPath("$.data.version").value(2));
        CurrentUserContext.clearForTests();
        mvc.perform(get("/api/posts/" + id)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.visibility").value("PUBLIC"));

        // PUBLIC -> FRIENDS is rejected with 409 VISIBILITY_DOWNGRADE_NOT_ALLOWED and DB stays PUBLIC v2.
        CurrentUserContext.setForTests("actor", List.of("USER"));
        mvc.perform(patch("/api/posts/" + id + "/visibility").header("Idempotency-Key", "downgrade-1")
                        .contentType("application/json").content("{\"visibility\":\"FRIENDS\",\"expectedVersion\":2}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("VISIBILITY_DOWNGRADE_NOT_ALLOWED"));
        assertThat(jdbc.queryForObject("select privacy from posts where id=?", String.class, id)).isEqualTo("PUBLIC");
        assertThat(jdbc.queryForObject("select version from posts where id=?", Long.class, id)).isEqualTo(2L);

        // Permanently closed place blocks visibility mutations.
        String shareId = mapper.readTree(send("friends-share", body("SHARE", false).toString())
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).path("data").path("postId").asText();
        jdbc.update("update places set business_status='PERMANENTLY_CLOSED' where id='place'");
        mvc.perform(patch("/api/posts/" + shareId + "/visibility").header("Idempotency-Key", "closed-upgrade")
                        .contentType("application/json").content("{\"visibility\":\"PUBLIC\",\"expectedVersion\":1}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("PLACE_CLOSED"))
                .andExpect(jsonPath("$.details.businessStatus").value("PERMANENTLY_CLOSED"));
        assertThat(jdbc.queryForObject("select privacy from posts where id=?", String.class, shareId)).isEqualTo("FRIENDS");

        // Unpublished pending post cannot change visibility via this endpoint.
        String pendingId = mapper.readTree(send("pending-share", body("SHARE", true).toString())
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).path("data").path("postId").asText();
        mvc.perform(patch("/api/posts/" + pendingId + "/visibility").header("Idempotency-Key", "pending-vis")
                        .contentType("application/json").content("{\"visibility\":\"PUBLIC\",\"expectedVersion\":1}"))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("INVALID_POST_PAYLOAD"));
    }

    @Test
    void pb17Ac6SeededAttributesPersistOnlyAnsweredEntriesAndNeverDefaultMissingToThree() throws Exception {
        // Partial answers on a cafe review persist only the selected attribute (never score 3 for omitted ones).
        String partialId = mapper.readTree(send("seeded-attr-1", """
                {"postType":"REVIEW","visibility":"PUBLIC","placeId":"place","content":"Đồ uống ngon",
                 "review":{"authorScore":4,"attributes":[{"attributeId":"drink-quality","score":5}]}}
                """).andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).path("data").path("postId").asText();
        assertThat(jdbc.queryForList("select attribute_id || ':' || score from review_attribute_answers where review_post_id=?",
                String.class, partialId)).containsExactly("drink-quality:5");
        mvc.perform(get("/api/posts/" + partialId)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.review.attributes.length()").value(1))
                .andExpect(jsonPath("$.data.review.attributes[0].attributeId").value("drink-quality"))
                .andExpect(jsonPath("$.data.review.attributes[0].score").value(5));

        // Zero attributes on another cafe place leave review_attribute_answers completely empty.
        jdbc.update("insert into places(id,name,primary_category_id) values ('place-2','Cafe 2','cafe')");
        String zeroAttrId = mapper.readTree(send("seeded-attr-0", """
                {"postType":"REVIEW","visibility":"PUBLIC","placeId":"place-2","content":"Không chọn thuộc tính",
                 "review":{"authorScore":5}}
                """).andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).path("data").path("postId").asText();
        assertThat(jdbc.queryForObject("select count(*) from review_attribute_answers where review_post_id=?",
                Integer.class, zeroAttrId)).isZero();
        mvc.perform(get("/api/posts/" + zeroAttrId)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.review.attributes.length()").value(0));

        // Attribute from another category (fashion-store) is rejected for a cafe Place.
        jdbc.update("insert into places(id,name,primary_category_id) values ('place-3','Cafe 3','cafe')");
        send("wrong-domain-attr", """
                {"postType":"REVIEW","visibility":"PUBLIC","placeId":"place-3","content":"Sai lĩnh vực",
                 "review":{"authorScore":4,"attributes":[{"attributeId":"style-variety","score":4}]}}
                """).andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.code").value("INVALID_ATTRIBUTE"));
    }

    private long count(String table) { return jdbc.queryForObject("select count(*) from " + table, Long.class); }

    private void assertCode(org.assertj.core.api.ThrowableAssert.ThrowingCallable action, String code) {
        assertThatThrownBy(action).isInstanceOfSatisfying(PostPayloadFailure.class,
                failure -> assertThat(failure.code()).isEqualTo(code));
    }
}
