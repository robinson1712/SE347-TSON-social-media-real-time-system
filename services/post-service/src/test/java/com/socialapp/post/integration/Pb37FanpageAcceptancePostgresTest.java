package com.socialapp.post.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.exception.GlobalExceptionHandler;
import com.socialapp.common.security.HeaderAuthFilter;
import com.socialapp.post.client.FanpageAuthorizationClient;
import com.socialapp.post.client.FanpagePlaceAccessClient;
import com.socialapp.post.client.PostAccountClient;
import com.socialapp.post.client.PostMediaClient;
import com.socialapp.post.client.PostRelationshipClient;
import com.socialapp.post.client.UserServiceClient;
import com.socialapp.post.controller.FanpagePlaceController;
import com.socialapp.post.controller.PlaceController;
import com.socialapp.post.controller.PostController;
import com.socialapp.post.controller.PostPayloadExceptionHandler;
import com.socialapp.post.controller.ReviewEditController;
import com.socialapp.post.entity.Post;
import com.socialapp.post.repository.FanpagePlaceRepository;
import com.socialapp.post.repository.PlaceLinkedPostRepository;
import com.socialapp.post.repository.PlaceReadRepository;
import com.socialapp.post.repository.PlaceSummaryRepository;
import com.socialapp.post.repository.PostRepository;
import com.socialapp.post.service.FanpagePlaceService;
import com.socialapp.post.service.PlaceLinkedPostService;
import com.socialapp.post.service.PlaceQueryService;
import com.socialapp.post.service.PostService;
import com.socialapp.post.service.ReviewEditService;
import com.socialapp.post.service.TypedEditSupport;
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
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.lang.reflect.Constructor;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * PB-37 (Issue #81) AC1 & AC2 on real PostgreSQL 16 (Flyway V1–V8) against post-service:
 * - AC1: Official Fanpage of Place A vs PENDING Fanpage vs Official Fanpage of Place B vs regular user
 *        reading FRIENDS REVIEW author identity and posting Official Fanpage reply at Place A.
 * - AC2: OWNER, MANAGER (ADMIN/EDITOR), and regular user attempting to edit/change visibility/delete
 *        a customer's REVIEW or tamper with canonical Place fields -> all refused (403) while customer's
 *        REVIEW and Place canonical data stay untouched.
 */
@EnabledIfEnvironmentVariable(named = "POST_TEST_POSTGRES_URL", matches = "jdbc:postgresql:.*")
class Pb37FanpageAcceptancePostgresTest {

    private static final String PLACE_A = "place-a-pb37";
    private static final String PLACE_B = "place-b-pb37";
    private static final String PAGE_A_OFFICIAL = "page-a-official";
    private static final String PAGE_PENDING = "page-a-pending";
    private static final String PAGE_B_OFFICIAL = "page-b-official";

    private static final String CUSTOMER = "customer-1";
    private static final String OWNER_A = "owner-a";
    private static final String ADMIN_A = "admin-a";
    private static final String EDITOR_A = "editor-a";
    private static final String OWNER_PENDING = "owner-pending";
    private static final String OWNER_B = "owner-b";
    private static final String REGULAR_USER = "regular-user";

    private final ObjectMapper mapper = new ObjectMapper()
            .findAndRegisterModules()
            .disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS);
    private final Instant now = Instant.parse("2026-11-27T07:00:00Z");

    private final PostMediaClient postMedia = mock(PostMediaClient.class);
    private final PostAccountClient accounts = mock(PostAccountClient.class);
    private final PostRelationshipClient relationships = mock(PostRelationshipClient.class);
    private final UserServiceClient userService = mock(UserServiceClient.class);
    private final FanpagePlaceAccessClient fanpagePlaceAccess = mock(FanpagePlaceAccessClient.class);
    @SuppressWarnings("unchecked")
    private final KafkaTemplate<String, Object> kafka = mock(KafkaTemplate.class);

    private JdbcTemplate adminJdbc;
    private JdbcTemplate jdbc;
    private String schema;
    private SessionFactory hibernate;
    private Session session;
    private MockMvc mvc;

    @BeforeEach
    void setup() throws Exception {
        String url = System.getenv("POST_TEST_POSTGRES_URL");
        String user = System.getenv().getOrDefault("POST_TEST_POSTGRES_USER", "postgres");
        String password = System.getenv().getOrDefault("POST_TEST_POSTGRES_PASSWORD", "");
        adminJdbc = new JdbcTemplate(new DriverManagerDataSource(url, user, password));
        schema = "pb37_post_" + UUID.randomUUID().toString().replace("-", "");
        adminJdbc.execute("create schema " + schema);
        Flyway.configure().dataSource(url, user, password).defaultSchema(schema).load().migrate();

        var dataSource = new DriverManagerDataSource(
                url + (url.contains("?") ? "&" : "?") + "currentSchema=" + schema, user, password);
        jdbc = new JdbcTemplate(dataSource);
        var txManager = new DataSourceTransactionManager(dataSource);
        Clock clock = Clock.fixed(now, ZoneOffset.UTC);

        jdbc.update("insert into places(id,name,primary_category_id,address,latitude,longitude) values "
                + "(?,'Cafe Chi Nhánh A','cafe','123 Nguyễn Huệ, Q1',10.774,106.703),"
                + "(?,'Cafe Chi Nhánh B','cafe','456 Lê Lợi, Q1',10.772,106.699)", PLACE_A, PLACE_B);

        when(accounts.get(anyString())).thenAnswer(call ->
                ApiResponse.success(new PostAccountClient.Account(call.getArgument(0), "ACTIVE")));
        when(kafka.send(anyString(), anyString(), any())).thenReturn(CompletableFuture.completedFuture(null));

        // Even though OWNER_B is personally friends with CUSTOMER, reading Place A as PAGE_B_OFFICIAL
        // must ignore personal friendship and hide CUSTOMER's identity on FRIENDS REVIEW!
        when(relationships.get(anyString(), anyString())).thenReturn(new PostRelationshipClient.Relationship(false, false));
        when(relationships.get(CUSTOMER, OWNER_B)).thenReturn(new PostRelationshipClient.Relationship(false, true));
        when(relationships.get(OWNER_B, CUSTOMER)).thenReturn(new PostRelationshipClient.Relationship(false, true));

        // Simulate verified fanpage-service grants for the 3 Fanpages.
        Map<String, String> officialPlaceByPage = Map.of(
                PAGE_A_OFFICIAL, PLACE_A,
                PAGE_B_OFFICIAL, PLACE_B
        );
        Map<String, Set<String>> managersByPage = Map.of(
                PAGE_A_OFFICIAL, Set.of(OWNER_A, ADMIN_A, EDITOR_A),
                PAGE_PENDING, Set.of(OWNER_PENDING),
                PAGE_B_OFFICIAL, Set.of(OWNER_B)
        );
        when(fanpagePlaceAccess.get(anyString(), anyString(), anyString())).thenAnswer(call -> {
            String pageId = call.getArgument(0);
            String placeId = call.getArgument(1);
            String actor = call.getArgument(2);
            boolean official = placeId.equals(officialPlaceByPage.get(pageId));
            boolean manager = managersByPage.getOrDefault(pageId, Set.of()).contains(actor);
            return new FanpagePlaceAccessClient.PlaceAccess(official, manager);
        });

        var linkedPostRepository = new PlaceLinkedPostRepository(jdbc, schema);
        var summaryRepository = new PlaceSummaryRepository(jdbc, schema);
        var fanpagePlaceRepository = new FanpagePlaceRepository(jdbc, schema);

        Constructor<PlaceLinkedPostService> linkedPostCtor = PlaceLinkedPostService.class.getDeclaredConstructor(
                PlaceLinkedPostRepository.class, PostMediaClient.class, PostAccountClient.class,
                PostRelationshipClient.class, ObjectMapper.class, Clock.class, PlaceSummaryRepository.class);
        linkedPostCtor.setAccessible(true);
        PlaceLinkedPostService linkedPostService = transactional(
                linkedPostCtor.newInstance(linkedPostRepository, postMedia, accounts, relationships, mapper, clock, summaryRepository),
                txManager);

        Constructor<ReviewEditService> reviewEditCtor = ReviewEditService.class.getDeclaredConstructor(
                PlaceLinkedPostRepository.class, TypedEditSupport.class, PlaceSummaryRepository.class, Clock.class);
        reviewEditCtor.setAccessible(true);
        ReviewEditService reviewEditService = transactional(
                reviewEditCtor.newInstance(linkedPostRepository,
                        new TypedEditSupport(linkedPostRepository, accounts, postMedia, mapper),
                        summaryRepository, clock),
                txManager);

        Constructor<FanpagePlaceService> fanpagePlaceCtor = FanpagePlaceService.class.getDeclaredConstructor(
                FanpagePlaceRepository.class, FanpagePlaceAccessClient.class, PostMediaClient.class,
                TransactionTemplate.class, ObjectMapper.class, Clock.class);
        fanpagePlaceCtor.setAccessible(true);
        FanpagePlaceService fanpagePlaceService = fanpagePlaceCtor.newInstance(
                fanpagePlaceRepository, fanpagePlaceAccess, postMedia, new TransactionTemplate(txManager), mapper, clock);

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
        ReflectionTestUtils.setField(postService, "fanpagePlaceAccess", fanpagePlaceAccess);
        ReflectionTestUtils.setField(postService, "fanpagePlaceRepository", fanpagePlaceRepository);

        var placeQueryService = transactional(new PlaceQueryService(new PlaceReadRepository(jdbc, schema)), txManager);

        mvc = MockMvcBuilders.standaloneSetup(
                        new PostController(postService, mapper, linkedPostService),
                        new PlaceController(placeQueryService, postService, mapper),
                        new FanpagePlaceController(fanpagePlaceService, placeQueryService),
                        new ReviewEditController(reviewEditService))
                .setControllerAdvice(new PostPayloadExceptionHandler(), new GlobalExceptionHandler())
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
    void ac1_onlyOfficialFanpageOfPlaceASeesFriendsReviewAuthorAndCanReply() throws Exception {
        String reviewId = createFriendsReviewAtPlaceA();
        createFriendsShareAtPlaceA();

        // 1. Official Fanpage of Place A (OWNER/ADMIN/EDITOR) sees FULL REVIEW FRIENDS author identity
        //    (and never sees FRIENDS SHARE, and interaction permissions stay false).
        for (String manager : List.of(OWNER_A, ADMIN_A, EDITOR_A)) {
            JsonNode posts = json(mvc.perform(get("/api/places/" + PLACE_A + "/posts")
                            .header("X-User-Id", manager).header("X-User-Roles", "USER")
                            .header("X-Fanpage-Id", PAGE_A_OFFICIAL))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.content.length()").value(1))
                    .andExpect(jsonPath("$.data.content[0].postId").value(reviewId))
                    .andExpect(jsonPath("$.data.content[0].accessMode").value("FULL"))
                    .andExpect(jsonPath("$.data.content[0].author.id").value(CUSTOMER))
                    .andExpect(jsonPath("$.data.content[0].permissions.canViewAuthor").value(true))
                    .andExpect(jsonPath("$.data.content[0].permissions.canReact").value(false))
                    .andExpect(jsonPath("$.data.content[0].permissions.canComment").value(false))
                    .andExpect(jsonPath("$.data.content[0].permissions.canRate").value(false))
                    .andReturn());
            assertThat(posts.path("data").path("content")).hasSize(1);
        }

        // 2. PENDING Fanpage sees REVIEW FRIENDS only anonymously (no author id).
        mvc.perform(get("/api/places/" + PLACE_A + "/posts")
                        .header("X-User-Id", OWNER_PENDING).header("X-User-Roles", "USER")
                        .header("X-Fanpage-Id", PAGE_PENDING))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content.length()").value(1))
                .andExpect(jsonPath("$.data.content[0].accessMode").value("ANONYMOUS_READ_ONLY"))
                .andExpect(jsonPath("$.data.content[0].author").doesNotExist())
                .andExpect(jsonPath("$.data.content[0].authorId").doesNotExist())
                .andExpect(jsonPath("$.data.content[0].authorDisplay").value("Người dùng ẩn danh"))
                .andExpect(jsonPath("$.data.content[0].permissions.canViewAuthor").value(false));

        // 3. Official Fanpage of Place B (even though OWNER_B is personally a Friend of CUSTOMER!)
        //    must ignore personal friendship in Fanpage context -> ANONYMOUS_READ_ONLY!
        mvc.perform(get("/api/places/" + PLACE_A + "/posts")
                        .header("X-User-Id", OWNER_B).header("X-User-Roles", "USER")
                        .header("X-Fanpage-Id", PAGE_B_OFFICIAL))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content.length()").value(1))
                .andExpect(jsonPath("$.data.content[0].accessMode").value("ANONYMOUS_READ_ONLY"))
                .andExpect(jsonPath("$.data.content[0].author").doesNotExist())
                .andExpect(jsonPath("$.data.content[0].authorId").doesNotExist());

        // 4. Non-manager claiming Official Fanpage A -> 403; Guest claiming Fanpage context -> 401.
        mvc.perform(get("/api/places/" + PLACE_A + "/posts")
                        .header("X-User-Id", REGULAR_USER).header("X-User-Roles", "USER")
                        .header("X-Fanpage-Id", PAGE_A_OFFICIAL))
                .andExpect(status().isForbidden());
        mvc.perform(get("/api/places/" + PLACE_A + "/posts")
                        .header("X-Fanpage-Id", PAGE_A_OFFICIAL))
                .andExpect(status().isUnauthorized());

        // 5. Unauthorized actors attempting to post Official Reply -> 403 / 400 and 0 rows stored.
        mvc.perform(put("/api/reviews/" + reviewId + "/fanpage-reply")
                        .header("X-User-Id", OWNER_PENDING).header("X-User-Roles", "USER")
                        .header("X-Fanpage-Id", PAGE_PENDING)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"content\":\"Reply từ trang chưa duyệt\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));

        mvc.perform(put("/api/reviews/" + reviewId + "/fanpage-reply")
                        .header("X-User-Id", OWNER_B).header("X-User-Roles", "USER")
                        .header("X-Fanpage-Id", PAGE_B_OFFICIAL)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"content\":\"Reply từ chi nhánh B\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));

        mvc.perform(put("/api/reviews/" + reviewId + "/fanpage-reply")
                        .header("X-User-Id", REGULAR_USER).header("X-User-Roles", "USER")
                        .header("X-Fanpage-Id", PAGE_A_OFFICIAL)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"content\":\"User thường giả mạo\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));

        // Manager acting without Fanpage context -> 400 FANPAGE_CONTEXT_REQUIRED.
        mvc.perform(put("/api/reviews/" + reviewId + "/fanpage-reply")
                        .header("X-User-Id", OWNER_A).header("X-User-Roles", "USER")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"content\":\"Thiếu X-Fanpage-Id\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("FANPAGE_CONTEXT_REQUIRED"));

        assertThat(jdbc.queryForObject("select count(*) from review_fanpage_replies", Integer.class)).isZero();

        // 6. Official Fanpage of Place A replies successfully (OWNER creates, ADMIN edits -> 1 row upserted).
        mvc.perform(put("/api/reviews/" + reviewId + "/fanpage-reply")
                        .header("X-User-Id", OWNER_A).header("X-User-Roles", "USER")
                        .header("X-Fanpage-Id", PAGE_A_OFFICIAL)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"content\":\"Cảm ơn bạn đã ghé Chi Nhánh A!\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.fanpageId").value(PAGE_A_OFFICIAL))
                .andExpect(jsonPath("$.data.content").value("Cảm ơn bạn đã ghé Chi Nhánh A!"))
                .andExpect(jsonPath("$.data.repliedBy").doesNotExist());

        mvc.perform(put("/api/reviews/" + reviewId + "/fanpage-reply")
                        .header("X-User-Id", ADMIN_A).header("X-User-Roles", "USER")
                        .header("X-Fanpage-Id", PAGE_A_OFFICIAL)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"content\":\"Cảm ơn bạn rất nhiều, hẹn gặp lại tại Chi Nhánh A!\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.fanpageId").value(PAGE_A_OFFICIAL))
                .andExpect(jsonPath("$.data.content").value("Cảm ơn bạn rất nhiều, hẹn gặp lại tại Chi Nhánh A!"));

        assertThat(jdbc.queryForObject("select count(*) from review_fanpage_replies where review_id=?", Integer.class, reviewId))
                .isEqualTo(1);

        // Stranger reading Place A anonymously still sees officialReply without manager identity or author identity.
        mvc.perform(get("/api/places/" + PLACE_A + "/posts")
                        .header("X-User-Id", REGULAR_USER).header("X-User-Roles", "USER"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content[0].accessMode").value("ANONYMOUS_READ_ONLY"))
                .andExpect(jsonPath("$.data.content[0].officialReply.fanpageId").value(PAGE_A_OFFICIAL))
                .andExpect(jsonPath("$.data.content[0].officialReply.content").value("Cảm ơn bạn rất nhiều, hẹn gặp lại tại Chi Nhánh A!"))
                .andExpect(jsonPath("$.data.content[0].officialReply.repliedBy").doesNotExist());
    }

    @Test
    void ac2_ownerManagerAndRegularUserCannotEditVisibilityOrDeleteCustomerReviewOrCanonicalPlace() throws Exception {
        String reviewId = createFriendsReviewAtPlaceA();

        // OWNER, ADMIN, EDITOR, and REGULAR_USER all fail to edit, change visibility, legacy-PUT, or delete customer's REVIEW.
        for (String actor : List.of(OWNER_A, ADMIN_A, EDITOR_A, REGULAR_USER)) {
            mvc.perform(patch("/api/reviews/" + reviewId)
                            .header("X-User-Id", actor).header("X-User-Roles", "USER")
                            .header("Idempotency-Key", "pb37-edit-" + actor)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"expectedVersion\":1,\"content\":\"Bị sửa trái phép\",\"authorScore\":5}"))
                    .andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));

            mvc.perform(put("/api/posts/" + reviewId)
                            .header("X-User-Id", actor).header("X-User-Roles", "USER")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"content\":\"Legacy PUT trái phép\"}"))
                    .andExpect(status().isForbidden());

            mvc.perform(patch("/api/posts/" + reviewId + "/visibility")
                            .header("X-User-Id", actor).header("X-User-Roles", "USER")
                            .header("Idempotency-Key", "pb37-vis-" + actor)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"expectedVersion\":1,\"visibility\":\"PUBLIC\"}"))
                    .andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));

            mvc.perform(delete("/api/posts/" + reviewId)
                            .header("X-User-Id", actor).header("X-User-Roles", "USER"))
                    .andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));
        }

        // Fanpage context cannot create a REVIEW either (PB-21 AC6).
        mvc.perform(post("/api/posts")
                        .header("X-User-Id", OWNER_A).header("X-User-Roles", "USER")
                        .header("X-Fanpage-Id", PAGE_A_OFFICIAL)
                        .header("Idempotency-Key", "pb37-fanpage-review")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"postType\":\"REVIEW\",\"visibility\":\"PUBLIC\",\"placeId\":\"" + PLACE_A
                                + "\",\"content\":\"Tự chấm 5 sao\",\"review\":{\"authorScore\":5}}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));

        // Official Fanpage can update self-declared info, but cannot overwrite canonical Place fields or ratings.
        mvc.perform(put("/api/places/" + PLACE_A + "/self-declared")
                        .header("X-User-Id", OWNER_A).header("X-User-Roles", "USER")
                        .header("X-Fanpage-Id", PAGE_A_OFFICIAL)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"openingHours\":[{\"day\":\"MON\",\"open\":\"08:00\",\"close\":\"22:00\"}],\"amenityIds\":[\"wifi\"]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.declared").value(true));

        mvc.perform(put("/api/places/" + PLACE_A + "/self-declared")
                        .header("X-User-Id", OWNER_A).header("X-User-Roles", "USER")
                        .header("X-Fanpage-Id", PAGE_A_OFFICIAL)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Đổi tên trái phép\",\"rating\":5}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("CANONICAL_FIELD_REQUIRES_ADMIN_REVIEW"));

        // Assert directly on PostgreSQL rows that customer's REVIEW and Place A canonical row are 100% untouched.
        Map<String, Object> reviewRow = jdbc.queryForMap(
                "select p.author_id, p.content, p.privacy, p.publish_status, p.version, r.author_score, r.edit_count "
                        + "from posts p join review_data r on r.post_id = p.id where p.id = ?", reviewId);
        assertThat(reviewRow)
                .containsEntry("author_id", CUSTOMER)
                .containsEntry("content", "Không gian yên tĩnh, cà phê rất ngon")
                .containsEntry("privacy", "FRIENDS")
                .containsEntry("publish_status", "PUBLISHED")
                .containsEntry("version", 1L)
                .containsEntry("author_score", 4)
                .containsEntry("edit_count", 0);

        Map<String, Object> placeRow = jdbc.queryForMap(
                "select name, address from places where id = ?", PLACE_A);
        assertThat(placeRow)
                .containsEntry("name", "Cafe Chi Nhánh A")
                .containsEntry("address", "123 Nguyễn Huệ, Q1");
    }

    private String createFriendsReviewAtPlaceA() throws Exception {
        JsonNode created = json(mvc.perform(post("/api/posts")
                        .header("X-User-Id", CUSTOMER).header("X-User-Roles", "USER")
                        .header("Idempotency-Key", "pb37-create-review-" + UUID.randomUUID())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "postType": "REVIEW",
                                  "visibility": "FRIENDS",
                                  "placeId": "%s",
                                  "content": "Không gian yên tĩnh, cà phê rất ngon",
                                  "review": {
                                    "authorScore": 4,
                                    "attributes": [
                                      {"attributeId": "drink-quality", "score": 5},
                                      {"attributeId": "quiet-space", "score": 4}
                                    ]
                                  }
                                }
                                """.formatted(PLACE_A)))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.data.publishStatus").value("PUBLISHED"))
                .andReturn());
        return created.path("data").path("postId").asText();
    }

    private void createFriendsShareAtPlaceA() throws Exception {
        mvc.perform(post("/api/posts")
                        .header("X-User-Id", CUSTOMER).header("X-User-Roles", "USER")
                        .header("Idempotency-Key", "pb37-create-share-" + UUID.randomUUID())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "postType": "SHARE",
                                  "visibility": "FRIENDS",
                                  "placeId": "%s",
                                  "content": "Check-in riêng tư cùng bạn bè"
                                }
                                """.formatted(PLACE_A)))
                .andExpect(status().isCreated());
    }

    private JsonNode json(MvcResult result) throws Exception {
        return mapper.readTree(result.getResponse().getContentAsString());
    }

    @SuppressWarnings("unchecked")
    private static <T> T transactional(T target, PlatformTransactionManager txManager) {
        var factory = new ProxyFactory(target);
        factory.setProxyTargetClass(true);
        factory.addAdvice(new TransactionInterceptor(txManager, new AnnotationTransactionAttributeSource()));
        return (T) factory.getProxy();
    }

    private static final class ClearSessionFilter extends OncePerRequestFilter {
        private final Session session;

        private ClearSessionFilter(Session session) {
            this.session = session;
        }

        @Override
        protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
                throws ServletException, IOException {
            session.clear();
            chain.doFilter(request, response);
        }
    }
}
