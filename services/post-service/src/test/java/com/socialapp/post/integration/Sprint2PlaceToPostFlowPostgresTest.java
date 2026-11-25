package com.socialapp.post.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.event.KafkaTopics;
import com.socialapp.common.event.PlaceProposalNotificationEvent;
import com.socialapp.common.event.PostCreatedEvent;
import com.socialapp.common.exception.GlobalExceptionHandler;
import com.socialapp.common.security.HeaderAuthFilter;
import com.socialapp.post.client.FanpageAuthorizationClient;
import com.socialapp.post.client.PostAccountClient;
import com.socialapp.post.client.PostMediaClient;
import com.socialapp.post.client.PostRelationshipClient;
import com.socialapp.post.client.UserServiceClient;
import com.socialapp.post.controller.CategoryController;
import com.socialapp.post.controller.PlaceController;
import com.socialapp.post.controller.PostController;
import com.socialapp.post.controller.PostPayloadExceptionHandler;
import com.socialapp.post.entity.Post;
import com.socialapp.post.proposal.ProposalController;
import com.socialapp.post.proposal.ProposalExceptionHandler;
import com.socialapp.post.proposal.ProposalMediaClient;
import com.socialapp.post.proposal.ProposalService;
import com.socialapp.post.repository.PlaceLinkedPostRepository;
import com.socialapp.post.repository.PlaceReadRepository;
import com.socialapp.post.repository.PostRepository;
import com.socialapp.post.service.PlaceLinkedPostService;
import com.socialapp.post.service.PlaceQueryService;
import com.socialapp.post.service.PostOutboxPublisher;
import com.socialapp.post.service.PostService;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.flywaydb.core.Flyway;
import org.hibernate.Session;
import org.hibernate.SessionFactory;
import org.hibernate.boot.model.naming.CamelCaseToUnderscoresNamingStrategy;
import org.hibernate.cfg.Configuration;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.mockito.ArgumentCaptor;
import org.springframework.aop.framework.ProxyFactory;
import org.springframework.data.jpa.repository.support.JpaRepositoryFactory;
import org.springframework.http.MediaType;
import org.springframework.http.converter.StringHttpMessageConverter;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionInterceptor;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.lang.reflect.Constructor;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * PB-19 (Issue #35): End-to-end Sprint 2 integration tests on real PostgreSQL 16
 * covering Proposal -> Pending SHARE/REVIEW -> Admin Approve/Reject/Retry ->
 * 30-day REVIEW cooldown conflict -> Place detail & SHARE/REVIEW publication.
 */
@EnabledIfEnvironmentVariable(named = "POST_TEST_POSTGRES_URL", matches = "jdbc:postgresql:.*")
class Sprint2PlaceToPostFlowPostgresTest {

    private static final String PROPOSER = "user-proposer";
    private static final String FRIEND = "user-friend";
    private static final String STRANGER = "user-stranger";
    private static final String ADMIN = "admin-1";

    private final ObjectMapper mapper = new ObjectMapper()
            .findAndRegisterModules()
            .disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS);
    private final MutableClock clock = new MutableClock(Instant.parse("2026-11-01T10:00:00Z"));

    private final ProposalMediaClient proposalMedia = mock(ProposalMediaClient.class);
    private final PostMediaClient postMedia = mock(PostMediaClient.class);
    private final PostAccountClient accounts = mock(PostAccountClient.class);
    private final PostRelationshipClient relationships = mock(PostRelationshipClient.class);
    private final UserServiceClient userService = mock(UserServiceClient.class);
    @SuppressWarnings("unchecked")
    private final KafkaTemplate<String, Object> kafka = mock(KafkaTemplate.class);

    private JdbcTemplate adminJdbc;
    private JdbcTemplate jdbc;
    private String schema;
    private SessionFactory hibernate;
    private Session session;
    private MockMvc mvc;
    private PostOutboxPublisher outboxPublisher;

    @BeforeEach
    void setup() throws Exception {
        String url = System.getenv("POST_TEST_POSTGRES_URL");
        String user = System.getenv().getOrDefault("POST_TEST_POSTGRES_USER", "postgres");
        String password = System.getenv().getOrDefault("POST_TEST_POSTGRES_PASSWORD", "");
        adminJdbc = new JdbcTemplate(new DriverManagerDataSource(url, user, password));
        schema = "pb19_flow_" + UUID.randomUUID().toString().replace("-", "");
        adminJdbc.execute("create schema " + schema);
        Flyway.configure().dataSource(url, user, password).defaultSchema(schema).load().migrate();

        var dataSource = new DriverManagerDataSource(
                url + (url.contains("?") ? "&" : "?") + "currentSchema=" + schema, user, password);
        jdbc = new JdbcTemplate(dataSource);
        var txManager = new DataSourceTransactionManager(dataSource);

        when(accounts.get(anyString())).thenAnswer(call ->
                ApiResponse.success(new PostAccountClient.Account(call.getArgument(0), "ACTIVE")));
        when(relationships.get(PROPOSER, FRIEND)).thenReturn(new PostRelationshipClient.Relationship(false, true));
        when(relationships.get(PROPOSER, STRANGER)).thenReturn(new PostRelationshipClient.Relationship(false, false));
        when(relationships.get(PROPOSER, ADMIN)).thenReturn(new PostRelationshipClient.Relationship(false, false));
        when(userService.getFriendIds(PROPOSER)).thenReturn(List.of(FRIEND));
        when(kafka.send(anyString(), anyString(), any())).thenReturn(CompletableFuture.completedFuture(null));

        doReturn(ApiResponse.success(new ProposalMediaClient.Media("img-place-1", PROPOSER, "image/jpeg")))
                .when(proposalMedia).get("img-place-1");
        doReturn(ApiResponse.success(new ProposalMediaClient.Media("img-place-2", PROPOSER, "image/png")))
                .when(proposalMedia).get("img-place-2");
        doReturn(ApiResponse.success(new PostMediaClient.Media("img-post-1", PROPOSER, "/api/media/img-post-1/content/media.jpg", "image/jpeg")))
                .when(postMedia).get("img-post-1");

        Constructor<ProposalService> proposalCtor = ProposalService.class.getDeclaredConstructor(
                JdbcTemplate.class, ProposalMediaClient.class, ObjectMapper.class,
                PlatformTransactionManager.class, Clock.class);
        proposalCtor.setAccessible(true);
        ProposalService proposalService = transactional(
                proposalCtor.newInstance(jdbc, proposalMedia, mapper, txManager, clock), txManager);

        Constructor<PlaceLinkedPostService> linkedPostCtor = PlaceLinkedPostService.class.getDeclaredConstructor(
                PlaceLinkedPostRepository.class, PostMediaClient.class, PostAccountClient.class,
                PostRelationshipClient.class, ObjectMapper.class, Clock.class);
        linkedPostCtor.setAccessible(true);
        PlaceLinkedPostService linkedPostService = transactional(
                linkedPostCtor.newInstance(new PlaceLinkedPostRepository(jdbc, schema), postMedia, accounts,
                        relationships, mapper, clock), txManager);

        hibernate = new Configuration()
                .addAnnotatedClass(Post.class)
                .setPhysicalNamingStrategy(new CamelCaseToUnderscoresNamingStrategy())
                .setProperty("hibernate.connection.url", url)
                .setProperty("hibernate.connection.username", user)
                .setProperty("hibernate.connection.password", password)
                .setProperty("hibernate.default_schema", schema)
                .setProperty("hibernate.hbm2ddl.auto", "validate")
                .buildSessionFactory();
        session = hibernate.openSession();
        var postRepository = new JpaRepositoryFactory(session).getRepository(PostRepository.class);
        var postService = new PostService(postRepository, kafka, userService, mock(FanpageAuthorizationClient.class));
        ReflectionTestUtils.setField(postService, "typedRelationships", relationships);

        var placeQueryService = transactional(new PlaceQueryService(new PlaceReadRepository(jdbc, schema)), txManager);
        outboxPublisher = transactional(new PostOutboxPublisher(jdbc, kafka, mapper, schema), txManager);

        mvc = MockMvcBuilders.standaloneSetup(
                        new ProposalController(proposalService, mapper),
                        new PostController(postService, mapper, linkedPostService),
                        new PlaceController(placeQueryService, postService, mapper),
                        new CategoryController(placeQueryService))
                .setControllerAdvice(new ProposalExceptionHandler(), new PostPayloadExceptionHandler(), new GlobalExceptionHandler())
                .setMessageConverters(new StringHttpMessageConverter(StandardCharsets.UTF_8), new MappingJackson2HttpMessageConverter(mapper))
                .addFilters(new HeaderAuthFilter(), new ClearSessionFilter(session))
                .build();
    }

    @AfterEach
    void cleanup() {
        if (session != null) session.close();
        if (hibernate != null) hibernate.close();
        if (schema != null) adminJdbc.execute("drop schema " + schema + " cascade");
    }

    @Test
    void ac1ProposalWithPhotoAndPinCreatesPendingProposalWhileMissingPhotoIsRejectedWithoutPublicPlace() throws Exception {
        // Valid proposal with name, photo, category, address and exact pin coordinates.
        String validPayload = """
                {
                  "name": "Cà Phê Bách Khoa PB-19",
                  "primaryCategoryId": "cafe",
                  "secondaryCategoryIds": ["restaurant-food"],
                  "imageIds": ["img-place-1"],
                  "address": "268 Lý Thường Kiệt, Quận 10, TP.HCM",
                  "latitude": 10.77351234,
                  "longitude": 106.65987654
                }
                """;
        JsonNode created = json(mvc.perform(post("/api/place-proposals")
                        .header("X-User-Id", PROPOSER)
                        .header("X-User-Roles", "USER")
                        .header("Idempotency-Key", "pb19-ac1-valid")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(validPayload))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.success").value(true))
                .andExpect(jsonPath("$.data.status").value("PENDING"))
                .andExpect(jsonPath("$.data.placeId").doesNotExist())
                .andExpect(jsonPath("$.data.latitude").value(10.77351234))
                .andExpect(jsonPath("$.data.longitude").value(106.65987654))
                .andExpect(jsonPath("$.data.imageIds[0]").value("img-place-1"))
                .andReturn());

        String proposalId = created.path("data").path("id").asText();
        assertThat(jdbc.queryForObject("select status from place_proposals where id=?", String.class, proposalId))
                .isEqualTo("PENDING");
        assertThat(jdbc.queryForObject("select count(*) from places", Integer.class)).isZero();

        // Stranger cannot read another user's pending proposal, and public /api/places stays empty.
        mvc.perform(get("/api/place-proposals/" + proposalId)
                        .header("X-User-Id", STRANGER)
                        .header("X-User-Roles", "USER"))
                .andExpect(status().isNotFound());
        mvc.perform(get("/api/places"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalElements").value(0));

        // Invalid proposals missing imageIds (empty list and omitted field) are rejected with 422.
        String emptyImagesPayload = """
                {
                  "name": "Quán Thiếu Ảnh",
                  "primaryCategoryId": "cafe",
                  "imageIds": [],
                  "address": "123 Nguyễn Huệ",
                  "latitude": 10.774,
                  "longitude": 106.703
                }
                """;
        mvc.perform(post("/api/place-proposals")
                        .header("X-User-Id", PROPOSER)
                        .header("X-User-Roles", "USER")
                        .header("Idempotency-Key", "pb19-ac1-no-img-empty")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(emptyImagesPayload))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.success").value(false))
                .andExpect(jsonPath("$.code").value("INVALID_PROPOSAL"));

        String omittedImagesPayload = """
                {
                  "name": "Quán Bỏ Trống Trường Ảnh",
                  "primaryCategoryId": "cafe",
                  "address": "123 Nguyễn Huệ",
                  "latitude": 10.774,
                  "longitude": 106.703
                }
                """;
        mvc.perform(post("/api/place-proposals")
                        .header("X-User-Id", PROPOSER)
                        .header("X-User-Roles", "USER")
                        .header("Idempotency-Key", "pb19-ac1-no-img-null")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(omittedImagesPayload))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("INVALID_PROPOSAL"));

        // Neither rejected call created a Proposal or public Place.
        assertThat(jdbc.queryForObject("select count(*) from place_proposals", Integer.class)).isOne();
        assertThat(jdbc.queryForObject("select count(*) from places", Integer.class)).isZero();
        mvc.perform(get("/api/places"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalElements").value(0));
    }

    @Test
    void ac2PendingShareAndReviewStayHiddenAcrossFeedAuthorPlacesAndPublicPostReads() throws Exception {
        String proposalId = createProposal("Quán Chờ Duyệt AC2", "img-place-1", "pb19-ac2-prop");

        String shareId = createPendingPost(proposalId, "SHARE", "PUBLIC", "Bài SHARE gắn đề xuất đang chờ AC2", null, "pb19-ac2-share");
        String reviewId = createPendingPost(proposalId, "REVIEW", "PUBLIC", "Bài REVIEW gắn đề xuất đang chờ AC2",
                "{\"authorScore\":4,\"attributes\":[{\"attributeId\":\"drink-quality\",\"score\":5}]}", "pb19-ac2-review");

        // 1. Feed pipeline: zero POST_CREATED outbox events and /api/posts/batch (feed hydration) returns empty.
        assertThat(jdbc.queryForObject("select count(*) from post_outbox", Integer.class)).isZero();
        for (String viewer : List.of(PROPOSER, FRIEND, STRANGER)) {
            mvc.perform(get("/api/posts/batch")
                            .param("ids", shareId + "," + reviewId)
                            .header("X-User-Id", viewer)
                            .header("X-User-Roles", "USER"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.length()").value(0));
        }

        // 2. Author profile endpoint hides pending posts even for the author and friends.
        for (String viewer : List.of(PROPOSER, FRIEND, STRANGER)) {
            mvc.perform(get("/api/posts/author/" + PROPOSER)
                            .header("X-User-Id", viewer)
                            .header("X-User-Roles", "USER"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.content.length()").value(0))
                    .andExpect(jsonPath("$.data.totalElements").value(0));
        }

        // 3. Public search endpoint hides pending posts.
        mvc.perform(get("/api/posts/search")
                        .param("q", "AC2")
                        .header("X-User-Id", STRANGER)
                        .header("X-User-Roles", "USER"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content.length()").value(0));

        // 4. Place list and Place detail do not expose the pending proposal.
        mvc.perform(get("/api/places"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalElements").value(0));
        mvc.perform(get("/api/places/" + proposalId))
                .andExpect(status().isNotFound());

        // 5. Public post read API (/api/posts/{id}): guest, friend, stranger, and admin all get 404;
        //    only the author sees OWNER_STATE with PENDING_PLACE.
        for (String postId : List.of(shareId, reviewId)) {
            mvc.perform(get("/api/posts/" + postId))
                    .andExpect(status().isNotFound());
            mvc.perform(get("/api/posts/" + postId).header("X-User-Id", FRIEND).header("X-User-Roles", "USER"))
                    .andExpect(status().isNotFound());
            mvc.perform(get("/api/posts/" + postId).header("X-User-Id", STRANGER).header("X-User-Roles", "USER"))
                    .andExpect(status().isNotFound());
            mvc.perform(get("/api/posts/" + postId).header("X-User-Id", ADMIN).header("X-User-Roles", "ADMIN"))
                    .andExpect(status().isNotFound());
            mvc.perform(get("/api/posts/" + postId).header("X-User-Id", PROPOSER).header("X-User-Roles", "USER"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.publishStatus").value("PENDING_PLACE"))
                    .andExpect(jsonPath("$.data.accessMode").value("OWNER_STATE"))
                    .andExpect(jsonPath("$.data.placeProposalId").value(proposalId))
                    .andExpect(jsonPath("$.data.placeId").doesNotExist());
        }

        // 6. Database state remains PENDING_PLACE with null published_at and zero review ledger rows.
        assertThat(jdbc.queryForList("select publish_status from posts where id in (?,?) order by id",
                String.class, shareId, reviewId)).containsExactly("PENDING_PLACE", "PENDING_PLACE");
        assertThat(jdbc.queryForObject("select count(*) from posts where published_at is not null", Integer.class)).isZero();
        assertThat(jdbc.queryForObject("select count(*) from review_creation_ledger", Integer.class)).isZero();
    }

    @Test
    void ac3AdminApproveRejectAndRetryPublishOrDiscardOnceWithoutDuplicateContentOrNotifications() throws Exception {
        String approveProposalId = createProposal("Quán Sẽ Được Duyệt AC3", "img-place-1", "pb19-ac3-prop-ok");
        String okShareId = createPendingPost(approveProposalId, "SHARE", "PUBLIC", "Share hợp lệ AC3", null, "pb19-ac3-ok-share");
        String okReviewId = createPendingPost(approveProposalId, "REVIEW", "PUBLIC", "Review hợp lệ AC3",
                "{\"authorScore\":4,\"attributes\":[{\"attributeId\":\"quiet-space\",\"score\":5}]}", "pb19-ac3-ok-review");

        String rejectProposalId = createProposal("Quán Sẽ Bị Từ Chối AC3", "img-place-2", "pb19-ac3-prop-rej");
        String rejShareId = createPendingPost(rejectProposalId, "SHARE", "PUBLIC", "Share thuộc đề xuất bị từ chối", null, "pb19-ac3-rej-share");
        String rejReviewId = createPendingPost(rejectProposalId, "REVIEW", "PUBLIC", "Review thuộc đề xuất bị từ chối",
                "{\"authorScore\":5}", "pb19-ac3-rej-review");

        // Regular user cannot decide proposals -> 403.
        mvc.perform(post("/api/place-proposals/" + approveProposalId + "/decision")
                        .header("X-User-Id", PROPOSER)
                        .header("X-User-Roles", "USER")
                        .header("Idempotency-Key", "pb19-ac3-forbid")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"decision\":\"APPROVE\"}"))
                .andExpect(status().isForbidden());

        // Admin approves valid proposal.
        JsonNode approved = json(mvc.perform(post("/api/place-proposals/" + approveProposalId + "/decision")
                        .header("X-User-Id", ADMIN)
                        .header("X-User-Roles", "ADMIN")
                        .header("Idempotency-Key", "pb19-ac3-approve-key")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"decision\":\"APPROVE\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("APPROVED"))
                .andExpect(jsonPath("$.data.placeId").isNotEmpty())
                .andReturn());
        String placeId = approved.path("data").path("placeId").asText();

        // Retry with same Idempotency-Key returns identical result without duplicating Place, posts or outbox events.
        JsonNode approveRetry = json(mvc.perform(post("/api/place-proposals/" + approveProposalId + "/decision")
                        .header("X-User-Id", ADMIN)
                        .header("X-User-Roles", "ADMIN")
                        .header("Idempotency-Key", "pb19-ac3-approve-key")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"decision\":\"APPROVE\"}"))
                .andExpect(status().isOk())
                .andReturn());
        assertThat(approveRetry.path("data")).isEqualTo(approved.path("data"));

        // New decision (APPROVE or REJECT with different key) after finalization returns 409 PROPOSAL_ALREADY_DECIDED.
        mvc.perform(post("/api/place-proposals/" + approveProposalId + "/decision")
                        .header("X-User-Id", ADMIN)
                        .header("X-User-Roles", "ADMIN")
                        .header("Idempotency-Key", "pb19-ac3-approve-new-key")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"decision\":\"APPROVE\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("PROPOSAL_ALREADY_DECIDED"));
        mvc.perform(post("/api/place-proposals/" + approveProposalId + "/decision")
                        .header("X-User-Id", ADMIN)
                        .header("X-User-Roles", "ADMIN")
                        .header("Idempotency-Key", "pb19-ac3-approve-flip-key")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"decision\":\"REJECT\",\"reason\":\"Đổi ý\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("PROPOSAL_ALREADY_DECIDED"));

        assertThat(jdbc.queryForObject("select count(*) from places", Integer.class)).isOne();
        assertThat(jdbc.queryForObject("select count(*) from posts where place_id=? and publish_status='PUBLISHED'",
                Integer.class, placeId)).isEqualTo(2);
        assertThat(jdbc.queryForObject("select count(*) from posts where place_proposal_id=? and publish_status='PENDING_PLACE'",
                Integer.class, approveProposalId)).isZero();
        assertThat(jdbc.queryForObject("select count(*) from review_creation_ledger where place_id=?",
                Integer.class, placeId)).isOne();

        // Guest can now inspect the Place, its rating, and both published posts.
        mvc.perform(get("/api/places/" + placeId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.name").value("Quán Sẽ Được Duyệt AC3"))
                .andExpect(jsonPath("$.data.location.latitude").value(10.77351234))
                .andExpect(jsonPath("$.data.location.longitude").value(106.65987654));
        mvc.perform(get("/api/places/" + placeId + "/rating"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.rating").value(4.0))
                .andExpect(jsonPath("$.data.nReview").value(1));
        mvc.perform(get("/api/places/" + placeId + "/posts"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalElements").value(2));
        mvc.perform(get("/api/posts/author/" + PROPOSER).header("X-User-Id", STRANGER).header("X-User-Roles", "USER"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalElements").value(2));

        // Admin rejects the second proposal with reason.
        JsonNode rejected = json(mvc.perform(post("/api/place-proposals/" + rejectProposalId + "/decision")
                        .header("X-User-Id", ADMIN)
                        .header("X-User-Roles", "ADMIN")
                        .header("Idempotency-Key", "pb19-ac3-reject-key")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"decision\":\"REJECT\",\"reason\":\"Ảnh mờ, thiếu biển hiệu\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("REJECTED"))
                .andExpect(jsonPath("$.data.placeId").doesNotExist())
                .andExpect(jsonPath("$.data.rejectionReason").value("Ảnh mờ, thiếu biển hiệu"))
                .andReturn());

        // Retry same reject key replays snapshot; new key returns 409 PROPOSAL_ALREADY_DECIDED.
        JsonNode rejectRetry = json(mvc.perform(post("/api/place-proposals/" + rejectProposalId + "/decision")
                        .header("X-User-Id", ADMIN)
                        .header("X-User-Roles", "ADMIN")
                        .header("Idempotency-Key", "pb19-ac3-reject-key")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"decision\":\"REJECT\",\"reason\":\"Ảnh mờ, thiếu biển hiệu\"}"))
                .andExpect(status().isOk())
                .andReturn());
        assertThat(rejectRetry.path("data")).isEqualTo(rejected.path("data"));

        mvc.perform(post("/api/place-proposals/" + rejectProposalId + "/decision")
                        .header("X-User-Id", ADMIN)
                        .header("X-User-Roles", "ADMIN")
                        .header("Idempotency-Key", "pb19-ac3-reject-new-key")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"decision\":\"APPROVE\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("PROPOSAL_ALREADY_DECIDED"));

        // Rejected proposal's pending posts are DISCARDED with reason and remain invisible publicly.
        for (String discardedId : List.of(rejShareId, rejReviewId)) {
            assertThat(jdbc.queryForObject("select publish_status from posts where id=?", String.class, discardedId))
                    .isEqualTo("DISCARDED");
            assertThat(jdbc.queryForObject("select discard_reason from posts where id=?", String.class, discardedId))
                    .isEqualTo("PROPOSAL_REJECTED");
            mvc.perform(get("/api/posts/" + discardedId).header("X-User-Id", PROPOSER).header("X-User-Roles", "USER"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.publishStatus").value("DISCARDED"))
                    .andExpect(jsonPath("$.data.discardReason").value("PROPOSAL_REJECTED"))
                    .andExpect(jsonPath("$.data.accessMode").value("OWNER_STATE"));
            mvc.perform(get("/api/posts/" + discardedId))
                    .andExpect(status().isNotFound());
        }
        assertThat(jdbc.queryForObject("select count(*) from places", Integer.class)).isOne();

        // Outbox holds exactly 2 POST_CREATED + 6 PLACE_PROPOSAL_NOTIFICATION events (no duplicates after retries).
        assertThat(jdbc.queryForObject("select count(*) from post_outbox where event_type='POST_CREATED'", Integer.class))
                .isEqualTo(2);
        assertThat(jdbc.queryForObject("select count(*) from post_outbox where event_type='PLACE_PROPOSAL_NOTIFICATION'", Integer.class))
                .isEqualTo(6);

        // Running outbox publisher twice delivers every event exactly once to Kafka.
        outboxPublisher.publish();
        outboxPublisher.publish();
        assertThat(jdbc.queryForObject("select count(*) from post_outbox where published_at is null", Integer.class)).isZero();
        verify(kafka, times(1)).send(eq(KafkaTopics.POST_CREATED), eq(okShareId), any(PostCreatedEvent.class));
        verify(kafka, times(1)).send(eq(KafkaTopics.POST_CREATED), eq(okReviewId), any(PostCreatedEvent.class));
        ArgumentCaptor<PlaceProposalNotificationEvent> notifCaptor = ArgumentCaptor.forClass(PlaceProposalNotificationEvent.class);
        verify(kafka, times(6)).send(eq(KafkaTopics.PLACE_PROPOSAL_NOTIFICATION), anyString(), notifCaptor.capture());
        assertThat(notifCaptor.getAllValues().stream().map(PlaceProposalNotificationEvent::notificationType).toList())
                .containsExactlyInAnyOrder(
                        "PLACE_PROPOSAL_APPROVED", "PENDING_POST_PUBLISHED", "PENDING_POST_PUBLISHED",
                        "PLACE_PROPOSAL_REJECTED", "PENDING_POST_DISCARDED", "PENDING_POST_DISCARDED");
    }

    @Test
    void ac4PendingReviewConflictingWith30DayCooldownIsDiscardedWithReasonAndRetryAtWhileSharePublishes() throws Exception {
        // Day 0 (2026-11-01T10:00:00Z): Create & approve canonical Place P, then publish initial REVIEW.
        Instant t0 = Instant.parse("2026-11-01T10:00:00Z");
        clock.set(t0);
        String canonicalProposalId = createProposal("Quán Cà Phê Chuẩn AC4", "img-place-1", "pb19-ac4-p1");
        String placeId = json(mvc.perform(post("/api/place-proposals/" + canonicalProposalId + "/decision")
                        .header("X-User-Id", ADMIN)
                        .header("X-User-Roles", "ADMIN")
                        .header("Idempotency-Key", "pb19-ac4-approve-p1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"decision\":\"APPROVE\"}"))
                .andExpect(status().isOk())
                .andReturn()).path("data").path("placeId").asText();

        String initialReviewPayload = """
                {
                  "postType": "REVIEW",
                  "visibility": "PUBLIC",
                  "placeId": "%s",
                  "content": "Đánh giá đầu tiên hợp lệ tại Place P",
                  "review": {"authorScore": 5, "attributes": [{"attributeId": "drink-quality", "score": 5}]}
                }
                """.formatted(placeId);
        mvc.perform(post("/api/posts")
                        .header("X-User-Id", PROPOSER)
                        .header("X-User-Roles", "USER")
                        .header("Idempotency-Key", "pb19-ac4-rev-initial")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(initialReviewPayload))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.data.publishStatus").value("PUBLISHED"));

        // Day 9 (2026-11-10T10:00:00Z): Same author submits duplicate Proposal 2 with BOTH a pending REVIEW and a pending SHARE.
        clock.set(Instant.parse("2026-11-10T10:00:00Z"));
        String dupProposalId = createProposal("Quán Cà Phê Chuẩn (Đề xuất trùng)", "img-place-2", "pb19-ac4-p2");
        String conflictingReviewId = createPendingPost(dupProposalId, "REVIEW", "PUBLIC",
                "Review chờ xung đột cooldown 30 ngày", "{\"authorScore\":2}", "pb19-ac4-pending-rev");
        String companionShareId = createPendingPost(dupProposalId, "SHARE", "FRIENDS",
                "Share chờ đi kèm cùng đề xuất", null, "pb19-ac4-pending-share");

        // Day 10 (2026-11-11T10:00:00Z): Admin approves duplicate Proposal 2 linked onto existing Place P (targetPlaceId).
        clock.set(Instant.parse("2026-11-11T10:00:00Z"));
        Instant expectedRetryAt = t0.plusSeconds(30L * 86400);
        mvc.perform(post("/api/place-proposals/" + dupProposalId + "/decision")
                        .header("X-User-Id", ADMIN)
                        .header("X-User-Roles", "ADMIN")
                        .header("Idempotency-Key", "pb19-ac4-approve-p2")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"decision\":\"APPROVE\",\"targetPlaceId\":\"" + placeId + "\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("APPROVED"))
                .andExpect(jsonPath("$.data.placeId").value(placeId));

        // 1. Conflicting REVIEW is permanently DISCARDED with REVIEW_COOLDOWN + exact retryAt.
        assertThat(jdbc.queryForObject("select publish_status from posts where id=?", String.class, conflictingReviewId))
                .isEqualTo("DISCARDED");
        assertThat(jdbc.queryForObject("select discard_reason from posts where id=?", String.class, conflictingReviewId))
                .isEqualTo("REVIEW_COOLDOWN");
        assertThat(jdbc.queryForObject("select discard_retry_at from posts where id=?", Timestamp.class, conflictingReviewId).toInstant())
                .isEqualTo(expectedRetryAt);
        assertThat(jdbc.queryForObject("select place_id from posts where id=?", String.class, conflictingReviewId)).isNull();

        mvc.perform(get("/api/posts/" + conflictingReviewId)
                        .header("X-User-Id", PROPOSER)
                        .header("X-User-Roles", "USER"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.publishStatus").value("DISCARDED"))
                .andExpect(jsonPath("$.data.discardReason").value("REVIEW_COOLDOWN"))
                .andExpect(jsonPath("$.data.retryAt").value(expectedRetryAt.toString()))
                .andExpect(jsonPath("$.data.accessMode").value("OWNER_STATE"));
        mvc.perform(get("/api/posts/" + conflictingReviewId)).andExpect(status().isNotFound());

        // 2. Companion SHARE is published normally onto Place P with FRIENDS visibility, and supports FRIENDS -> PUBLIC upgrade.
        assertThat(jdbc.queryForObject("select publish_status from posts where id=?", String.class, companionShareId))
                .isEqualTo("PUBLISHED");
        assertThat(jdbc.queryForObject("select place_id from posts where id=?", String.class, companionShareId))
                .isEqualTo(placeId);
        mvc.perform(get("/api/posts/" + companionShareId).header("X-User-Id", FRIEND).header("X-User-Roles", "USER"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.visibility").value("FRIENDS"))
                .andExpect(jsonPath("$.data.placeId").value(placeId));
        mvc.perform(get("/api/posts/" + companionShareId).header("X-User-Id", STRANGER).header("X-User-Roles", "USER"))
                .andExpect(status().isNotFound());

        // Place rating stays 5.0 (nReview=1); discarded review (score 2) must never affect Place rating or posts.
        mvc.perform(get("/api/places/" + placeId + "/rating"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.rating").value(5.0))
                .andExpect(jsonPath("$.data.nReview").value(1));
        assertThat(jdbc.queryForObject("select count(*) from post_outbox where event_type='POST_CREATED' and aggregate_id=?",
                Integer.class, conflictingReviewId)).isZero();
        assertThat(jdbc.queryForObject("select count(*) from post_outbox where event_type='POST_CREATED' and aggregate_id=?",
                Integer.class, companionShareId)).isOne();

        // 3. Advance clock past retryAt (Day 35): discarded REVIEW NEVER auto-publishes;
        //    author may only submit a fresh REVIEW explicitly.
        clock.set(Instant.parse("2026-12-06T10:00:00Z"));
        outboxPublisher.publish();
        assertThat(jdbc.queryForObject("select publish_status from posts where id=?", String.class, conflictingReviewId))
                .isEqualTo("DISCARDED");
        assertThat(jdbc.queryForObject("select count(*) from review_creation_ledger where place_id=?",
                Integer.class, placeId)).isOne();

        // One-way visibility upgrade FRIENDS -> PUBLIC works on the published SHARE, while PUBLIC -> FRIENDS is rejected.
        long shareVersion = jdbc.queryForObject("select version from posts where id=?", Long.class, companionShareId);
        mvc.perform(patch("/api/posts/" + companionShareId + "/visibility")
                        .header("X-User-Id", PROPOSER)
                        .header("X-User-Roles", "USER")
                        .header("Idempotency-Key", "pb19-ac4-vis-up")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"visibility\":\"PUBLIC\",\"expectedVersion\":" + shareVersion + "}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.visibility").value("PUBLIC"));
        mvc.perform(patch("/api/posts/" + companionShareId + "/visibility")
                        .header("X-User-Id", PROPOSER)
                        .header("X-User-Roles", "USER")
                        .header("Idempotency-Key", "pb19-ac4-vis-down")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"visibility\":\"FRIENDS\",\"expectedVersion\":" + (shareVersion + 1) + "}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("VISIBILITY_DOWNGRADE_NOT_ALLOWED"));

        // Fresh REVIEW after 30 days succeeds normally while the old discarded review stays DISCARDED.
        String freshReviewPayload = """
                {
                  "postType": "REVIEW",
                  "visibility": "PUBLIC",
                  "placeId": "%s",
                  "content": "Đánh giá mới sau khi hết 30 ngày cooldown",
                  "review": {"authorScore": 4}
                }
                """.formatted(placeId);
        mvc.perform(post("/api/posts")
                        .header("X-User-Id", PROPOSER)
                        .header("X-User-Roles", "USER")
                        .header("Idempotency-Key", "pb19-ac4-rev-after-30d")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(freshReviewPayload))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.data.publishStatus").value("PUBLISHED"));
        assertThat(jdbc.queryForObject("select publish_status from posts where id=?", String.class, conflictingReviewId))
                .isEqualTo("DISCARDED");
        mvc.perform(get("/api/places/" + placeId + "/rating"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.rating").value(4.0))
                .andExpect(jsonPath("$.data.nReview").value(1));
    }

    @Test
    void fullSprint2FlowCategoriesAttributesPlaceDetailAndPostPublicationWorkTogether() throws Exception {
        // Categories & PB-17 seeded attributes are readable by guests.
        mvc.perform(get("/api/categories"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.length()").value(3));
        mvc.perform(get("/api/categories/cafe/attributes"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.length()").value(4));

        // Proposer submits proposal -> Admin approves -> Guest reads Place -> User publishes SHARE + REVIEW with media & attributes.
        String proposalId = createProposal("Cà Phê Tích Hợp Sprint 2", "img-place-1", "pb19-e2e-prop");
        String placeId = json(mvc.perform(post("/api/place-proposals/" + proposalId + "/decision")
                        .header("X-User-Id", ADMIN)
                        .header("X-User-Roles", "ADMIN")
                        .header("Idempotency-Key", "pb19-e2e-approve")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"decision\":\"APPROVE\"}"))
                .andExpect(status().isOk())
                .andReturn()).path("data").path("placeId").asText();

        String reviewBody = """
                {
                  "postType": "REVIEW",
                  "visibility": "PUBLIC",
                  "placeId": "%s",
                  "content": "Trải nghiệm tích hợp Sprint 2",
                  "mediaIds": ["img-post-1"],
                  "review": {
                    "authorScore": 5,
                    "attributes": [{"attributeId": "drink-quality", "score": 5}]
                  }
                }
                """.formatted(placeId);
        String reviewId = json(mvc.perform(post("/api/posts")
                        .header("X-User-Id", PROPOSER)
                        .header("X-User-Roles", "USER")
                        .header("Idempotency-Key", "pb19-e2e-rev")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(reviewBody))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.data.publishStatus").value("PUBLISHED"))
                .andReturn()).path("data").path("postId").asText();

        mvc.perform(get("/api/posts/" + reviewId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.review.authorScore").value(5))
                .andExpect(jsonPath("$.data.review.attributes.length()").value(1))
                .andExpect(jsonPath("$.data.review.attributes[0].attributeId").value("drink-quality"))
                .andExpect(jsonPath("$.data.mediaUrls[0]").value("/api/media/img-post-1/content/media.jpg"));
        mvc.perform(get("/api/places/" + placeId + "/posts").param("postType", "REVIEW"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalElements").value(1))
                .andExpect(jsonPath("$.data.content[0].id").value(reviewId));
    }

    @Test
    void pb20Ac5LegacyPrivateAndCustomPostsSurviveIntegrationWithoutPlaceOrVisibilityMutation() throws Exception {
        // Seed pre-Place legacy PRIVATE & CUSTOM posts directly as existing DB rows before Sprint 2 writes.
        String legacyPrivateId = "legacy-private-pb20";
        String legacyCustomId = "legacy-custom-pb20";
        String allowedViewer = "user-custom-allowed";
        jdbc.update("""
                insert into posts(id, author_id, content, privacy, pinned, comment_count, reaction_count, share_count, created_at, updated_at)
                values (?, ?, 'Bài viết legacy PRIVATE trước khi có Place', 'PRIVATE', false, 0, 0, 0, now(), now()),
                       (?, ?, 'Bài viết legacy CUSTOM chỉ cho allow-list', 'CUSTOM', false, 0, 0, 0, now(), now())
                """, legacyPrivateId, PROPOSER, legacyCustomId, PROPOSER);
        jdbc.update("insert into post_custom_audience(post_id, user_id) values (?, ?)", legacyCustomId, allowedViewer);

        // Execute normal Sprint 2 Place/Proposal/Post writes alongside the legacy rows.
        String proposalId = createProposal("Cà Phê PB-20 Coexist", "img-place-1", "pb20-ac5-prop");
        String placeId = json(mvc.perform(post("/api/place-proposals/" + proposalId + "/decision")
                        .header("X-User-Id", ADMIN)
                        .header("X-User-Roles", "ADMIN")
                        .header("Idempotency-Key", "pb20-ac5-approve")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"decision\":\"APPROVE\"}"))
                .andExpect(status().isOk())
                .andReturn()).path("data").path("placeId").asText();
        mvc.perform(post("/api/posts")
                        .header("X-User-Id", PROPOSER)
                        .header("X-User-Roles", "USER")
                        .header("Idempotency-Key", "pb20-ac5-share")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"postType\":\"SHARE\",\"visibility\":\"PUBLIC\",\"placeId\":\"" + placeId + "\",\"content\":\"Share mới PB-20\"}"))
                .andExpect(status().isCreated());

        // 1. Author reads both legacy posts intact: privacy stays PRIVATE / CUSTOM, placeId and postType stay absent.
        mvc.perform(get("/api/posts/" + legacyPrivateId)
                        .header("X-User-Id", PROPOSER).header("X-User-Roles", "USER"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.id").value(legacyPrivateId))
                .andExpect(jsonPath("$.data.privacy").value("PRIVATE"))
                .andExpect(jsonPath("$.data.placeId").doesNotExist())
                .andExpect(jsonPath("$.data.postType").doesNotExist());
        mvc.perform(get("/api/posts/" + legacyCustomId)
                        .header("X-User-Id", PROPOSER).header("X-User-Roles", "USER"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.id").value(legacyCustomId))
                .andExpect(jsonPath("$.data.privacy").value("CUSTOM"))
                .andExpect(jsonPath("$.data.customAudienceUserIds[0]").value(allowedViewer))
                .andExpect(jsonPath("$.data.placeId").doesNotExist())
                .andExpect(jsonPath("$.data.postType").doesNotExist());

        // 2. Guest gets 401; friend (not in custom allow-list) and stranger get 404 on BOTH PRIVATE and CUSTOM.
        mvc.perform(get("/api/posts/" + legacyPrivateId)).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/posts/" + legacyCustomId)).andExpect(status().isUnauthorized());
        for (String blockedViewer : List.of(FRIEND, STRANGER)) {
            mvc.perform(get("/api/posts/" + legacyPrivateId)
                            .header("X-User-Id", blockedViewer).header("X-User-Roles", "USER"))
                    .andExpect(status().isNotFound());
            mvc.perform(get("/api/posts/" + legacyCustomId)
                            .header("X-User-Id", blockedViewer).header("X-User-Roles", "USER"))
                    .andExpect(status().isNotFound());
            mvc.perform(get("/api/posts/batch").param("ids", legacyPrivateId + "," + legacyCustomId)
                            .header("X-User-Id", blockedViewer).header("X-User-Roles", "USER"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.length()").value(0));
        }

        // 3. Allowed viewer in customAudienceUserIds reads CUSTOM with privacy preserved, but is blocked from PRIVATE.
        mvc.perform(get("/api/posts/" + legacyCustomId)
                        .header("X-User-Id", allowedViewer).header("X-User-Roles", "USER"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.privacy").value("CUSTOM"))
                .andExpect(jsonPath("$.data.placeId").doesNotExist());
        mvc.perform(get("/api/posts/" + legacyPrivateId)
                        .header("X-User-Id", allowedViewer).header("X-User-Roles", "USER"))
                .andExpect(status().isNotFound());

        // 4. Typed visibility PATCH does not touch legacy rows, and DB columns stay null + original privacy.
        mvc.perform(patch("/api/posts/" + legacyPrivateId + "/visibility")
                        .header("X-User-Id", PROPOSER).header("X-User-Roles", "USER")
                        .header("Idempotency-Key", "pb20-ac5-no-coerce")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"visibility\":\"PUBLIC\",\"expectedVersion\":1}"))
                .andExpect(status().isNotFound());
        assertThat(jdbc.queryForMap("select privacy, place_id, post_type, publish_status from posts where id=?", legacyPrivateId))
                .containsEntry("privacy", "PRIVATE")
                .containsEntry("place_id", null)
                .containsEntry("post_type", null)
                .containsEntry("publish_status", null);
        assertThat(jdbc.queryForMap("select privacy, place_id, post_type, publish_status from posts where id=?", legacyCustomId))
                .containsEntry("privacy", "CUSTOM")
                .containsEntry("place_id", null)
                .containsEntry("post_type", null)
                .containsEntry("publish_status", null);
    }

    private String createProposal(String name, String imageId, String key) throws Exception {
        String body = """
                {
                  "name": "%s",
                  "primaryCategoryId": "cafe",
                  "imageIds": ["%s"],
                  "address": "268 Lý Thường Kiệt, Quận 10",
                  "latitude": 10.77351234,
                  "longitude": 106.65987654
                }
                """.formatted(name, imageId);
        return json(mvc.perform(post("/api/place-proposals")
                        .header("X-User-Id", PROPOSER)
                        .header("X-User-Roles", "USER")
                        .header("Idempotency-Key", key)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.data.status").value("PENDING"))
                .andReturn()).path("data").path("id").asText();
    }

    private String createPendingPost(String proposalId, String postType, String visibility,
                                     String content, String reviewJson, String key) throws Exception {
        String reviewPart = reviewJson == null ? "" : ",\"review\":" + reviewJson;
        String body = """
                {
                  "postType": "%s",
                  "visibility": "%s",
                  "placeProposalId": "%s",
                  "content": "%s"%s
                }
                """.formatted(postType, visibility, proposalId, content, reviewPart);
        return json(mvc.perform(post("/api/posts")
                        .header("X-User-Id", PROPOSER)
                        .header("X-User-Roles", "USER")
                        .header("Idempotency-Key", key)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.data.publishStatus").value("PENDING_PLACE"))
                .andReturn()).path("data").path("postId").asText();
    }

    private JsonNode json(MvcResult result) throws Exception {
        return mapper.readTree(result.getResponse().getContentAsString());
    }

    @SuppressWarnings("unchecked")
    private static <T> T transactional(T target, PlatformTransactionManager txManager) {
        var proxy = new ProxyFactory(target);
        proxy.addAdvice(new TransactionInterceptor(txManager, new AnnotationTransactionAttributeSource()));
        return (T) proxy.getProxy();
    }

    private static final class ClearSessionFilter extends OncePerRequestFilter {
        private final Session session;

        private ClearSessionFilter(Session session) {
            this.session = session;
        }

        @Override
        protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain filterChain)
                throws ServletException, IOException {
            session.clear();
            filterChain.doFilter(request, response);
        }
    }

    private static final class MutableClock extends Clock {
        private final AtomicReference<Instant> current;

        private MutableClock(Instant initial) {
            this.current = new AtomicReference<>(initial);
        }

        void set(Instant next) {
            current.set(next);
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
