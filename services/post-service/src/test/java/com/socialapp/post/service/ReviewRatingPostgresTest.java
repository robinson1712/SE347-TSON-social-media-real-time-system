package com.socialapp.post.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.exception.GlobalExceptionHandler;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.post.client.FanpageAuthorizationClient;
import com.socialapp.post.client.PostAccountClient;
import com.socialapp.post.client.PostMediaClient;
import com.socialapp.post.client.PostRelationshipClient;
import com.socialapp.post.client.UserServiceClient;
import com.socialapp.post.controller.PlaceController;
import com.socialapp.post.controller.PostController;
import com.socialapp.post.controller.PostPayloadExceptionHandler;
import com.socialapp.post.controller.ReviewRatingController;
import com.socialapp.post.entity.Post;
import com.socialapp.post.repository.PlaceLinkedPostRepository;
import com.socialapp.post.repository.PlaceReadRepository;
import com.socialapp.post.repository.PlaceSummaryRepository;
import com.socialapp.post.repository.PostRepository;
import com.socialapp.post.repository.ReviewRatingRepository;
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
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionInterceptor;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;
import static org.hamcrest.Matchers.closeTo;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.nullValue;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * PB-21: REVIEW score P = 50% A + 50% C, weight w = 1 + log2(1 + n) and Place rating R,
 * exercised through the community-rating, rating-summary, Post and Place APIs on real PostgreSQL.
 */
@EnabledIfEnvironmentVariable(named = "POST_TEST_POSTGRES_URL", matches = "jdbc:postgresql:.*")
class ReviewRatingPostgresTest {
    private static final double LOG2_3 = Math.log(3) / Math.log(2);

    private final ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
    private final PostAccountClient accounts = mock(PostAccountClient.class);
    private final PostRelationshipClient relationships = mock(PostRelationshipClient.class);
    private final MutableClock clock = new MutableClock(Instant.parse("2026-11-20T03:00:00Z"));

    private JdbcTemplate adminJdbc;
    private JdbcTemplate jdbc;
    private String schema;
    private SessionFactory hibernate;
    private Session session;
    private MockMvc mvc;

    @BeforeEach
    void setup() {
        String url = System.getenv("POST_TEST_POSTGRES_URL");
        String user = System.getenv().getOrDefault("POST_TEST_POSTGRES_USER", "postgres");
        String password = System.getenv().getOrDefault("POST_TEST_POSTGRES_PASSWORD", "");
        adminJdbc = new JdbcTemplate(new DriverManagerDataSource(url, user, password));
        schema = "pb21_" + UUID.randomUUID().toString().replace("-", "");
        adminJdbc.execute("create schema " + schema);
        Flyway.configure().dataSource(url, user, password).defaultSchema(schema).load().migrate();
        var dataSource = new DriverManagerDataSource(
                url + (url.contains("?") ? "&" : "?") + "currentSchema=" + schema, user, password);
        jdbc = new JdbcTemplate(dataSource);
        var tx = new TransactionInterceptor(new DataSourceTransactionManager(dataSource),
                new AnnotationTransactionAttributeSource());

        var postRepo = new PlaceLinkedPostRepository(jdbc, schema);
        var summaries = new PlaceSummaryRepository(jdbc, schema);
        var placePosts = proxy(new PlaceLinkedPostService(postRepo, mock(PostMediaClient.class),
                accounts, relationships, mapper, clock, summaries), tx);
        var ratings = proxy(new ReviewRatingService(new ReviewRatingRepository(jdbc, schema),
                new ReviewRatingAccessService(postRepo, relationships), summaries, relationships, mapper, clock), tx);
        var places = proxy(new PlaceQueryService(new PlaceReadRepository(jdbc, schema)), tx);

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
        @SuppressWarnings("unchecked")
        KafkaTemplate<String, Object> kafka = mock(KafkaTemplate.class);
        var postService = new PostService(new JpaRepositoryFactory(session).getRepository(PostRepository.class),
                kafka, mock(UserServiceClient.class), mock(FanpageAuthorizationClient.class));
        ReflectionTestUtils.setField(postService, "typedRelationships", relationships);

        mvc = MockMvcBuilders.standaloneSetup(
                        new PostController(postService, mapper, placePosts),
                        new PlaceController(places, postService, mapper),
                        new ReviewRatingController(ratings, mapper))
                .setControllerAdvice(new PostPayloadExceptionHandler(), new GlobalExceptionHandler())
                .addFilters(new ClearSessionFilter(session))
                .build();

        when(accounts.get(anyString())).thenAnswer(call ->
                ApiResponse.success(new PostAccountClient.Account(call.getArgument(0), "ACTIVE")));
        when(relationships.get(anyString(), anyString())).thenReturn(new PostRelationshipClient.Relationship(false, false));
        when(relationships.get("yen", "yen-friend")).thenReturn(new PostRelationshipClient.Relationship(false, true));
        when(relationships.get("yen", "blocked")).thenReturn(new PostRelationshipClient.Relationship(true, false));

        jdbc.update("insert into places(id,name,primary_category_id,address,latitude,longitude) "
                + "values ('place-p','Quán P','cafe','1 Lê Lợi',10.7,106.6), ('place-q','Quán Q','cafe','2 Lê Lợi',10.7,106.6)");
        jdbc.update("insert into place_proposals(id,proposer_id,name,primary_category_id) values ('proposal-1','yen','Quán mới','cafe')");
    }

