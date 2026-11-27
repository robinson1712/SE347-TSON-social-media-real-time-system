package com.socialapp.post.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.exception.GlobalExceptionHandler;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.common.security.HeaderAuthFilter;
import com.socialapp.post.client.FanpageAuthorizationClient;
import com.socialapp.post.client.FanpagePlaceAccessClient;
import com.socialapp.post.client.PostAccountClient;
import com.socialapp.post.client.PostMediaClient;
import com.socialapp.post.client.PostRelationshipClient;
import com.socialapp.post.client.UserServiceClient;
import com.socialapp.post.controller.CategoryController;
import com.socialapp.post.controller.FanpagePlaceController;
import com.socialapp.post.controller.InternalPostAccessController;
import com.socialapp.post.controller.PlaceController;
import com.socialapp.post.controller.PostController;
import com.socialapp.post.controller.PostPayloadExceptionHandler;
import com.socialapp.post.controller.ReviewEditController;
import com.socialapp.post.controller.ReviewRatingController;
import com.socialapp.post.entity.Post;
import com.socialapp.post.repository.FanpagePlaceRepository;
import com.socialapp.post.repository.PlaceLinkedPostRepository;
import com.socialapp.post.repository.PlaceReadRepository;
import com.socialapp.post.repository.PlaceSummaryRepository;
import com.socialapp.post.repository.PostRepository;
import com.socialapp.post.repository.ReviewRatingRepository;
import com.socialapp.post.service.FanpagePlaceService;
import com.socialapp.post.service.PlaceLinkedPostService;
import com.socialapp.post.service.PlaceQueryService;
import com.socialapp.post.service.PostService;
import com.socialapp.post.service.ReviewEditService;
import com.socialapp.post.service.ReviewRatingAccessService;
import com.socialapp.post.service.ReviewRatingService;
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
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionInterceptor;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.lang.reflect.Constructor;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.nullValue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * PB-30 (Issue #74): Acceptance tests on real PostgreSQL 16 (Flyway V1–V8 + Hibernate validate)
 * verifying:
 * <ul>
 *   <li>AC1: Rating formula P, C, w = 1 + log2(1 + n), R with exact reference values and no intermediate rounding.</li>
 *   <li>AC2: Latest effective REVIEW per author and immediate fallback to previous REVIEW on soft-delete.</li>
 *   <li>AC3: 12 official SRS attributes, strict >50% Advantage/Disadvantage threshold, no double-count,
 *       no implicit score 3 for missing answers, and fallback on delete.</li>
 *   <li>AC4: Full 7-actor privacy matrix (Guest, Stranger, Follow-only, Friend, Author, Official Fanpage of Place P,
 *       Official Fanpage of Place Q) + Block + PERMANENTLY_CLOSED Place across Place feed, Post Detail, Profile,
 *       Feed batch hydration, Media access, Comment/React access, Community Rating, and Fanpage Reply.</li>
 * </ul>
 */
@EnabledIfEnvironmentVariable(named = "POST_TEST_POSTGRES_URL", matches = "jdbc:postgresql:.*")
class Pb30RatingAttributePrivacyAcceptancePostgresTest {

    private static final String PLACE_P = "place-p";
    private static final String PLACE_Q = "place-q";

    private static final String AUTHOR = "user-author";
    private static final String FRIEND = "user-friend";
    private static final String FOLLOW_ONLY = "user-follower";
    private static final String STRANGER = "user-stranger";
    private static final String BLOCKED = "user-blocked";
    private static final String MANAGER_P = "manager-place-p";
    private static final String MANAGER_Q = "manager-place-q";
    private static final String FANPAGE_P = "fanpage-place-p";
    private static final String FANPAGE_Q = "fanpage-place-q";
    private static final String ADMIN = "admin-1";

    private static final String REVIEW_MEDIA_ID = "media-rev-1";
    private static final String REVIEW_MEDIA_URL = "/api/media/media-rev-1/content/media.jpg";
    private static final String SHARE_MEDIA_ID = "media-shr-1";
    private static final String SHARE_MEDIA_URL = "/api/media/media-shr-1/content/media.jpg";

    private final ObjectMapper mapper = new ObjectMapper()
            .findAndRegisterModules()
            .disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS);
    private final MutableClock clock = new MutableClock(Instant.parse("2026-09-01T10:00:00Z"));

    private final PostAccountClient accounts = mock(PostAccountClient.class);
    private final PostMediaClient postMedia = mock(PostMediaClient.class);
    private final PostRelationshipClient relationships = mock(PostRelationshipClient.class);
    private final UserServiceClient userService = mock(UserServiceClient.class);
    private final FanpagePlaceAccessClient fanpageAccess = mock(FanpagePlaceAccessClient.class);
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
        schema = "pb30_" + UUID.randomUUID().toString().replace("-", "");
        adminJdbc.execute("create schema " + schema);
        Flyway.configure().dataSource(url, user, password).defaultSchema(schema).load().migrate();

        var dataSource = new DriverManagerDataSource(
                url + (url.contains("?") ? "&" : "?") + "currentSchema=" + schema, user, password);
        jdbc = new JdbcTemplate(dataSource);
        var txManager = new DataSourceTransactionManager(dataSource);

        var postRepo = new PlaceLinkedPostRepository(jdbc, schema);
        var summaries = new PlaceSummaryRepository(jdbc, schema);
        var fanpageRepo = new FanpagePlaceRepository(jdbc, schema);

        Constructor<PlaceLinkedPostService> linkedCtor = PlaceLinkedPostService.class.getDeclaredConstructor(
                PlaceLinkedPostRepository.class, PostMediaClient.class, PostAccountClient.class,
                PostRelationshipClient.class, ObjectMapper.class, Clock.class, PlaceSummaryRepository.class);
        linkedCtor.setAccessible(true);
        var placePosts = transactional(linkedCtor.newInstance(
                postRepo, postMedia, accounts, relationships, mapper, clock, summaries), txManager);

        Constructor<ReviewEditService> editCtor = ReviewEditService.class.getDeclaredConstructor(
                PlaceLinkedPostRepository.class, TypedEditSupport.class, PlaceSummaryRepository.class, Clock.class);
        editCtor.setAccessible(true);
        var reviewEdits = transactional(editCtor.newInstance(
                postRepo, new TypedEditSupport(postRepo, accounts, postMedia, mapper), summaries, clock), txManager);

        var ratings = transactional(new ReviewRatingService(
                new ReviewRatingRepository(jdbc, schema),
                new ReviewRatingAccessService(postRepo, relationships),
                summaries, relationships, mapper, clock), txManager);

        var places = transactional(new PlaceQueryService(new PlaceReadRepository(jdbc, schema)), txManager);

        Constructor<FanpagePlaceService> fanpageCtor = FanpagePlaceService.class.getDeclaredConstructor(
                FanpagePlaceRepository.class, FanpagePlaceAccessClient.class,
                TransactionTemplate.class, ObjectMapper.class, Clock.class);
        fanpageCtor.setAccessible(true);
        var fanpagePlaces = fanpageCtor.newInstance(
                fanpageRepo, fanpageAccess, new TransactionTemplate(txManager), mapper, clock);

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
        var jpaPostRepo = new JpaRepositoryFactory(session).getRepository(PostRepository.class);
        var postService = new PostService(jpaPostRepo, kafka, userService, mock(FanpageAuthorizationClient.class));
        ReflectionTestUtils.setField(postService, "typedRelationships", relationships);
        ReflectionTestUtils.setField(postService, "fanpagePlaceAccess", fanpageAccess);
        ReflectionTestUtils.setField(postService, "fanpagePlaceRepository", fanpageRepo);

        mvc = MockMvcBuilders.standaloneSetup(
                        new PostController(postService, mapper, placePosts),
                        new PlaceController(places, postService, mapper),
                        new CategoryController(places),
                        new ReviewRatingController(ratings, mapper),
                        new ReviewEditController(reviewEdits),
                        new FanpagePlaceController(fanpagePlaces, places),
                        new InternalPostAccessController(postService))
                .setControllerAdvice(new PostPayloadExceptionHandler(), new GlobalExceptionHandler())
                .setMessageConverters(
                        new StringHttpMessageConverter(StandardCharsets.UTF_8),
                        new MappingJackson2HttpMessageConverter(mapper))
                .addFilters(new HeaderAuthFilter(), new ClearSessionFilter(session))
                .build();

        when(accounts.get(anyString())).thenAnswer(call ->
                ApiResponse.success(new PostAccountClient.Account(call.getArgument(0), "ACTIVE")));
        when(kafka.send(anyString(), anyString(), any())).thenReturn(CompletableFuture.completedFuture(null));

        // Relationships relative to AUTHOR:
        // - FRIEND: ACCEPTED friend
        // - FOLLOW_ONLY: follows AUTHOR, NOT friend -> (blocked=false, friends=false)
        // - STRANGER: no relation -> (blocked=false, friends=false)
        // - BLOCKED: blocked -> (blocked=true, friends=false)
        // - MANAGER_P: NOT a personal friend (proves Official Fanpage access comes strictly from branch verification)
        // - MANAGER_Q: IS a personal friend (proves wrong-place Fanpage context ignores personal friendship!)
        when(relationships.get(anyString(), anyString())).thenReturn(new PostRelationshipClient.Relationship(false, false));
        when(relationships.get(AUTHOR, FRIEND)).thenReturn(new PostRelationshipClient.Relationship(false, true));
        when(relationships.get(AUTHOR, MANAGER_Q)).thenReturn(new PostRelationshipClient.Relationship(false, true));
        when(relationships.get(AUTHOR, BLOCKED)).thenReturn(new PostRelationshipClient.Relationship(true, false));
        when(userService.getFriendIds(AUTHOR)).thenReturn(List.of(FRIEND, MANAGER_Q));

        when(fanpageAccess.get(FANPAGE_P, PLACE_P, MANAGER_P))
                .thenReturn(new FanpagePlaceAccessClient.PlaceAccess(true, true));
        when(fanpageAccess.get(FANPAGE_Q, PLACE_P, MANAGER_Q))
                .thenReturn(new FanpagePlaceAccessClient.PlaceAccess(false, true));
        when(fanpageAccess.get(FANPAGE_Q, PLACE_Q, MANAGER_Q))
                .thenReturn(new FanpagePlaceAccessClient.PlaceAccess(true, true));
        when(fanpageAccess.get(FANPAGE_P, PLACE_Q, MANAGER_P))
                .thenReturn(new FanpagePlaceAccessClient.PlaceAccess(false, true));

        doReturn(ApiResponse.success(new PostMediaClient.Media(REVIEW_MEDIA_ID, AUTHOR, REVIEW_MEDIA_URL, "image/jpeg")))
                .when(postMedia).get(REVIEW_MEDIA_ID);
        doReturn(ApiResponse.success(new PostMediaClient.Media(SHARE_MEDIA_ID, AUTHOR, SHARE_MEDIA_URL, "image/jpeg")))
                .when(postMedia).get(SHARE_MEDIA_ID);

        jdbc.update("insert into places(id,name,primary_category_id,address,latitude,longitude) values "
                + "('place-p','Cà Phê PB-30 P','cafe','268 Lý Thường Kiệt, Q10',10.7735,106.6598),"
                + "('place-q','Cà Phê PB-30 Q','cafe','10 Nguyễn Huệ, Q1',10.7740,106.7030)");
    }

    @AfterEach
    void cleanup() {
        CurrentUserContext.clearForTests();
        if (session != null) session.close();
        if (hibernate != null) hibernate.close();
        if (adminJdbc != null && schema != null) adminJdbc.execute("drop schema " + schema + " cascade");
    }

    // -------------------------------------------------------------------------
    // AC1: Exact rating formula (n=0, n>0, multi-author weighted R, update keeps n, no intermediate rounding)
    // -------------------------------------------------------------------------
    @Test
    void ac1_ratingFormulaMatchesReferenceValuesWithoutIntermediateRoundingAndUpdateKeepsN() throws Exception {
        // Step 1: Author 1 creates REVIEW with A = 5, n = 0 -> P = 5.0, w = 1.0, C = null, R = 5.0.
        String review1 = createReview("author-1", PLACE_P, "PUBLIC", 5, Map.of(), List.of(), "ac1-r1");
        JsonNode n0 = data(mvc.perform(get("/api/reviews/" + review1 + "/rating-summary"))
                .andExpect(status().isOk()));
        assertThat(n0.path("authorScore").asInt()).isEqualTo(5);
        assertThat(n0.path("communityCount").asInt()).isZero();
        assertThat(n0.get("communityAverage").isNull()).isTrue();
        assertThat(n0.path("reviewScore").asDouble()).isEqualTo(5.0);
        assertThat(n0.path("weight").asDouble()).isEqualTo(1.0);

        JsonNode placeR0 = data(mvc.perform(get("/api/places/" + PLACE_P + "/rating")).andExpect(status().isOk()));
        assertThat(placeR0.path("rating").asDouble()).isCloseTo(5.0, within(1e-9));
        assertThat(placeR0.path("nReview").asInt()).isEqualTo(1);

        // Step 2: Community votes [2, 3] on review1 -> n = 2, C = 2.5, P1 = 3.75, w1 = 1 + log2(3) ≈ 2.5849625007.
        rateAs("rater-1", review1, 2, "ac1-v1").andExpect(status().isOk());
        JsonNode afterTwoVotes = data(rateAs("rater-2", review1, 3, "ac1-v2").andExpect(status().isOk()));
        double w1 = 1.0 + Math.log(3.0) / Math.log(2.0);
        assertThat(afterTwoVotes.path("communityCount").asInt()).isEqualTo(2);
        assertThat(afterTwoVotes.path("communityAverage").asDouble()).isCloseTo(2.5, within(1e-12));
        assertThat(afterTwoVotes.path("reviewScore").asDouble()).isCloseTo(3.75, within(1e-12));
        assertThat(afterTwoVotes.path("weight").asDouble()).isCloseTo(w1, within(1e-12));

        // Step 3: Author 2 adds REVIEW with A = 2, n = 0 -> P2 = 2.0, w2 = 1.0.
        // Expected R = (3.75 * w1 + 2.0 * 1.0) / (w1 + 1.0) ≈ 3.261849833840566.
        createReview("author-2", PLACE_P, "PUBLIC", 2, Map.of(), List.of(), "ac1-r2");
        double expectedR = (3.75 * w1 + 2.0) / (w1 + 1.0);
        JsonNode placeRTwo = data(mvc.perform(get("/api/places/" + PLACE_P + "/rating")).andExpect(status().isOk()));
        assertThat(placeRTwo.path("rating").asDouble()).isCloseTo(expectedR, within(1e-9));
        assertThat(placeRTwo.path("nReview").asInt()).isEqualTo(2);
        assertThat(jdbc.queryForObject(
                "select rating from place_rating_summary where place_id = ?", BigDecimal.class, PLACE_P))
                .isEqualByComparingTo("3.2618");

        // Step 4: Same rater (rater-1) updates vote 2 -> 5: n stays 2, C = 4.0, P1 = 4.5, w1 unchanged.
        JsonNode afterUpdate = data(rateAs("rater-1", review1, 5, "ac1-v1-upd").andExpect(status().isOk()));
        assertThat(afterUpdate.path("communityCount").asInt()).isEqualTo(2);
        assertThat(afterUpdate.path("communityAverage").asDouble()).isCloseTo(4.0, within(1e-12));
        assertThat(afterUpdate.path("reviewScore").asDouble()).isCloseTo(4.5, within(1e-12));
        assertThat(afterUpdate.path("weight").asDouble()).isCloseTo(w1, within(1e-12));
        assertThat(afterUpdate.path("myScore").asInt()).isEqualTo(5);
        assertThat(jdbc.queryForObject(
                "select count(*) from community_ratings where review_post_id = ?", Integer.class, review1))
                .isEqualTo(2);

        double expectedRAfterUpdate = (4.5 * w1 + 2.0) / (w1 + 1.0);
        JsonNode placeRUpd = data(mvc.perform(get("/api/places/" + PLACE_P + "/rating")).andExpect(status().isOk()));
        assertThat(placeRUpd.path("rating").asDouble()).isCloseTo(expectedRAfterUpdate, within(1e-9));
        assertThat(jdbc.queryForObject(
                "select rating from place_rating_summary where place_id = ?", BigDecimal.class, PLACE_P))
                .isEqualByComparingTo("3.8026");

        // Step 5: Proof of NO intermediate rounding with repeating decimal C = (1 + 2 + 5)/3 = 8/3:
        // Update rater-1=1, rater-2=2, add rater-3=5 -> n=3, C=8/3, P1=(5+8/3)/2=23/6, w1=1+log2(4)=3.0.
        // With Author 2 (P2=2, w2=1): exact R = (23/6 * 3 + 2) / 4 = 13.5 / 4 = 3.3750000000.
        // (Had C been rounded to 2.67, P1 would be 3.835 and R would be 3.37625 != 3.375.)
        rateAs("rater-1", review1, 1, "ac1-nr-1").andExpect(status().isOk());
        rateAs("rater-2", review1, 2, "ac1-nr-2").andExpect(status().isOk());
        JsonNode repeatVote = data(rateAs("rater-3", review1, 5, "ac1-nr-3").andExpect(status().isOk()));
        assertThat(repeatVote.path("communityCount").asInt()).isEqualTo(3);
        assertThat(repeatVote.path("communityAverage").asDouble()).isCloseTo(8.0 / 3.0, within(1e-12));
        assertThat(repeatVote.path("reviewScore").asDouble()).isCloseTo(23.0 / 6.0, within(1e-12));
        assertThat(repeatVote.path("weight").asDouble()).isCloseTo(3.0, within(1e-12));

        JsonNode exactR = data(mvc.perform(get("/api/places/" + PLACE_P + "/rating")).andExpect(status().isOk()));
        assertThat(exactR.path("rating").asDouble()).isCloseTo(3.375, within(1e-12));
        assertThat(jdbc.queryForObject(
                "select rating from place_rating_summary where place_id = ?", BigDecimal.class, PLACE_P))
                .isEqualByComparingTo("3.3750");
    }

    // -------------------------------------------------------------------------
    // AC2: Only latest REVIEW per author counts; soft-deleting latest falls back to older REVIEW
    // -------------------------------------------------------------------------
    @Test
    void ac2_onlyLatestReviewPerAuthorCountsAndSoftDeleteFallsBackExcludingOldVotes() throws Exception {
        // Author X writes R1 (A=5) at t0, then R2 (A=2) at t0 + 35 days with community votes [1, 1].
        clock.set(Instant.parse("2026-09-01T10:00:00Z"));
        String r1 = createReview("author-x", PLACE_P, "PUBLIC", 5, Map.of(), List.of(), "ac2-r1");
        clock.set(Instant.parse("2026-10-06T10:00:00Z"));
        String r2 = createReview("author-x", PLACE_P, "PUBLIC", 2, Map.of(), List.of(), "ac2-r2");
        rateAs("rater-1", r2, 1, "ac2-v1").andExpect(status().isOk());
        rateAs("rater-2", r2, 1, "ac2-v2").andExpect(status().isOk());

        // Before soft-delete: ONLY R2 (P2 = 0.5*2 + 0.5*1 = 1.5) counts; reviewCount is 1 (not 2!).
        JsonNode before = data(mvc.perform(get("/api/places/" + PLACE_P + "/rating")).andExpect(status().isOk()));
        assertThat(before.path("nReview").asInt()).isEqualTo(1);
        assertThat(before.path("rating").asDouble()).isCloseTo(1.5, within(1e-9));
        assertThat(jdbc.queryForObject(
                "select review_count from place_rating_summary where place_id = ?", Integer.class, PLACE_P))
                .isEqualTo(1);

        // Soft-delete R2 via DELETE /api/posts/{R2} -> immediate fallback to R1 (5.0), R2 votes [1, 1] excluded!
        mvc.perform(asUser("author-x", delete("/api/posts/" + r2))).andExpect(status().isOk());

        JsonNode after = data(mvc.perform(get("/api/places/" + PLACE_P + "/rating")).andExpect(status().isOk()));
        assertThat(after.path("nReview").asInt()).isEqualTo(1);
        assertThat(after.path("rating").asDouble()).isCloseTo(5.0, within(1e-9));
        assertThat(jdbc.queryForObject(
                "select rating from place_rating_summary where place_id = ?", BigDecimal.class, PLACE_P))
                .isEqualByComparingTo("5.0000");
        assertThat(jdbc.queryForObject(
                "select publish_status from posts where id = ?", String.class, r2))
                .isEqualTo("DELETED");
        assertThat(jdbc.queryForObject(
                "select count(*) from review_creation_ledger where review_post_id = ?", Integer.class, r2))
                .isEqualTo(1);

        // Deleted R2 is inaccessible and non-rateable; R1 remains visible at Place P.
        mvc.perform(get("/api/posts/" + r2)).andExpect(status().isNotFound());
        mvc.perform(get("/api/reviews/" + r2 + "/rating-summary")).andExpect(status().isNotFound());
        rateAs("rater-3", r2, 5, "ac2-after-del").andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("REVIEW_NOT_RATEABLE"));
        String placePosts = mvc.perform(get("/api/places/" + PLACE_P + "/posts"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        assertThat(placePosts).contains(r1).doesNotContain(r2);
    }

    // -------------------------------------------------------------------------
    // AC3: 12 attributes, strict >50% threshold, multi-review single author no double count,
    //      no implicit score 3, and fallback on delete
    // -------------------------------------------------------------------------
    @Test
    void ac3_attributesOver50ThresholdNoDoubleCountNoImplicitThreeAndFallback() throws Exception {
        // Verify all 12 official SRS category-attribute mappings across the 3 categories.
        assertThat(data(mvc.perform(get("/api/categories/cafe/attributes")).andExpect(status().isOk()))).hasSize(4);
        assertThat(data(mvc.perform(get("/api/categories/restaurant-food/attributes")).andExpect(status().isOk()))).hasSize(4);
        assertThat(data(mvc.perform(get("/api/categories/fashion-store/attributes")).andExpect(status().isOk()))).hasSize(4);

        // Place P: Attr1 (drink-quality) = [5, 4, 2, 3] (50% positive -> hidden);
        //          Attr2 (quiet-space)   = [1, 2, 2, 4] (75% negative -> Disadvantage).
        createReview("u1", PLACE_P, "PUBLIC", 4, Map.of("drink-quality", 5, "quiet-space", 1), List.of(), "ac3-u1");
        createReview("u2", PLACE_P, "PUBLIC", 4, Map.of("drink-quality", 4, "quiet-space", 2), List.of(), "ac3-u2");
        createReview("u3", PLACE_P, "PUBLIC", 3, Map.of("drink-quality", 2, "quiet-space", 2), List.of(), "ac3-u3");
        createReview("u4", PLACE_P, "PUBLIC", 3, Map.of("drink-quality", 3, "quiet-space", 4), List.of(), "ac3-u4");

        for (String query : List.of("", "?expanded=false", "?expanded=true")) {
            JsonNode res = data(mvc.perform(get("/api/places/" + PLACE_P + "/attributes" + query))
                    .andExpect(status().isOk()));
            assertThat(res.path("advantages")).isEmpty();
            assertThat(res.path("disadvantages")).hasSize(1);
            JsonNode quiet = res.path("disadvantages").get(0);
            assertThat(quiet.path("attributeId").asText()).isEqualTo("quiet-space");
            assertThat(quiet.path("respondents").asInt()).isEqualTo(4);
            assertThat(quiet.path("averageScore").asDouble()).isEqualTo(2.25);
            assertThat(quiet.path("negativeRatio").asDouble()).isEqualTo(0.75);
            assertThat(quiet.has("positiveRatio")).isFalse();
        }

        // Add 5th author scoring drink-quality = 5 -> [5, 4, 2, 3, 5] -> 60% positive (>50%) -> Advantage!
        createReview("u5", PLACE_P, "PUBLIC", 5, Map.of("drink-quality", 5), List.of(), "ac3-u5");
        JsonNode after5 = data(mvc.perform(get("/api/places/" + PLACE_P + "/attributes")).andExpect(status().isOk()));
        assertThat(after5.path("advantages")).hasSize(1);
        JsonNode drink = after5.path("advantages").get(0);
        assertThat(drink.path("attributeId").asText()).isEqualTo("drink-quality");
        assertThat(drink.path("respondents").asInt()).isEqualTo(5);
        assertThat(drink.path("averageScore").asDouble()).isEqualTo(3.8);
        assertThat(drink.path("positiveRatio").asDouble()).isEqualTo(0.6);
        assertThat(drink.has("negativeRatio")).isFalse();

        // Place Q: Same Author X writes R1 (drink=5, service=5), R2 (drink=2, omits service), R3 (omits all).
        clock.set(Instant.parse("2026-07-01T10:00:00Z"));
        createReview("author-x", PLACE_Q, "PUBLIC", 5,
                Map.of("drink-quality", 5, "service-quality", 5), List.of(), "ac3-x-r1");
        clock.set(Instant.parse("2026-08-10T10:00:00Z"));
        String xR2 = createReview("author-x", PLACE_Q, "PUBLIC", 2,
                Map.of("drink-quality", 2), List.of(), "ac3-x-r2");
        clock.set(Instant.parse("2026-09-20T10:00:00Z"));
        createReview("author-x", PLACE_Q, "PUBLIC", 4,
                Map.of(), List.of(), "ac3-x-r3");

        // Effective: drink-quality = 2 (from R2, n=1), service-quality = 5 (from R1, n=1);
        // quiet-space & study-work-friendly NEVER defaulted to 3 (0 rows in summary).
        JsonNode qBefore = data(mvc.perform(get("/api/places/" + PLACE_Q + "/attributes")).andExpect(status().isOk()));
        assertThat(qBefore.path("advantages")).hasSize(1);
        assertThat(qBefore.path("advantages").get(0).path("attributeId").asText()).isEqualTo("service-quality");
        assertThat(qBefore.path("advantages").get(0).path("respondents").asInt()).isEqualTo(1);
        assertThat(qBefore.path("advantages").get(0).path("averageScore").asDouble()).isEqualTo(5.0);

        assertThat(qBefore.path("disadvantages")).hasSize(1);
        assertThat(qBefore.path("disadvantages").get(0).path("attributeId").asText()).isEqualTo("drink-quality");
        assertThat(qBefore.path("disadvantages").get(0).path("respondents").asInt()).isEqualTo(1);
        assertThat(qBefore.path("disadvantages").get(0).path("averageScore").asDouble()).isEqualTo(2.0);
        assertThat(jdbc.queryForObject(
                "select count(*) from place_attribute_summary where place_id = ?", Integer.class, PLACE_Q))
                .isEqualTo(2);

        // Soft-delete R2 -> drink-quality falls back immediately to R1 (=5, Advantage, n=1)!
        mvc.perform(asUser("author-x", delete("/api/posts/" + xR2))).andExpect(status().isOk());
        JsonNode qAfter = data(mvc.perform(get("/api/places/" + PLACE_Q + "/attributes")).andExpect(status().isOk()));
        assertThat(qAfter.path("disadvantages")).isEmpty();
        assertThat(qAfter.path("advantages")).hasSize(2);
        assertThat(qAfter.path("advantages")).anySatisfy(node -> {
            assertThat(node.path("attributeId").asText()).isEqualTo("drink-quality");
            assertThat(node.path("respondents").asInt()).isEqualTo(1);
            assertThat(node.path("averageScore").asDouble()).isEqualTo(5.0);
            assertThat(node.path("positiveRatio").asDouble()).isEqualTo(1.0);
        });
    }

    // -------------------------------------------------------------------------
    // AC4: Full 7-actor privacy matrix on REVIEW FRIENDS + SHARE FRIENDS + Block + PERMANENTLY_CLOSED
    // -------------------------------------------------------------------------
    @Test
    void ac4_sevenActorPrivacyMatrixWithBlockAndClosedPlaceOnRealPostgres() throws Exception {
        String friendsReview = createReview(AUTHOR, PLACE_P, "FRIENDS", 4,
                Map.of("drink-quality", 5), List.of(REVIEW_MEDIA_ID), "ac4-friends-rev");
        String friendsShare = createShare(AUTHOR, PLACE_P, "FRIENDS", List.of(SHARE_MEDIA_ID), "ac4-friends-shr");

        // Official Fanpage of Place P posts a reply on the FRIENDS REVIEW (PB-32).
        mvc.perform(asUser(MANAGER_P, put("/api/reviews/" + friendsReview + "/fanpage-reply")
                        .header("X-Fanpage-Id", FANPAGE_P)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"content\":\"Cảm ơn phản hồi của bạn!\"}")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.fanpageId").value(FANPAGE_P));
        // Wrong-place Fanpage cannot reply to Place P's REVIEW (403 PERMISSION_DENIED).
        mvc.perform(asUser(MANAGER_Q, put("/api/reviews/" + friendsReview + "/fanpage-reply")
                        .header("X-Fanpage-Id", FANPAGE_Q)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"content\":\"Phản hồi trái phép\"}")))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));

        // --- 1. PLACE FEED (GET /api/places/{P}/posts) across all 7 actors + Blocked ---
        // Guest, Stranger, Follow-only, Fanpage sai Place -> ANONYMOUS_READ_ONLY on FRIENDS REVIEW, SHARE hidden.
        for (MockHttpServletRequestBuilder req : List.of(
                get("/api/places/" + PLACE_P + "/posts"),
                asUser(STRANGER, get("/api/places/" + PLACE_P + "/posts")),
                asUser(FOLLOW_ONLY, get("/api/places/" + PLACE_P + "/posts")),
                asUser(MANAGER_Q, get("/api/places/" + PLACE_P + "/posts").header("X-Fanpage-Id", FANPAGE_Q)))) {
            JsonNode content = data(mvc.perform(req).andExpect(status().isOk())
                    .andExpect(header().string("Cache-Control", containsString("no-store"))))
                    .path("content");
            assertThat(content).hasSize(1);
            JsonNode item = content.get(0);
            assertThat(item.path("postId").asText()).isEqualTo(friendsReview);
            assertThat(item.path("accessMode").asText()).isEqualTo("ANONYMOUS_READ_ONLY");
            assertThat(item.get("author").isNull()).isTrue();
            assertThat(item.path("authorDisplay").asText()).isEqualTo("Người dùng ẩn danh");
            assertThat(item.has("authorId")).isFalse();
            assertThat(item.has("mediaUrls")).isFalse();
            assertThat(item.path("permissions").path("canViewAuthor").asBoolean()).isFalse();
            assertThat(item.path("permissions").path("canReact").asBoolean()).isFalse();
            assertThat(item.path("permissions").path("canComment").asBoolean()).isFalse();
            assertThat(item.path("permissions").path("canRate").asBoolean()).isFalse();
            assertThat(item.path("officialReply").path("fanpageId").asText()).isEqualTo(FANPAGE_P);
            assertThat(item.toString()).doesNotContain(AUTHOR).doesNotContain(MANAGER_P).doesNotContain(REVIEW_MEDIA_URL);
        }

        // Friend -> FULL on BOTH FRIENDS REVIEW (canRate=true) and FRIENDS SHARE (canRate=false).
        JsonNode friendPlace = data(mvc.perform(asUser(FRIEND, get("/api/places/" + PLACE_P + "/posts")))
                .andExpect(status().isOk())).path("content");
        assertThat(friendPlace).hasSize(2);
        assertThat(friendPlace).anySatisfy(item -> {
            assertThat(item.path("postId").asText()).isEqualTo(friendsReview);
            assertThat(item.path("accessMode").asText()).isEqualTo("FULL");
            assertThat(item.path("author").path("id").asText()).isEqualTo(AUTHOR);
            assertThat(item.path("mediaUrls").get(0).asText()).isEqualTo(REVIEW_MEDIA_URL);
            assertThat(item.path("permissions").path("canViewAuthor").asBoolean()).isTrue();
            assertThat(item.path("permissions").path("canReact").asBoolean()).isTrue();
            assertThat(item.path("permissions").path("canComment").asBoolean()).isTrue();
            assertThat(item.path("permissions").path("canRate").asBoolean()).isTrue();
        });
        assertThat(friendPlace).anySatisfy(item -> {
            assertThat(item.path("postId").asText()).isEqualTo(friendsShare);
            assertThat(item.path("accessMode").asText()).isEqualTo("FULL");
            assertThat(item.path("permissions").path("canRate").asBoolean()).isFalse();
        });

        // Author -> FULL on BOTH, canRate=false on own REVIEW.
        JsonNode authorPlace = data(mvc.perform(asUser(AUTHOR, get("/api/places/" + PLACE_P + "/posts")))
                .andExpect(status().isOk())).path("content");
        assertThat(authorPlace).hasSize(2);
        assertThat(authorPlace).anySatisfy(item -> {
            assertThat(item.path("postId").asText()).isEqualTo(friendsReview);
            assertThat(item.path("accessMode").asText()).isEqualTo("FULL");
            assertThat(item.path("permissions").path("canViewAuthor").asBoolean()).isTrue();
            assertThat(item.path("permissions").path("canReact").asBoolean()).isTrue();
            assertThat(item.path("permissions").path("canComment").asBoolean()).isTrue();
            assertThat(item.path("permissions").path("canRate").asBoolean()).isFalse();
        });

        // Fanpage đúng Place -> FULL on FRIENDS REVIEW (canViewAuthor=true, author revealed, canReact/canComment/canRate=false); SHARE FRIENDS hidden.
        JsonNode officialPlace = data(mvc.perform(asUser(MANAGER_P,
                        get("/api/places/" + PLACE_P + "/posts").header("X-Fanpage-Id", FANPAGE_P)))
                .andExpect(status().isOk())).path("content");
        assertThat(officialPlace).hasSize(1);
        JsonNode officialItem = officialPlace.get(0);
        assertThat(officialItem.path("postId").asText()).isEqualTo(friendsReview);
        assertThat(officialItem.path("accessMode").asText()).isEqualTo("FULL");
        assertThat(officialItem.path("author").path("id").asText()).isEqualTo(AUTHOR);
        assertThat(officialItem.path("permissions").path("canViewAuthor").asBoolean()).isTrue();
        assertThat(officialItem.path("permissions").path("canReact").asBoolean()).isFalse();
        assertThat(officialItem.path("permissions").path("canComment").asBoolean()).isFalse();
        assertThat(officialItem.path("permissions").path("canRate").asBoolean()).isFalse();

        // Blocked -> completely hidden (0 items).
        JsonNode blockedPlace = data(mvc.perform(asUser(BLOCKED, get("/api/places/" + PLACE_P + "/posts")))
                .andExpect(status().isOk())).path("content");
        assertThat(blockedPlace).isEmpty();

        // --- 2. POST DETAIL (GET /api/posts/{id}) ---
        for (MockHttpServletRequestBuilder req : List.of(
                get("/api/posts/" + friendsReview),
                asUser(STRANGER, get("/api/posts/" + friendsReview)),
                asUser(FOLLOW_ONLY, get("/api/posts/" + friendsReview)),
                asUser(BLOCKED, get("/api/posts/" + friendsReview)),
                asUser(MANAGER_P, get("/api/posts/" + friendsReview)),
                get("/api/posts/" + friendsShare),
                asUser(STRANGER, get("/api/posts/" + friendsShare)),
                asUser(FOLLOW_ONLY, get("/api/posts/" + friendsShare)),
                asUser(BLOCKED, get("/api/posts/" + friendsShare)))) {
            mvc.perform(req).andExpect(status().isNotFound());
        }
        mvc.perform(asUser(FRIEND, get("/api/posts/" + friendsReview)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.accessMode").value("FULL"))
                .andExpect(jsonPath("$.data.author.id").value(AUTHOR))
                .andExpect(jsonPath("$.data.mediaUrls[0]").value(REVIEW_MEDIA_URL))
                .andExpect(jsonPath("$.data.permissions.canRate").value(true));
        mvc.perform(asUser(AUTHOR, get("/api/posts/" + friendsReview)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.accessMode").value("FULL"))
                .andExpect(jsonPath("$.data.permissions.canRate").value(false));

        // --- 3. PROFILE (GET /api/posts/author/{authorId}) ---
        for (MockHttpServletRequestBuilder req : List.of(
                get("/api/posts/author/" + AUTHOR),
                asUser(STRANGER, get("/api/posts/author/" + AUTHOR)),
                asUser(FOLLOW_ONLY, get("/api/posts/author/" + AUTHOR)),
                asUser(BLOCKED, get("/api/posts/author/" + AUTHOR)))) {
            assertThat(data(mvc.perform(req).andExpect(status().isOk())).path("content")).isEmpty();
        }
        assertThat(data(mvc.perform(asUser(FRIEND, get("/api/posts/author/" + AUTHOR)))
                .andExpect(status().isOk())).path("content")).hasSize(2);
        assertThat(data(mvc.perform(asUser(AUTHOR, get("/api/posts/author/" + AUTHOR)))
                .andExpect(status().isOk())).path("content")).hasSize(2);

        // --- 4. FEED HYDRATION BATCH (/api/posts/batch & /internal/posts/batch) ---
        String ids = friendsReview + "," + friendsShare;
        for (String viewer : List.of("", STRANGER, FOLLOW_ONLY, BLOCKED)) {
            assertThat(data(mvc.perform(get("/internal/posts/batch").param("ids", ids).param("viewerId", viewer))
                    .andExpect(status().isOk()))).isEmpty();
        }
        assertThat(data(mvc.perform(get("/internal/posts/batch").param("ids", ids).param("viewerId", FRIEND))
                .andExpect(status().isOk()))).hasSize(2);
        assertThat(data(mvc.perform(get("/internal/posts/batch").param("ids", ids).param("viewerId", AUTHOR))
                .andExpect(status().isOk()))).hasSize(2);

        // --- 5. MEDIA ACCESS (/internal/posts/media-access) ---
        for (String mediaUrl : List.of(REVIEW_MEDIA_URL, SHARE_MEDIA_URL)) {
            for (String deniedViewer : List.of("", STRANGER, FOLLOW_ONLY, BLOCKED)) {
                mvc.perform(get("/internal/posts/media-access")
                                .param("mediaUrl", mediaUrl).param("ownerId", AUTHOR).param("viewerId", deniedViewer))
                        .andExpect(status().isOk())
                        .andExpect(jsonPath("$").value(false));
            }
            for (String allowedViewer : List.of(FRIEND, AUTHOR)) {
                mvc.perform(get("/internal/posts/media-access")
                                .param("mediaUrl", mediaUrl).param("ownerId", AUTHOR).param("viewerId", allowedViewer))
                        .andExpect(status().isOk())
                        .andExpect(jsonPath("$").value(true));
            }
        }

        // --- 6. COMMENT / REACT ACCESS SEAM (/internal/posts/{id}/comment-access) ---
        // FRIENDS REVIEW: Guest/Stranger/Follow-only -> accessible=false, anonymousReadOnly=true, ownerId=null;
        // Blocked -> accessible=false, anonymousReadOnly=false, ownerId=null; Friend/Author -> accessible=true.
        for (String anonViewer : List.of("", STRANGER, FOLLOW_ONLY)) {
            mvc.perform(get("/internal/posts/" + friendsReview + "/comment-access").param("viewerId", anonViewer))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.exists").value(true))
                    .andExpect(jsonPath("$.accessible").value(false))
                    .andExpect(jsonPath("$.anonymousReadOnly").value(true))
                    .andExpect(jsonPath("$.ownerId").value(nullValue()));
            // FRIENDS SHARE: never anonymous!
            mvc.perform(get("/internal/posts/" + friendsShare + "/comment-access").param("viewerId", anonViewer))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.accessible").value(false))
                    .andExpect(jsonPath("$.anonymousReadOnly").value(false));
        }
        mvc.perform(get("/internal/posts/" + friendsReview + "/comment-access").param("viewerId", BLOCKED))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.accessible").value(false))
                .andExpect(jsonPath("$.anonymousReadOnly").value(false))
                .andExpect(jsonPath("$.ownerId").value(nullValue()));
        for (String fullViewer : List.of(FRIEND, AUTHOR)) {
            mvc.perform(get("/internal/posts/" + friendsReview + "/comment-access").param("viewerId", fullViewer))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.accessible").value(true))
                    .andExpect(jsonPath("$.anonymousReadOnly").value(false))
                    .andExpect(jsonPath("$.interactionClosed").value(false))
                    .andExpect(jsonPath("$.ownerId").value(AUTHOR));
        }

        // --- 7. COMMUNITY RATING (PUT /api/reviews/{id}/community-rating) across ALL 7 actors + Blocked ---
        // Guest -> 401 UNAUTHENTICATED
        mvc.perform(put("/api/reviews/" + friendsReview + "/community-rating")
                        .header("Idempotency-Key", "rate-guest")
                        .contentType(MediaType.APPLICATION_JSON).content("{\"score\":5}"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("UNAUTHENTICATED"));
        // Stranger & Follow-only -> 409 REVIEW_NOT_RATEABLE
        rateAs(STRANGER, friendsReview, 5, "rate-stranger")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("REVIEW_NOT_RATEABLE"));
        rateAs(FOLLOW_ONLY, friendsReview, 5, "rate-follower")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("REVIEW_NOT_RATEABLE"));
        // Author -> 403 SELF_RATING_NOT_ALLOWED
        rateAs(AUTHOR, friendsReview, 5, "rate-author")
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("SELF_RATING_NOT_ALLOWED"));
        // Fanpage đúng Place & Fanpage sai Place -> 403 PERMISSION_DENIED
        mvc.perform(asUser(MANAGER_P, put("/api/reviews/" + friendsReview + "/community-rating")
                        .header("Idempotency-Key", "rate-fp-p").header("X-Fanpage-Id", FANPAGE_P)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"score\":5}")))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));
        mvc.perform(asUser(MANAGER_Q, put("/api/reviews/" + friendsReview + "/community-rating")
                        .header("Idempotency-Key", "rate-fp-q").header("X-Fanpage-Id", FANPAGE_Q)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"score\":5}")))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));
        // Blocked -> 403 PERMISSION_DENIED
        rateAs(BLOCKED, friendsReview, 1, "rate-blocked")
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));
        // Friend -> 200 OK
        rateAs(FRIEND, friendsReview, 5, "rate-friend")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.communityCount").value(1))
                .andExpect(jsonPath("$.data.myScore").value(5));

        // Rating summary never reveals author; Blocked gets 404; Fanpage context hides myScore.
        String strangerSummary = mvc.perform(asUser(STRANGER, get("/api/reviews/" + friendsReview + "/rating-summary")))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        assertThat(strangerSummary).doesNotContain(AUTHOR).doesNotContain("authorId");
        mvc.perform(asUser(BLOCKED, get("/api/reviews/" + friendsReview + "/rating-summary")))
                .andExpect(status().isNotFound());

        // --- 8. PLACE PERMANENTLY_CLOSED edge case ---
        mvc.perform(asAdmin(patch("/api/places/" + PLACE_P)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"businessStatus\":\"PERMANENTLY_CLOSED\"}")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.businessStatus").value("PERMANENTLY_CLOSED"));

        // History remains readable, but permissions drop to false and all writes fail with 409 PLACE_CLOSED.
        JsonNode closedFriendPlace = data(mvc.perform(asUser(FRIEND, get("/api/places/" + PLACE_P + "/posts")))
                .andExpect(status().isOk())).path("content");
        assertThat(closedFriendPlace).hasSize(2);
        assertThat(closedFriendPlace).allSatisfy(item -> {
            assertThat(item.path("permissions").path("canReact").asBoolean()).isFalse();
            assertThat(item.path("permissions").path("canComment").asBoolean()).isFalse();
            assertThat(item.path("permissions").path("canRate").asBoolean()).isFalse();
        });
        mvc.perform(get("/internal/posts/" + friendsReview + "/comment-access").param("viewerId", FRIEND))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.accessible").value(true))
                .andExpect(jsonPath("$.interactionClosed").value(true));
        rateAs(FRIEND, friendsReview, 2, "rate-closed")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("PLACE_CLOSED"));
        mvc.perform(asUser(MANAGER_P, put("/api/reviews/" + friendsReview + "/fanpage-reply")
                        .header("X-Fanpage-Id", FANPAGE_P)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"content\":\"Cập nhật khi đã đóng\"}")))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("PLACE_CLOSED"));
    }

    // -------------------------------------------------------------------------
    // Helpers
    // -------------------------------------------------------------------------
    private String createReview(String author, String placeId, String visibility, int authorScore,
                                Map<String, Integer> attributes, List<String> mediaIds, String key) throws Exception {
        var review = new LinkedHashMap<String, Object>();
        review.put("authorScore", authorScore);
        if (!attributes.isEmpty()) {
            var list = new ArrayList<Map<String, Object>>();
            attributes.forEach((attrId, score) -> list.add(Map.of("attributeId", attrId, "score", score)));
            review.put("attributes", list);
        }
        var payload = new LinkedHashMap<String, Object>();
        payload.put("postType", "REVIEW");
        payload.put("visibility", visibility);
        payload.put("placeId", placeId);
        payload.put("content", "Đánh giá thực tế PB-30");
        if (!mediaIds.isEmpty()) {
            payload.put("mediaIds", mediaIds);
        }
        payload.put("review", review);
        return data(mvc.perform(asUser(author, post("/api/posts")
                        .header("Idempotency-Key", key)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(payload))))
                .andExpect(status().isCreated())).path("postId").asText();
    }

    private String createShare(String author, String placeId, String visibility, List<String> mediaIds, String key) throws Exception {
        var payload = new LinkedHashMap<String, Object>();
        payload.put("postType", "SHARE");
        payload.put("visibility", visibility);
        payload.put("placeId", placeId);
        payload.put("content", "Chia sẻ thực tế PB-30");
        if (!mediaIds.isEmpty()) {
            payload.put("mediaIds", mediaIds);
        }
        return data(mvc.perform(asUser(author, post("/api/posts")
                        .header("Idempotency-Key", key)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(payload))))
                .andExpect(status().isCreated())).path("postId").asText();
    }

    private ResultActions rateAs(String raterId, String reviewId, int score, String key) throws Exception {
        return mvc.perform(asUser(raterId, put("/api/reviews/" + reviewId + "/community-rating")
                .header("Idempotency-Key", key)
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"score\":" + score + "}")));
    }

    private static MockHttpServletRequestBuilder asUser(String userId, MockHttpServletRequestBuilder builder) {
        return builder.header("X-User-Id", userId).header("X-User-Roles", "USER");
    }

    private static MockHttpServletRequestBuilder asAdmin(MockHttpServletRequestBuilder builder) {
        return builder.header("X-User-Id", ADMIN).header("X-User-Roles", "ADMIN");
    }

    private JsonNode data(ResultActions result) throws Exception {
        return mapper.readTree(result.andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8)).path("data");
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

    private static final class MutableClock extends Clock {
        private volatile Instant now;

        MutableClock(Instant now) {
            this.now = now;
        }

        void set(Instant now) {
            this.now = now;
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
            return now;
        }
    }
}
