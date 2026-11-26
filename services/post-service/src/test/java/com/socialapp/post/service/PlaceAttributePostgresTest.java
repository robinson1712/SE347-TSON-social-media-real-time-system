package com.socialapp.post.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.event.ContentRemovedEvent;
import com.socialapp.common.exception.GlobalExceptionHandler;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.post.client.PostAccountClient;
import com.socialapp.post.client.PostMediaClient;
import com.socialapp.post.client.PostRelationshipClient;
import com.socialapp.post.controller.CategoryController;
import com.socialapp.post.controller.PlaceController;
import com.socialapp.post.controller.PostController;
import com.socialapp.post.controller.PostPayloadExceptionHandler;
import com.socialapp.post.controller.ReviewEditController;
import com.socialapp.post.event.PostEventListener;
import com.socialapp.post.proposal.ProposalMediaClient;
import com.socialapp.post.proposal.ProposalRequest;
import com.socialapp.post.proposal.ProposalService;
import com.socialapp.post.repository.PlaceLinkedPostRepository;
import com.socialapp.post.repository.PlaceReadRepository;
import com.socialapp.post.repository.PlaceSummaryRepository;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.aop.framework.ProxyFactory;
import org.springframework.http.MediaType;
import org.springframework.http.converter.StringHttpMessageConverter;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionInterceptor;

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

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * PB-23 (Issue #71): 12 official attributes, one effective answer per (author, attribute) from
 * the latest PUBLISHED REVIEW that answered that attribute, >50% Advantage/Disadvantage threshold
 * with default 5+2 truncation + expanded=true, and full recalculation on create/approve/edit/delete/moderation.
 */
@EnabledIfEnvironmentVariable(named = "POST_TEST_POSTGRES_URL", matches = "jdbc:postgresql:.*")
class PlaceAttributePostgresTest {
    private final ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
    private final PostAccountClient accounts = mock(PostAccountClient.class);
    private final PostRelationshipClient relationships = mock(PostRelationshipClient.class);
    private final ProposalMediaClient proposalMedia = mock(ProposalMediaClient.class);
    private final MutableClock clock = new MutableClock(Instant.parse("2026-10-01T10:00:00Z"));

    private JdbcTemplate adminJdbc;
    private JdbcTemplate jdbc;
    private String schema;
    private PlaceSummaryRepository summaries;
    private ProposalService proposals;
    private PostEventListener eventListener;
    private MockMvc mvc;

    @BeforeEach
    void setup() {
        String url = System.getenv("POST_TEST_POSTGRES_URL");
        String user = System.getenv().getOrDefault("POST_TEST_POSTGRES_USER", "postgres");
        String password = System.getenv().getOrDefault("POST_TEST_POSTGRES_PASSWORD", "");
        adminJdbc = new JdbcTemplate(new DriverManagerDataSource(url, user, password));
        schema = "pb23_" + UUID.randomUUID().toString().replace("-", "");
        adminJdbc.execute("create schema " + schema);
        Flyway.configure().dataSource(url, user, password).defaultSchema(schema).load().migrate();

        var dataSource = new DriverManagerDataSource(
                url + (url.contains("?") ? "&" : "?") + "currentSchema=" + schema, user, password);
        jdbc = new JdbcTemplate(dataSource);
        var txManager = new DataSourceTransactionManager(dataSource);
        var tx = new TransactionInterceptor(txManager, new AnnotationTransactionAttributeSource());

        var postRepo = new PlaceLinkedPostRepository(jdbc, schema);
        summaries = new PlaceSummaryRepository(jdbc, schema);
        var placePosts = proxy(new PlaceLinkedPostService(postRepo, mock(PostMediaClient.class),
                accounts, relationships, mapper, clock, summaries), tx);
        var reviewEdits = proxy(new ReviewEditService(postRepo,
                new TypedEditSupport(postRepo, accounts, mock(PostMediaClient.class), mapper),
                summaries, clock), tx);
        var placeQuery = proxy(new PlaceQueryService(new PlaceReadRepository(jdbc, schema)), tx);
        proposals = proxy(new ProposalService(jdbc, proposalMedia, mapper, txManager, clock, summaries), tx);
        eventListener = new PostEventListener(mock(PostService.class), placePosts);

        mvc = MockMvcBuilders.standaloneSetup(
                        new PostController(mock(PostService.class), mapper, placePosts),
                        new ReviewEditController(reviewEdits),
                        new PlaceController(placeQuery, mock(PostService.class), mapper),
                        new CategoryController(placeQuery))
                .setControllerAdvice(new PostPayloadExceptionHandler(), new GlobalExceptionHandler())
                .setMessageConverters(new StringHttpMessageConverter(StandardCharsets.UTF_8),
                        new MappingJackson2HttpMessageConverter(mapper))
                .build();

        when(accounts.get(anyString())).thenAnswer(call ->
                ApiResponse.success(new PostAccountClient.Account(call.getArgument(0), "ACTIVE")));
        when(relationships.get(anyString(), anyString()))
                .thenReturn(new PostRelationshipClient.Relationship(false, true));
        doReturn(ApiResponse.success(new ProposalMediaClient.Media("img-1", "alice", "image/jpeg")))
                .when(proposalMedia).get("img-1");

        jdbc.update("insert into places(id,name,primary_category_id,address,latitude,longitude) values "
                + "('cafe-1','Quán Cà Phê 1','cafe','1 Lê Lợi',10.77,106.66),"
                + "('cafe-2','Quán Cà Phê 2','cafe','2 Lê Lợi',10.77,106.66),"
                + "('multi-1','Tổ Hợp 3 Lĩnh Vực','cafe','3 Lê Lợi',10.77,106.66)");
        jdbc.update("insert into place_secondary_categories(place_id,category_id) values "
                + "('multi-1','restaurant-food'), ('multi-1','fashion-store')");
    }

    @AfterEach
    void cleanup() {
        CurrentUserContext.clearForTests();
        if (adminJdbc != null && schema != null) {
            adminJdbc.execute("drop schema " + schema + " cascade");
        }
    }

    // AC1: One PATCH changing both authorScore and attributes increments edit_count by +1 only (1 -> 2)
    // and recalculates both place_rating_summary (R) and place_attribute_summary.
    @Test
    void ac1SinglePatchChangingScoreAndAttributesSpendsOneEditAndRecalculatesBothSummaries() throws Exception {
        String reviewId = createReview("alice", "cafe-1", 4, Map.of("drink-quality", 4), "ac1-create");
        long versionBefore = data(mvc.perform(get("/api/places/cafe-1/rating"))).path("summaryVersion").asLong();

        // First edit: content only -> edit_count = 1.
        actor("alice");
        patchReview(reviewId, "ac1-e1", "{\"expectedVersion\":1,\"content\":\"Cập nhật nhận xét\"}")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.editCount").value(1))
                .andExpect(jsonPath("$.data.remainingEdits").value(1))
                .andExpect(jsonPath("$.data.version").value(2));

        // Second edit: change BOTH authorScore and attributes in ONE PATCH -> edit_count = 2 (NOT 3).
        patchReview(reviewId, "ac1-e2",
                "{\"expectedVersion\":2,\"authorScore\":2,\"attributes\":[{\"attributeId\":\"drink-quality\",\"score\":5},{\"attributeId\":\"quiet-space\",\"score\":1}]}")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.editCount").value(2))
                .andExpect(jsonPath("$.data.remainingEdits").value(0))
                .andExpect(jsonPath("$.data.version").value(3))
                .andExpect(jsonPath("$.data.ratingRecalculation").value("APPLIED"));

        assertThat(jdbc.queryForObject("select edit_count from review_data where post_id=?", Integer.class, reviewId))
                .isEqualTo(2);

        // Place rating R and stored summary recalculated.
        actor(null);
        JsonNode rating = data(mvc.perform(get("/api/places/cafe-1/rating")).andExpect(status().isOk()));
        assertThat(rating.path("rating").asDouble()).isEqualTo(2.0);
        assertThat(rating.path("summaryVersion").asLong()).isGreaterThan(versionBefore);
        assertThat(jdbc.queryForObject("select rating from place_rating_summary where place_id='cafe-1'", BigDecimal.class))
                .isEqualByComparingTo("2");

        // Place attribute summary and API recalculated.
        JsonNode attrs = data(mvc.perform(get("/api/places/cafe-1/attributes")).andExpect(status().isOk()));
        assertThat(attrs.path("placeId").asText()).isEqualTo("cafe-1");
        assertThat(attrs.path("hasMore").asBoolean()).isFalse();
        assertThat(attrs.path("advantages")).hasSize(1);
        assertThat(attrs.path("advantages").get(0).path("attributeId").asText()).isEqualTo("drink-quality");
        assertThat(attrs.path("advantages").get(0).path("name").asText()).isEqualTo("Chất lượng đồ uống");
        assertThat(attrs.path("advantages").get(0).path("averageScore").asDouble()).isEqualTo(5.0);
        assertThat(attrs.path("advantages").get(0).path("respondents").asInt()).isEqualTo(1);
        assertThat(attrs.path("advantages").get(0).path("positiveRatio").asDouble()).isEqualTo(1.0);
        assertThat(attrs.path("advantages").get(0).has("negativeRatio")).isFalse();

        assertThat(attrs.path("disadvantages")).hasSize(1);
        assertThat(attrs.path("disadvantages").get(0).path("attributeId").asText()).isEqualTo("quiet-space");
        assertThat(attrs.path("disadvantages").get(0).path("name").asText()).isEqualTo("Không gian yên tĩnh");
        assertThat(attrs.path("disadvantages").get(0).path("averageScore").asDouble()).isEqualTo(1.0);
        assertThat(attrs.path("disadvantages").get(0).path("respondents").asInt()).isEqualTo(1);
        assertThat(attrs.path("disadvantages").get(0).path("negativeRatio").asDouble()).isEqualTo(1.0);
        assertThat(attrs.path("disadvantages").get(0).has("positiveRatio")).isFalse();
    }

    // AC2: Same author writes 2 REVIEWs answering the same attribute (old=5, new=2) -> only 2 counts, n=1.
    @Test
    void ac2AuthorCountsOnlyOnceUsingLatestPublishedReviewAnswer() throws Exception {
        clock.set(Instant.parse("2026-10-01T10:00:00Z"));
        createReview("author-x", "cafe-1", 5, Map.of("drink-quality", 5), "ac2-r1");
        clock.set(Instant.parse("2026-11-05T10:00:00Z"));
        createReview("author-x", "cafe-1", 2, Map.of("drink-quality", 2), "ac2-r2");

        var row = jdbc.queryForMap(
                "select respondents, average_score, positive_count, negative_count from place_attribute_summary where place_id='cafe-1' and attribute_id='drink-quality'");
        assertThat(row.get("respondents")).isEqualTo(1);
        assertThat((BigDecimal) row.get("average_score")).isEqualByComparingTo("2");
        assertThat(row.get("positive_count")).isEqualTo(0);
        assertThat(row.get("negative_count")).isEqualTo(1);

        actor(null);
        JsonNode attrs = data(mvc.perform(get("/api/places/cafe-1/attributes")).andExpect(status().isOk()));
        assertThat(attrs.path("advantages")).isEmpty();
        assertThat(attrs.path("disadvantages")).hasSize(1);
        assertThat(attrs.path("disadvantages").get(0).path("respondents").asInt()).isEqualTo(1);
        assertThat(attrs.path("disadvantages").get(0).path("averageScore").asDouble()).isEqualTo(2.0);
        assertThat(attrs.path("disadvantages").get(0).path("negativeRatio").asDouble()).isEqualTo(1.0);
    }

    // AC3 & AC6: Editing R_old (01/10) from 5 -> 4 while R_new (05/11) has 2 keeps effective=2;
    // soft-deleting R_new automatically falls back to R_old (=4); deleting R_old cleans summary row.
    @Test
    void ac3AndAc6EditingOldReviewDoesNotUsurpNewAndDeletingNewFallsBackToOld() throws Exception {
        clock.set(Instant.parse("2026-10-01T10:00:00Z"));
        String rOld = createReview("author-x", "cafe-1", 5, Map.of("drink-quality", 5), "ac3-old");
        clock.set(Instant.parse("2026-11-05T10:00:00Z"));
        String rNew = createReview("author-x", "cafe-1", 2, Map.of("drink-quality", 2), "ac3-new");

        // Edit R_old on 2026-11-06: change drink-quality 5 -> 4. published_at of R_old MUST remain 2026-10-01.
        clock.set(Instant.parse("2026-11-06T10:00:00Z"));
        actor("author-x");
        patchReview(rOld, "ac3-edit-old",
                "{\"expectedVersion\":1,\"attributes\":[{\"attributeId\":\"drink-quality\",\"score\":4}]}")
                .andExpect(status().isOk());

        assertThat(jdbc.queryForObject("select published_at from posts where id=?", java.sql.Timestamp.class, rOld).toInstant())
                .isEqualTo(Instant.parse("2026-10-01T10:00:00Z"));

        // Effective answer MUST STILL be 2 from R_new!
        actor(null);
        JsonNode beforeDelete = data(mvc.perform(get("/api/places/cafe-1/attributes")).andExpect(status().isOk()));
        assertThat(beforeDelete.path("advantages")).isEmpty();
        assertThat(beforeDelete.path("disadvantages")).hasSize(1);
        assertThat(beforeDelete.path("disadvantages").get(0).path("attributeId").asText()).isEqualTo("drink-quality");
        assertThat(beforeDelete.path("disadvantages").get(0).path("averageScore").asDouble()).isEqualTo(2.0);
        assertThat(beforeDelete.path("disadvantages").get(0).path("respondents").asInt()).isEqualTo(1);

        // AC6: Soft-delete R_new -> automatically falls back to R_old (=4)!
        actor("author-x");
        mvc.perform(delete("/api/posts/" + rNew)).andExpect(status().isOk());

        actor(null);
        JsonNode afterDeleteNew = data(mvc.perform(get("/api/places/cafe-1/attributes")).andExpect(status().isOk()));
        assertThat(afterDeleteNew.path("disadvantages")).isEmpty();
        assertThat(afterDeleteNew.path("advantages")).hasSize(1);
        assertThat(afterDeleteNew.path("advantages").get(0).path("attributeId").asText()).isEqualTo("drink-quality");
        assertThat(afterDeleteNew.path("advantages").get(0).path("averageScore").asDouble()).isEqualTo(4.0);
        assertThat(afterDeleteNew.path("advantages").get(0).path("respondents").asInt()).isEqualTo(1);
        assertThat(afterDeleteNew.path("advantages").get(0).path("positiveRatio").asDouble()).isEqualTo(1.0);

        // Soft-delete R_old -> summary row removed cleanly, API returns empty lists.
        actor("author-x");
        mvc.perform(delete("/api/posts/" + rOld)).andExpect(status().isOk());
        assertThat(jdbc.queryForObject("select count(*) from place_attribute_summary where place_id='cafe-1'", Integer.class))
                .isZero();
        actor(null);
        JsonNode empty = data(mvc.perform(get("/api/places/cafe-1/attributes")).andExpect(status().isOk()));
        assertThat(empty.path("advantages")).isEmpty();
        assertThat(empty.path("disadvantages")).isEmpty();
        assertThat(empty.path("hasMore").asBoolean()).isFalse();
    }

    // AC4: Exact 50% threshold ([5,4,2,3] hidden -> +5 = 60% Advantage; [1,2,2,4] = 75% Disadvantage)
    // AND 12-attribute Place (7 Advantages, 3 Disadvantages, 2 Unclassified):
    // expanded=false returns 5+2 with hasMore=true; expanded=true returns 7+3 with hasMore=false.
    @Test
    void ac4ThresholdClassificationAndDefaultFivePlusTwoLimitWithTwelveAttributes() throws Exception {
        // Part 1: exact AC4 vectors on cafe-1.
        createReview("u1", "cafe-1", 4, Map.of("drink-quality", 5, "quiet-space", 1), "ac4-u1");
        createReview("u2", "cafe-1", 4, Map.of("drink-quality", 4, "quiet-space", 2), "ac4-u2");
        createReview("u3", "cafe-1", 3, Map.of("drink-quality", 2, "quiet-space", 2), "ac4-u3");
        createReview("u4", "cafe-1", 3, Map.of("drink-quality", 3, "quiet-space", 4), "ac4-u4");

        actor(null);
        // [5,4,2,3] -> 50% positive -> hidden in BOTH expanded=false and expanded=true.
        // [1,2,2,4] -> 75% negative -> Disadvantage (n=4, avg=2.25, negativeRatio=0.75).
        for (String query : List.of("", "?expanded=false", "?expanded=true")) {
            JsonNode res = data(mvc.perform(get("/api/places/cafe-1/attributes" + query)).andExpect(status().isOk()));
            assertThat(res.path("advantages")).isEmpty();
            assertThat(res.path("disadvantages")).hasSize(1);
            JsonNode quiet = res.path("disadvantages").get(0);
            assertThat(quiet.path("attributeId").asText()).isEqualTo("quiet-space");
            assertThat(quiet.path("respondents").asInt()).isEqualTo(4);
            assertThat(quiet.path("averageScore").asDouble()).isEqualTo(2.25);
            assertThat(quiet.path("negativeRatio").asDouble()).isEqualTo(0.75);
            assertThat(quiet.has("positiveRatio")).isFalse();
            assertThat(res.path("hasMore").asBoolean()).isFalse();
        }

        // Add 5th author scoring drink-quality=5 -> [5,4,2,3,5] -> 60% positive -> Advantage (n=5, avg=3.8, positiveRatio=0.6).
        createReview("u5", "cafe-1", 5, Map.of("drink-quality", 5), "ac4-u5");
        actor(null);
        JsonNode afterFifth = data(mvc.perform(get("/api/places/cafe-1/attributes")).andExpect(status().isOk()));
        assertThat(afterFifth.path("advantages")).hasSize(1);
        JsonNode drink = afterFifth.path("advantages").get(0);
        assertThat(drink.path("attributeId").asText()).isEqualTo("drink-quality");
        assertThat(drink.path("respondents").asInt()).isEqualTo(5);
        assertThat(drink.path("averageScore").asDouble()).isEqualTo(3.8);
        assertThat(drink.path("positiveRatio").asDouble()).isEqualTo(0.6);
        assertThat(drink.has("negativeRatio")).isFalse();

        // Part 2: 12 distinct attributes on multi-1 (11 seeded across 3 categories + 1 extra category attribute for 12 total).
        jdbc.update("insert into attribute_definitions(id,name) values ('wifi-stability','Wi-Fi ổn định')");
        jdbc.update("insert into category_attributes(category_id,attribute_id) values ('cafe','wifi-stability')");

        // 7 Advantages (ordered strictly by positiveCount DESC, positiveRatio DESC, averageScore DESC, attributeId ASC):
        //   1. drink-quality          : [5,5,5,5,5]       -> pos=5, n=5, ratio=1.0,  avg=5.0
        //   2. food-quality           : [5,5,5,5]         -> pos=4, n=4, ratio=1.0,  avg=5.0
        //   3. service-quality        : [5,5,5,4]         -> pos=4, n=4, ratio=1.0,  avg=4.75
        //   4. quiet-space            : [5,5,5,4,2]       -> pos=4, n=5, ratio=0.8,  avg=4.2
        //   5. study-work-friendly    : [5,5,5]           -> pos=3, n=3, ratio=1.0,  avg=5.0
        //   6. comfortable-space      : [4,4,4]           -> pos=3, n=3, ratio=1.0,  avg=4.0
        //   7. hygiene                : [5,4,4,2]         -> pos=3, n=4, ratio=0.75, avg=3.75
        // 3 Disadvantages (ordered strictly by negativeCount DESC, negativeRatio DESC, averageScore ASC, attributeId ASC):
        //   1. staff-attitude         : [1,1,1,1]         -> neg=4, n=4, ratio=1.0,  avg=1.0
        //   2. fitting-room-experience: [1,1,2]           -> neg=3, n=3, ratio=1.0,  avg=1.3333
        //   3. style-variety          : [2,2,2,4]         -> neg=3, n=4, ratio=0.75, avg=2.5
        // 2 Unclassified (MUST stay hidden in both expanded=false and expanded=true):
        //   - value-for-money         : [5,4,2,3]         -> 50% positive -> hidden
        //   - wifi-stability          : [3,3]             -> 0% pos, 0% neg -> hidden
        createReview("m1", "multi-1", 4, mapOf(
                "drink-quality", 5, "food-quality", 5, "service-quality", 5, "quiet-space", 5,
                "study-work-friendly", 5, "comfortable-space", 4, "hygiene", 5,
                "staff-attitude", 1, "fitting-room-experience", 1, "style-variety", 2,
                "value-for-money", 5, "wifi-stability", 3), "m1");
        createReview("m2", "multi-1", 4, mapOf(
                "drink-quality", 5, "food-quality", 5, "service-quality", 5, "quiet-space", 5,
                "study-work-friendly", 5, "comfortable-space", 4, "hygiene", 4,
                "staff-attitude", 1, "fitting-room-experience", 1, "style-variety", 2,
                "value-for-money", 4, "wifi-stability", 3), "m2");
        createReview("m3", "multi-1", 4, mapOf(
                "drink-quality", 5, "food-quality", 5, "service-quality", 5, "quiet-space", 5,
                "study-work-friendly", 5, "comfortable-space", 4, "hygiene", 4,
                "staff-attitude", 1, "fitting-room-experience", 2, "style-variety", 2,
                "value-for-money", 2), "m3");
        createReview("m4", "multi-1", 4, mapOf(
                "drink-quality", 5, "food-quality", 5, "service-quality", 4, "quiet-space", 4,
                "hygiene", 2, "staff-attitude", 1, "style-variety", 4, "value-for-money", 3), "m4");
        createReview("m5", "multi-1", 4, mapOf(
                "drink-quality", 5, "quiet-space", 2), "m5");

        assertThat(jdbc.queryForObject("select count(*) from place_attribute_summary where place_id='multi-1'", Integer.class))
                .isEqualTo(12);

        actor(null);
        // Default (expanded=false): 5 advantages + 2 disadvantages, hasMore=true.
        JsonNode collapsed = data(mvc.perform(get("/api/places/multi-1/attributes")).andExpect(status().isOk()));
        assertThat(collapsed.path("hasMore").asBoolean()).isTrue();
        assertThat(idsOf(collapsed.path("advantages"))).containsExactly(
                "drink-quality", "food-quality", "service-quality", "quiet-space", "study-work-friendly");
        assertThat(idsOf(collapsed.path("disadvantages"))).containsExactly(
                "staff-attitude", "fitting-room-experience");
        collapsed.path("advantages").forEach(node -> {
            assertThat(node.has("positiveRatio")).isTrue();
            assertThat(node.has("negativeRatio")).isFalse();
        });
        collapsed.path("disadvantages").forEach(node -> {
            assertThat(node.has("negativeRatio")).isTrue();
            assertThat(node.has("positiveRatio")).isFalse();
        });

        // expanded=true: all 7 advantages + all 3 disadvantages, hasMore=false; 2 unclassified stay hidden.
        JsonNode expanded = data(mvc.perform(get("/api/places/multi-1/attributes?expanded=true")).andExpect(status().isOk()));
        assertThat(expanded.path("hasMore").asBoolean()).isFalse();
        assertThat(idsOf(expanded.path("advantages"))).containsExactly(
                "drink-quality", "food-quality", "service-quality", "quiet-space",
                "study-work-friendly", "comfortable-space", "hygiene");
        assertThat(idsOf(expanded.path("disadvantages"))).containsExactly(
                "staff-attitude", "fitting-room-experience", "style-variety");
        assertThat(expanded.toString()).doesNotContain("value-for-money").doesNotContain("wifi-stability");
        assertThat(expanded.path("disadvantages").get(1).path("averageScore").asDouble()).isEqualTo(1.3333);
    }

    // AC5: Verify exact 12 SRS category-attribute mappings and Vietnamese labels, plus Place category enforcement.
    @Test
    void ac5TwelveOfficialAttributesMatchSrsLabelsAndCategoryValidation() throws Exception {
        actor(null);
        assertThat(namesOf(data(mvc.perform(get("/api/categories/cafe/attributes")).andExpect(status().isOk()))))
                .containsExactlyInAnyOrder(
                        "Không gian yên tĩnh",
                        "Phù hợp học tập/làm việc",
                        "Chất lượng phục vụ",
                        "Chất lượng đồ uống");
        assertThat(namesOf(data(mvc.perform(get("/api/categories/restaurant-food/attributes")).andExpect(status().isOk()))))
                .containsExactlyInAnyOrder(
                        "Vệ sinh",
                        "Chất lượng món ăn",
                        "Không gian thoải mái",
                        "Thái độ nhân viên");
        assertThat(namesOf(data(mvc.perform(get("/api/categories/fashion-store/attributes")).andExpect(status().isOk()))))
                .containsExactlyInAnyOrder(
                        "Thái độ nhân viên",
                        "Đa dạng mẫu mã",
                        "Trải nghiệm phòng thử",
                        "Tương xứng giá – chất lượng");

        // cafe-only Place rejects food-quality and style-variety.
        actor("alice");
        mvc.perform(post("/api/posts").header("Idempotency-Key", "ac5-bad-food")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(reviewJson("cafe-1", 4, Map.of("food-quality", 5))))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("INVALID_ATTRIBUTE"));

        // Place with primary=cafe + secondary=restaurant-food accepts both, rejects fashion-only attribute.
        jdbc.update("insert into places(id,name,primary_category_id) values ('cafe-food','Cafe Food','cafe')");
        jdbc.update("insert into place_secondary_categories(place_id,category_id) values ('cafe-food','restaurant-food')");
        mvc.perform(post("/api/posts").header("Idempotency-Key", "ac5-good-sec")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(reviewJson("cafe-food", 4, Map.of("drink-quality", 5, "food-quality", 4))))
                .andExpect(status().isCreated());
        actor("bob");
        mvc.perform(post("/api/posts").header("Idempotency-Key", "ac5-bad-fashion")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(reviewJson("cafe-food", 4, Map.of("style-variety", 5))))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("INVALID_ATTRIBUTE"));
    }

    // AC7: R1 (01/10) answers drink-quality=5; R2 (05/11) omits drink-quality -> still uses 5 from R1.
    @Test
    void ac7LatestReviewAnsweringAttributeIsRetainedWhenNewerReviewOmitsIt() throws Exception {
        clock.set(Instant.parse("2026-10-01T10:00:00Z"));
        createReview("author-x", "cafe-1", 5, Map.of("drink-quality", 5, "quiet-space", 4), "ac7-r1");
        clock.set(Instant.parse("2026-11-05T10:00:00Z"));
        createReview("author-x", "cafe-1", 2, Map.of("quiet-space", 1), "ac7-r2");

        actor(null);
        JsonNode attrs = data(mvc.perform(get("/api/places/cafe-1/attributes")).andExpect(status().isOk()));
        assertThat(attrs.path("advantages")).hasSize(1);
        assertThat(attrs.path("advantages").get(0).path("attributeId").asText()).isEqualTo("drink-quality");
        assertThat(attrs.path("advantages").get(0).path("averageScore").asDouble()).isEqualTo(5.0);
        assertThat(attrs.path("advantages").get(0).path("respondents").asInt()).isEqualTo(1);
        assertThat(attrs.path("advantages").get(0).path("positiveRatio").asDouble()).isEqualTo(1.0);

        assertThat(attrs.path("disadvantages")).hasSize(1);
        assertThat(attrs.path("disadvantages").get(0).path("attributeId").asText()).isEqualTo("quiet-space");
        assertThat(attrs.path("disadvantages").get(0).path("averageScore").asDouble()).isEqualTo(1.0);
        assertThat(attrs.path("disadvantages").get(0).path("respondents").asInt()).isEqualTo(1);
        assertThat(attrs.path("disadvantages").get(0).path("negativeRatio").asDouble()).isEqualTo(1.0);
    }

    // AC8: 4 authors — 2 answer [5, 3], 2 omit -> denominator n=2 (avg=4.0, positive=1 -> 50% hidden);
    // explicit score 3 counts, missing answers NEVER default to 3.
    @Test
    void ac8MissingAnswersNeverDefaultToThreeWhileExplicitThreeCountsInDenominator() throws Exception {
        createReview("a1", "cafe-1", 5, Map.of("drink-quality", 5), "ac8-1");
        createReview("a2", "cafe-1", 3, Map.of("drink-quality", 3), "ac8-2");
        createReview("a3", "cafe-1", 4, Map.of(), "ac8-3");
        createReview("a4", "cafe-1", 4, Map.of(), "ac8-4");

        var row = jdbc.queryForMap(
                "select respondents, average_score, positive_count, negative_count from place_attribute_summary where place_id='cafe-1' and attribute_id='drink-quality'");
        assertThat(row.get("respondents")).isEqualTo(2);
        assertThat((BigDecimal) row.get("average_score")).isEqualByComparingTo("4");
        assertThat(row.get("positive_count")).isEqualTo(1);
        assertThat(row.get("negative_count")).isEqualTo(0);

        actor(null);
        JsonNode hidden = data(mvc.perform(get("/api/places/cafe-1/attributes")).andExpect(status().isOk()));
        assertThat(hidden.path("advantages")).isEmpty();
        assertThat(hidden.path("disadvantages")).isEmpty();

        // Adding a 3rd respondent with 5 -> [5, 3, 5] => n=3, avg=4.3333, positiveRatio=0.6667 (>50% -> Advantage).
        createReview("a5", "cafe-1", 5, Map.of("drink-quality", 5), "ac8-5");
        actor(null);
        JsonNode shown = data(mvc.perform(get("/api/places/cafe-1/attributes")).andExpect(status().isOk()));
        assertThat(shown.path("advantages")).hasSize(1);
        assertThat(shown.path("advantages").get(0).path("respondents").asInt()).isEqualTo(3);
        assertThat(shown.path("advantages").get(0).path("averageScore").asDouble()).isEqualTo(4.3333);
        assertThat(shown.path("advantages").get(0).path("positiveRatio").asDouble()).isEqualTo(0.6667);
    }

    // AC9: Author creates REVIEW with A=4 and no attributes; non-author cannot patch attributes (403);
    // author can add and remove all attributes without changing authorScore A=4; invalid scores rejected (422).
    @Test
    void ac9OptionalAttributesKeepAuthorScoreIntactAndRejectNonAuthorOrInvalidScores() throws Exception {
        String reviewId = createReview("alice", "cafe-1", 4, Map.of(), "ac9-create");
        assertThat(jdbc.queryForObject("select count(*) from review_attribute_answers where review_post_id=?", Integer.class, reviewId))
                .isZero();

        // Non-author trying to submit attributes -> 403 PERMISSION_DENIED.
        actor("bob");
        patchReview(reviewId, "ac9-bob",
                "{\"expectedVersion\":1,\"attributes\":[{\"attributeId\":\"drink-quality\",\"score\":5}]}")
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));
        assertThat(jdbc.queryForObject("select edit_count from review_data where post_id=?", Integer.class, reviewId))
                .isZero();

        // Invalid attribute scores -> 422 INVALID_ATTRIBUTE.
        actor("alice");
        for (String badScore : List.of("0", "6", "3.5", "\"4\"")) {
            patchReview(reviewId, "ac9-bad-" + badScore.length(),
                    "{\"expectedVersion\":1,\"attributes\":[{\"attributeId\":\"drink-quality\",\"score\":" + badScore + "}]}")
                    .andExpect(status().isUnprocessableEntity())
                    .andExpect(jsonPath("$.code").value("INVALID_ATTRIBUTE"));
        }

        // Author adds one attribute -> edit_count=1, authorScore stays 4, summary updated.
        patchReview(reviewId, "ac9-add",
                "{\"expectedVersion\":1,\"attributes\":[{\"attributeId\":\"drink-quality\",\"score\":5}]}")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.editCount").value(1));
        assertThat(jdbc.queryForObject("select author_score from review_data where post_id=?", Integer.class, reviewId))
                .isEqualTo(4);
        assertThat(data(mvc.perform(get("/api/places/cafe-1/attributes"))).path("advantages")).hasSize(1);

        // Author removes ALL attributes ("attributes": []) -> edit_count=2, authorScore stays 4, summary cleared.
        patchReview(reviewId, "ac9-clear", "{\"expectedVersion\":2,\"attributes\":[]}")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.editCount").value(2));
        assertThat(jdbc.queryForObject("select author_score from review_data where post_id=?", Integer.class, reviewId))
                .isEqualTo(4);
        assertThat(jdbc.queryForObject("select count(*) from review_attribute_answers where review_post_id=?", Integer.class, reviewId))
                .isZero();
        assertThat(data(mvc.perform(get("/api/places/cafe-1/attributes"))).path("advantages")).isEmpty();
    }

    // End-to-end hooks: Proposal approval publishes pending REVIEW -> recalculates attributes;
    // Moderation removal via PostEventListener recalculates/clears attributes; Place visibility & bad query param.
    @Test
    void proposalApprovalModerationRemovalAndPlaceVisibilityEnforced() throws Exception {
        // 1. Pending REVIEW on Proposal does not populate place_attribute_summary until approved.
        actor("alice");
        var proposal = proposals.create(
                new ProposalRequest("Quán Mới Duyệt", "cafe", List.of(), List.of("img-1"), "10 Nguyễn Huệ", 10.77, 106.70),
                "prop-create");
        String pendingReviewId = data(mvc.perform(post("/api/posts")
                        .header("Idempotency-Key", "prop-rev")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"postType":"REVIEW","visibility":"PUBLIC","placeProposalId":"%s",
                                 "content":"Chờ duyệt","review":{"authorScore":5,"attributes":[{"attributeId":"drink-quality","score":5}]}}
                                """.formatted(proposal.id())))
                .andExpect(status().isCreated())).path("postId").asText();

        assertThat(jdbc.queryForObject("select count(*) from place_attribute_summary", Integer.class)).isZero();

        // Admin approves proposal -> pending REVIEW becomes PUBLISHED -> place_attribute_summary populated!
        actor("admin", "ADMIN");
        String placeId = proposals.decide(proposal.id(), new ProposalRequest.Decision("APPROVE", null), "prop-approve").placeId();
        actor(null);
        JsonNode afterApprove = data(mvc.perform(get("/api/places/" + placeId + "/attributes")).andExpect(status().isOk()));
        assertThat(afterApprove.path("advantages")).hasSize(1);
        assertThat(afterApprove.path("advantages").get(0).path("attributeId").asText()).isEqualTo("drink-quality");

        // 2. Moderation removal via Kafka listener triggers recalculation and clears attribute summary.
        eventListener.onContentRemoved(new ContentRemovedEvent("POST", pendingReviewId, "rep-99", "violation", clock.instant()));
        JsonNode afterModeration = data(mvc.perform(get("/api/places/" + placeId + "/attributes")).andExpect(status().isOk()));
        assertThat(afterModeration.path("advantages")).isEmpty();
        assertThat(jdbc.queryForObject("select count(*) from place_attribute_summary where place_id=?", Integer.class, placeId))
                .isZero();

        // 3. Place business_status & record_status visibility + invalid expanded param.
        jdbc.update("update places set business_status='PERMANENTLY_CLOSED' where id=?", placeId);
        mvc.perform(get("/api/places/" + placeId + "/attributes")).andExpect(status().isOk());
        mvc.perform(get("/api/places/" + placeId + "/attributes?expanded=invalid")).andExpect(status().isBadRequest());

        jdbc.update("update places set record_status='ARCHIVED' where id=?", placeId);
        mvc.perform(get("/api/places/" + placeId + "/attributes")).andExpect(status().isNotFound());
        actor("alice");
        mvc.perform(get("/api/places/" + placeId + "/attributes")).andExpect(status().isNotFound());
        actor("admin", "ADMIN");
        mvc.perform(get("/api/places/" + placeId + "/attributes")).andExpect(status().isOk());
        actor(null);
        mvc.perform(get("/api/places/non-existent/attributes")).andExpect(status().isNotFound());
    }

    private String createReview(String author, String placeId, int authorScore,
                                Map<String, Integer> attributes, String key) throws Exception {
        String prevUser = CurrentUserContext.getUserId();
        List<String> prevRoles = CurrentUserContext.getRoles();
        actor(author);
        try {
            return data(mvc.perform(post("/api/posts")
                            .header("Idempotency-Key", key)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(reviewJson(placeId, authorScore, attributes)))
                    .andExpect(status().isCreated())).path("postId").asText();
        } finally {
            if (prevUser != null) CurrentUserContext.setForTests(prevUser, prevRoles);
            else CurrentUserContext.clearForTests();
        }
    }

    private String reviewJson(String placeId, int authorScore, Map<String, Integer> attributes) throws Exception {
        var review = new LinkedHashMap<String, Object>();
        review.put("authorScore", authorScore);
        if (!attributes.isEmpty()) {
            var list = new ArrayList<Map<String, Object>>();
            attributes.forEach((attrId, score) -> list.add(Map.of("attributeId", attrId, "score", score)));
            review.put("attributes", list);
        }
        var payload = new LinkedHashMap<String, Object>();
        payload.put("postType", "REVIEW");
        payload.put("visibility", "PUBLIC");
        payload.put("placeId", placeId);
        payload.put("content", "Trải nghiệm thực tế");
        payload.put("review", review);
        return mapper.writeValueAsString(payload);
    }

    private ResultActions patchReview(String id, String key, String body) throws Exception {
        return mvc.perform(patch("/api/reviews/" + id)
                .header("Idempotency-Key", key)
                .contentType(MediaType.APPLICATION_JSON)
                .content(body));
    }

    private JsonNode data(ResultActions result) throws Exception {
        return mapper.readTree(result.andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8)).path("data");
    }

    private static List<String> idsOf(JsonNode array) {
        var ids = new ArrayList<String>();
        array.forEach(item -> ids.add(item.path("attributeId").asText()));
        return ids;
    }

    private static List<String> namesOf(JsonNode array) {
        var names = new ArrayList<String>();
        array.forEach(item -> names.add(item.path("name").asText()));
        return names;
    }

    private static Map<String, Integer> mapOf(Object... pairs) {
        var map = new LinkedHashMap<String, Integer>();
        for (int i = 0; i < pairs.length; i += 2) {
            map.put((String) pairs[i], (Integer) pairs[i + 1]);
        }
        return map;
    }

    @SuppressWarnings("unchecked")
    private static <T> T proxy(T target, TransactionInterceptor tx) {
        var factory = new ProxyFactory(target);
        factory.setProxyTargetClass(true);
        factory.addAdvice(tx);
        return (T) factory.getProxy();
    }

    private static void actor(String id) {
        actor(id, "USER");
    }

    private static void actor(String id, String role) {
        if (id == null) CurrentUserContext.clearForTests();
        else CurrentUserContext.setForTests(id, List.of(role));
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