    @AfterEach
    void cleanup() {
        CurrentUserContext.clearForTests();
        if (session != null) session.close();
        if (hibernate != null) hibernate.close();
        if (adminJdbc != null && schema != null) adminJdbc.execute("drop schema " + schema + " cascade");
    }

    // AC1: A=4, n=0 -> P=4, w=1, communityAverage=null.
    @Test
    void ac1AuthorScoreOnlyWhenNoCommunityVotes() throws Exception {
        String review = review("yen", "place-p", "PUBLIC", 4, "ac1");
        actor("stranger");
        mvc.perform(get("/api/reviews/" + review + "/rating-summary")).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", containsString("no-store")))
                .andExpect(jsonPath("$.data.authorScore").value(4))
                .andExpect(jsonPath("$.data.communityCount").value(0))
                .andExpect(jsonPath("$.data.communityAverage").value(nullValue()))
                .andExpect(jsonPath("$.data.reviewScore").value(4.0))
                .andExpect(jsonPath("$.data.weight").value(1.0))
                .andExpect(jsonPath("$.data.myScore").doesNotExist());
        actor(null);
        mvc.perform(get("/api/places/place-p/rating"))
                .andExpect(jsonPath("$.data.rating").value(closeTo(4.0, 1e-9)))
                .andExpect(jsonPath("$.data.nReview").value(1));
    }

    // AC2 + AC3: votes [5,3] -> C=4, P=4, w=1+log2(3); changing 5 -> 3 keeps n=2.
    @Test
    void ac2AndAc3VotesUseLog2WeightAndChangingAVoteKeepsN() throws Exception {
        String review = review("yen", "place-p", "PUBLIC", 4, "ac2");
        actor("u1");
        rate(review, 5, "u1-first").andExpect(status().isOk()).andExpect(jsonPath("$.data.myScore").value(5));
        actor("u2");
        JsonNode two = data(rate(review, 3, "u2-first").andExpect(status().isOk()));
        assertThat(two.path("communityCount").asInt()).isEqualTo(2);
        assertThat(two.path("communityAverage").asDouble()).isEqualTo(4.0);
        assertThat(two.path("reviewScore").asDouble()).isEqualTo(4.0);
        assertThat(two.path("weight").asDouble()).isCloseTo(1 + LOG2_3, within(1e-12));
        assertThat(two.path("weight").asDouble()).isCloseTo(2.585, within(5e-4));

        actor("u1");
        JsonNode changed = data(rate(review, 3, "u1-change").andExpect(status().isOk()));
        assertThat(changed.path("communityCount").asInt()).isEqualTo(2);
        assertThat(changed.path("communityAverage").asDouble()).isEqualTo(3.0);
        assertThat(changed.path("reviewScore").asDouble()).isEqualTo(3.5);
        assertThat(changed.path("myScore").asInt()).isEqualTo(3);
        assertThat(jdbc.queryForObject("select count(*) from community_ratings where review_post_id=? and rater_id='u1'",
                Integer.class, review)).isEqualTo(1);

        actor(null);
        mvc.perform(get("/api/places/place-p/rating")).andExpect(jsonPath("$.data.rating").value(closeTo(3.5, 1e-9)));
    }

    // AC4: the author cannot rate their own REVIEW; n does not change.
    @Test
    void ac4AuthorCannotRateOwnReview() throws Exception {
        String review = review("yen", "place-p", "PUBLIC", 4, "ac4");
        actor("u1");
        rate(review, 5, "u1").andExpect(status().isOk());
        actor("yen");
        rate(review, 5, "self").andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("SELF_RATING_NOT_ALLOWED"));
        assertThat(votes(review)).isEqualTo(1);
    }

    // AC5: R uses the latest REVIEW per author; removing R2 falls back to R1.
    @Test
    void ac5AdminRemovalFallsBackToThePreviousReview() throws Exception {
        clock.set(Instant.parse("2026-09-15T03:00:00Z"));
        String r1 = review("xuan", "place-p", "PUBLIC", 2, "x-r1");
        clock.set(Instant.parse("2026-11-01T03:00:00Z"));
        String r2 = review("xuan", "place-p", "PUBLIC", 5, "x-r2");
        String y = review("yen", "place-p", "PUBLIC", 3, "y");
        for (String rater : List.of("v1", "v2", "v3")) {
            actor(rater);
            rate(y, 5, rater).andExpect(status().isOk());
        }

        actor(null);
        mvc.perform(get("/api/places/place-p/rating"))
                .andExpect(jsonPath("$.data.rating").value(closeTo(4.25, 1e-9)))
                .andExpect(jsonPath("$.data.nReview").value(2));
        String before = mvc.perform(get("/api/places/place-p/posts")).andReturn().getResponse().getContentAsString();
        assertThat(before).contains(r1).contains(r2).contains(y);

        // A non-admin who is not the author cannot remove it.
        actor("v1");
        mvc.perform(delete("/api/posts/" + r2)).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));

        actor("admin", "ADMIN");
        mvc.perform(delete("/api/posts/" + r2)).andExpect(status().isOk());
        actor(null);
        mvc.perform(get("/api/places/place-p/rating"))
                .andExpect(jsonPath("$.data.rating").value(closeTo(3.5, 1e-9)))
                .andExpect(jsonPath("$.data.nReview").value(2));
        String after = mvc.perform(get("/api/places/place-p/posts")).andReturn().getResponse().getContentAsString();
        assertThat(after).doesNotContain(r2).contains(r1);
        assertThat(jdbc.queryForObject("select rating from place_rating_summary where place_id='place-p'", Double.class))
                .isEqualTo(3.5);
        mvc.perform(get("/api/reviews/" + r2 + "/rating-summary")).andExpect(status().isNotFound());
        mvc.perform(get("/api/posts/" + r2)).andExpect(status().isNotFound());
        // The creation ledger is kept for the cooldown rule.
        assertThat(jdbc.queryForObject("select count(*) from review_creation_ledger where review_post_id=?", Integer.class, r2))
                .isEqualTo(1);

        // The author removing their own REVIEW also recalculates R.
        actor("yen");
        mvc.perform(delete("/api/posts/" + y)).andExpect(status().isOk());
        actor(null);
        mvc.perform(get("/api/places/place-p/rating"))
                .andExpect(jsonPath("$.data.rating").value(closeTo(2.0, 1e-9)))
                .andExpect(jsonPath("$.data.nReview").value(1));
    }

    // AC6: a manager's personal account rates and reviews; the Fanpage identity is refused with 403.
    @Test
    void ac6FanpageIdentityIsRefusedButPersonalAccountIsAllowed() throws Exception {
        String review = review("yen", "place-p", "PUBLIC", 4, "ac6");
        actor("manager");
        mvc.perform(put("/api/reviews/" + review + "/community-rating").header("Idempotency-Key", "fp")
                        .header("X-Fanpage-Id", "fanpage-f").contentType("application/json").content("{\"score\":5}"))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));
        mvc.perform(put("/api/reviews/" + review + "/community-rating?actingFanpageId=fanpage-f")
                        .header("Idempotency-Key", "fp2").contentType("application/json").content("{\"score\":5}"))
                .andExpect(status().isForbidden());
        mvc.perform(post("/api/posts").header("Idempotency-Key", "fp-review").header("X-Fanpage-Id", "fanpage-f")
                        .contentType("application/json").content(reviewBody("place-q", "PUBLIC", 5)))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));
        mvc.perform(post("/api/posts?actingFanpageId=fanpage-f").header("Idempotency-Key", "fp-review-2")
                        .contentType("application/json").content(reviewBody("place-q", "PUBLIC", 5)))
                .andExpect(status().isForbidden());
        assertThat(votes(review)).isZero();
        assertThat(jdbc.queryForObject("select count(*) from posts where author_id='manager'", Integer.class)).isZero();

        rate(review, 5, "personal").andExpect(status().isOk());
        review("manager", "place-q", "PUBLIC", 5, "manager-review");
        assertThat(votes(review)).isEqualTo(1);
    }

    // AC7: rating needs no check-in. FRIENDS REVIEW is read-only for outsiders and never reveals the author.
    @Test
    void ac7RatingNeedsNoCheckInAndFriendsReviewIsReadOnlyForOutsiders() throws Exception {
        String publicReview = review("yen", "place-p", "PUBLIC", 4, "ac7-public");
        String friendsReview = review("yen", "place-q", "FRIENDS", 5, "ac7-friends");

        actor("follower");
        rate(publicReview, 2, "public").andExpect(status().isOk());
        rate(friendsReview, 4, "friends").andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("REVIEW_NOT_RATEABLE"));
        assertThat(votes(friendsReview)).isZero();

        String summary = mvc.perform(get("/api/reviews/" + friendsReview + "/rating-summary"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        assertThat(summary).doesNotContain("yen").doesNotContain("authorId");

        actor("yen-friend");
        rate(friendsReview, 4, "friend").andExpect(status().isOk());
        actor("blocked");
        mvc.perform(get("/api/reviews/" + publicReview + "/rating-summary")).andExpect(status().isNotFound());
        rate(publicReview, 1, "blocked").andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));
    }

    // AC8: one account rates different REVIEWs at the same Place, one current vote per REVIEW.
    @Test
    void ac8OneVotePerReviewNotPerPlaceAndCanRateIsComputed() throws Exception {
        String first = review("yen", "place-p", "PUBLIC", 4, "ac8-a");
        String second = review("xuan", "place-p", "PUBLIC", 2, "ac8-b");
        actor("u1");
        rate(first, 5, "a").andExpect(status().isOk());
        rate(second, 1, "b").andExpect(status().isOk());
        rate(first, 4, "a2").andExpect(status().isOk());
        assertThat(jdbc.queryForObject("select count(*) from community_ratings where rater_id='u1'", Integer.class))
                .isEqualTo(2);
        assertThat(votes(first)).isEqualTo(1);
        assertThat(votes(second)).isEqualTo(1);

        String list = mvc.perform(get("/api/places/place-p/posts")).andReturn().getResponse().getContentAsString();
        assertThat(mapper.readTree(list).path("data").path("content")).hasSize(2);
        for (JsonNode item : mapper.readTree(list).path("data").path("content")) {
            assertThat(item.path("permissions").path("canRate").asBoolean()).isTrue();
        }
        mvc.perform(get("/api/posts/" + first)).andExpect(jsonPath("$.data.permissions.canRate").value(true));
        actor("yen");
        mvc.perform(get("/api/posts/" + first)).andExpect(jsonPath("$.data.permissions.canRate").value(false));
        actor(null);
        mvc.perform(get("/api/posts/" + first)).andExpect(jsonPath("$.data.permissions.canRate").value(false));
    }

    // AC9: score outside the integers 1..5 -> 422; PENDING_PLACE or removed REVIEW -> 409; no vote created.
    @Test
    void ac9InvalidScoresAndNonRateableReviewsAreRejected() throws Exception {
        String review = review("yen", "place-p", "PUBLIC", 4, "ac9");
        actor("u1");
        for (String bad : List.of("{\"score\":0}", "{\"score\":6}", "{\"score\":4.5}", "{\"score\":\"5\"}", "{}")) {
            mvc.perform(put("/api/reviews/" + review + "/community-rating").header("Idempotency-Key", "bad")
                            .contentType("application/json").content(bad))
                    .andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.code").value("INVALID_REVIEW_SCORE"));
        }
        assertThat(votes(review)).isZero();

        actor("yen");
        String pending = mapper.readTree(mvc.perform(post("/api/posts").header("Idempotency-Key", "pending")
                        .contentType("application/json")
                        .content("{\"postType\":\"REVIEW\",\"visibility\":\"PUBLIC\",\"placeProposalId\":\"proposal-1\","
                                + "\"content\":\"Chờ duyệt\",\"review\":{\"authorScore\":4}}"))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString())
                .path("data").path("postId").asText();
        String removed = review("xuan", "place-q", "PUBLIC", 3, "removed");
        actor("admin", "ADMIN");
        mvc.perform(delete("/api/posts/" + removed)).andExpect(status().isOk());

        actor("u1");
        rate(pending, 5, "pending").andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("REVIEW_NOT_RATEABLE"));
        rate(removed, 5, "removed").andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("REVIEW_NOT_RATEABLE"));
        assertThat(votes(pending)).isZero();
        assertThat(votes(removed)).isZero();
    }

    // PUT contract: Idempotency-Key required, replay, no actor fields, permanently closed Place is read-only.
    @Test
    void contractIdempotencyAndClosedPlace() throws Exception {
        String review = review("yen", "place-p", "PUBLIC", 4, "contract");
        actor("u1");
        mvc.perform(put("/api/reviews/" + review + "/community-rating").contentType("application/json")
                .content("{\"score\":5}")).andExpect(status().isBadRequest());
        mvc.perform(put("/api/reviews/" + review + "/community-rating").header("Idempotency-Key", "forged")
                .contentType("application/json").content("{\"score\":5,\"raterId\":\"other\"}")).andExpect(status().isBadRequest());

        JsonNode first = data(rate(review, 5, "same").andExpect(status().isOk()));
        actor("u2");
        rate(review, 1, "u2").andExpect(status().isOk());
        actor("u1");
        assertThat(data(rate(review, 5, "same").andExpect(status().isOk()))).isEqualTo(first);
        rate(review, 4, "same").andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("IDEMPOTENCY_KEY_REUSED"));
        rate("missing-review", 4, "missing").andExpect(status().isNotFound());

        jdbc.update("update places set business_status='PERMANENTLY_CLOSED' where id='place-p'");
        rate(review, 2, "closed").andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("PLACE_CLOSED"));
        assertThat(jdbc.queryForObject("select score from community_ratings where review_post_id=? and rater_id='u1'",
                Integer.class, review)).isEqualTo(5);
        mvc.perform(get("/api/reviews/" + review + "/rating-summary")).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.myScore").value(5));
    }

    private String review(String author, String place, String visibility, int score, String key) throws Exception {
        String previous = CurrentUserContext.getUserId();
        List<String> roles = CurrentUserContext.getRoles();
        actor(author);
        String json = mvc.perform(post("/api/posts").header("Idempotency-Key", key).contentType("application/json")
                        .content(reviewBody(place, visibility, score)))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        if (previous != null) CurrentUserContext.setForTests(previous, roles); else CurrentUserContext.clearForTests();
        return mapper.readTree(json).path("data").path("postId").asText();
    }

    private static String reviewBody(String place, String visibility, int score) {
        return """
                {"postType":"REVIEW","visibility":"%s","placeId":"%s","content":"Trải nghiệm","review":{"authorScore":%d}}
                """.formatted(visibility, place, score);
    }

    private ResultActions rate(String review, int score, String key) throws Exception {
        return mvc.perform(put("/api/reviews/" + review + "/community-rating").header("Idempotency-Key", key)
                .contentType("application/json").content("{\"score\":" + score + "}"));
    }

    private JsonNode data(ResultActions result) throws Exception {
        return mapper.readTree(result.andReturn().getResponse().getContentAsString()).path("data");
    }

    private int votes(String review) {
        return jdbc.queryForObject("select count(*) from community_ratings where review_post_id=?", Integer.class, review);
    }

    @SuppressWarnings("unchecked")
    private static <T> T proxy(T target, TransactionInterceptor advice) {
        var factory = new ProxyFactory(target);
        factory.addAdvice(advice);
        return (T) factory.getProxy();
    }

    private static void actor(String id) {
        actor(id, "USER");
    }

    private static void actor(String id, String role) {
        if (id == null) CurrentUserContext.clearForTests();
        else CurrentUserContext.setForTests(id, List.of(role));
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

        MutableClock(Instant now) { this.now = now; }

        void set(Instant now) { this.now = now; }

        @Override public ZoneId getZone() { return ZoneOffset.UTC; }

        @Override public Clock withZone(ZoneId zone) { return this; }

        @Override public Instant instant() { return now; }
    }
}
