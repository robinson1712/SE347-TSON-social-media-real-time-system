package com.socialapp.post.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.exception.GlobalExceptionHandler;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.post.client.PostAccountClient;
import com.socialapp.post.client.PostMediaClient;
import com.socialapp.post.client.PostRelationshipClient;
import com.socialapp.post.controller.CategoryController;
import com.socialapp.post.controller.PlaceController;
import com.socialapp.post.controller.PostPayloadExceptionHandler;
import com.socialapp.post.proposal.ProposalMediaClient;
import com.socialapp.post.proposal.ProposalRequest;
import com.socialapp.post.proposal.ProposalService;
import com.socialapp.post.repository.PlaceLinkedPostRepository;
import com.socialapp.post.repository.PlaceReadRepository;
import com.socialapp.post.repository.PostRepository;
import org.flywaydb.core.Flyway;
import org.hibernate.SessionFactory;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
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
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** PB-11: category API and branch-level Place reads/updates against a real PostgreSQL schema. */
@EnabledIfEnvironmentVariable(named = "POST_TEST_POSTGRES_URL", matches = "jdbc:postgresql:.*")
class PlaceCatalogPostgresTest {
    private final ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
    private final String url = System.getenv("POST_TEST_POSTGRES_URL");
    private final String user = System.getenv().getOrDefault("POST_TEST_POSTGRES_USER", "postgres");
    private final String password = System.getenv().getOrDefault("POST_TEST_POSTGRES_PASSWORD", "");
    private JdbcTemplate admin;
    private JdbcTemplate jdbc;
    private String schema;
    private SessionFactory hibernate;
    private org.hibernate.Session session;
    private MockMvc mvc;
    private PlaceLinkedPostService typedPosts;
    private ProposalService proposals;
    private final ProposalMediaClient proposalMedia = mock(ProposalMediaClient.class);
    private PostRelationshipClient relationships;

    @BeforeEach
    void setup() {
        admin = new JdbcTemplate(new DriverManagerDataSource(url, user, password));
        schema = "place_catalog_" + UUID.randomUUID().toString().replace("-", "");
        admin.execute("create schema " + schema);
        Flyway.configure().dataSource(url, user, password).defaultSchema(schema).load().migrate();
        var dataSource = new DriverManagerDataSource(url + (url.contains("?") ? "&" : "?") + "currentSchema=" + schema, user, password);
        jdbc = new JdbcTemplate(dataSource);
        var transactions = new DataSourceTransactionManager(dataSource);

        var accounts = mock(PostAccountClient.class);
        when(accounts.get(anyString())).thenAnswer(call -> ApiResponse.success(new PostAccountClient.Account(call.getArgument(0), "ACTIVE")));
        relationships = mock(PostRelationshipClient.class);
        typedPosts = transactional(new PlaceLinkedPostService(new PlaceLinkedPostRepository(jdbc, schema), mock(PostMediaClient.class),
                accounts, relationships, mapper, Clock.fixed(Instant.parse("2026-11-23T00:00:00Z"), ZoneOffset.UTC)), transactions);
        proposals = transactional(new ProposalService(jdbc, proposalMedia, mapper, transactions), transactions);
        doReturn(ApiResponse.success(new ProposalMediaClient.Media("img", "alice", "image/jpeg"))).when(proposalMedia).get("img");

        hibernate = new org.hibernate.cfg.Configuration()
                .addAnnotatedClass(com.socialapp.post.entity.Post.class)
                .setPhysicalNamingStrategy(new org.hibernate.boot.model.naming.CamelCaseToUnderscoresNamingStrategy())
                .setProperty("hibernate.connection.url", url)
                .setProperty("hibernate.connection.username", user)
                .setProperty("hibernate.connection.password", password)
                .setProperty("hibernate.default_schema", schema)
                .setProperty("hibernate.hbm2ddl.auto", "validate")
                .buildSessionFactory();
        session = hibernate.openSession();
        var postRepository = new org.springframework.data.jpa.repository.support.JpaRepositoryFactory(session).getRepository(PostRepository.class);
        var postService = new PostService(postRepository, null, null, null);
        org.springframework.test.util.ReflectionTestUtils.setField(postService, "typedRelationships", relationships);
        var places = transactional(new PlaceQueryService(new PlaceReadRepository(jdbc, schema)), transactions);
        mvc = MockMvcBuilders.standaloneSetup(new PlaceController(places, postService, mapper),
                        new com.socialapp.post.controller.PostController(postService, mapper, typedPosts),
                        new CategoryController(places))
                .setControllerAdvice(new PostPayloadExceptionHandler(), new GlobalExceptionHandler()).build();
    }

    @SuppressWarnings("unchecked")
    private <T> T transactional(T target, DataSourceTransactionManager transactions) {
        var proxy = new ProxyFactory(target);
        proxy.setProxyTargetClass(true);
        proxy.addAdvice(new TransactionInterceptor(transactions, new AnnotationTransactionAttributeSource()));
        return (T) proxy.getProxy();
    }

    @AfterEach
    void cleanup() {
        CurrentUserContext.clearForTests();
        if (session != null) session.close();
        if (hibernate != null) hibernate.close();
        if (schema != null) admin.execute("drop schema " + schema + " cascade");
    }

    private void as(String id, String role) { CurrentUserContext.setForTests(id, List.of(role)); }

    private JsonNode data(org.springframework.test.web.servlet.ResultActions result) throws Exception {
        return mapper.readTree(result.andReturn().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8)).path("data");
    }

    private void place(String id, String name, String category, String address, String business, String record) {
        jdbc.update("insert into places(id,name,primary_category_id,address,latitude,longitude,business_status,record_status) values (?,?,?,?,?,?,?,?)",
                id, name, category, address, 10.7, 106.6, business, record);
    }

    private String approvedBranch(String address, double latitude, double longitude) {
        as("alice", "USER");
        var proposal = proposals.create(new ProposalRequest("The Coffee House", "cafe", List.of("restaurant-food"), List.of("img"),
                address, latitude, longitude), UUID.randomUUID().toString());
        as("moderator", "ADMIN");
        return proposals.approve(proposal.id(), new ProposalRequest.Decision("APPROVE", null), UUID.randomUUID().toString()).placeId();
    }

    private JsonNode post(String actor, String place, String type, Integer score) {
        as(actor, "USER");
        String review = score == null ? "" : ",\"review\":{\"authorScore\":" + score + "}";
        try {
            return typedPosts.create(mapper.readTree("{\"postType\":\"" + type + "\",\"visibility\":\"PUBLIC\",\"placeId\":\"" + place
                    + "\",\"content\":\"" + type + " at " + place + "\"" + review + "}"), UUID.randomUUID().toString());
        } catch (com.fasterxml.jackson.core.JsonProcessingException failure) {
            throw new IllegalStateException(failure);
        }
    }

    @Test
    void ac1CategoryApiListsExactlyTheThreeSupportedDomainsForGuests() throws Exception {
        var categories = data(mvc.perform(get("/api/categories")).andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true)));
        assertThat(categories.size()).isEqualTo(3);
        var ids = new ArrayList<String>();
        categories.forEach(category -> {
            ids.add(category.path("id").asText());
            assertThat(category.path("name").asText()).isNotBlank();
        });
        assertThat(ids).containsExactly("cafe", "fashion-store", "restaurant-food");
    }

    @Test
    void pb17Ac6CategoryAttributesApiListsExactTwelveSrsAttributesForGuestsAndRejectsUnknownCategory() throws Exception {
        var cafe = data(mvc.perform(get("/api/categories/cafe/attributes")).andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true)));
        var restaurant = data(mvc.perform(get("/api/categories/restaurant-food/attributes")).andExpect(status().isOk()));
        var fashion = data(mvc.perform(get("/api/categories/fashion-store/attributes")).andExpect(status().isOk()));

        var cafeIds = new ArrayList<String>();
        var cafeNames = new ArrayList<String>();
        cafe.forEach(item -> { cafeIds.add(item.path("id").asText()); cafeNames.add(item.path("name").asText()); });
        assertThat(cafeIds).containsExactly("drink-quality", "quiet-space", "service-quality", "study-work-friendly");
        assertThat(cafeNames).containsExactly(
                "Chất lượng đồ uống", "Không gian yên tĩnh", "Chất lượng phục vụ", "Phù hợp học tập/làm việc");

        var restaurantIds = new ArrayList<String>();
        var restaurantNames = new ArrayList<String>();
        restaurant.forEach(item -> { restaurantIds.add(item.path("id").asText()); restaurantNames.add(item.path("name").asText()); });
        assertThat(restaurantIds).containsExactly("comfortable-space", "food-quality", "hygiene", "staff-attitude");
        assertThat(restaurantNames).containsExactly(
                "Không gian thoải mái", "Chất lượng món ăn", "Vệ sinh", "Thái độ nhân viên");

        var fashionIds = new ArrayList<String>();
        var fashionNames = new ArrayList<String>();
        fashion.forEach(item -> { fashionIds.add(item.path("id").asText()); fashionNames.add(item.path("name").asText()); });
        assertThat(fashionIds).containsExactly("fitting-room-experience", "staff-attitude", "style-variety", "value-for-money");
        assertThat(fashionNames).containsExactly(
                "Trải nghiệm phòng thử", "Thái độ nhân viên", "Đa dạng mẫu mã", "Tương xứng giá – chất lượng");

        mvc.perform(get("/api/categories/missing/attributes")).andExpect(status().isNotFound());
    }

    @Test
    void ac1EveryPlaceHasOneSupportedPrimaryAndOnlyValidSecondaries() throws Exception {
        place("a", "Cafe A", "cafe", "1 Street", "ACTIVE", "ACTIVE");
        assertThatThrownBy(() -> place("bad", "Bar", "bar", "2 Street", "ACTIVE", "ACTIVE"))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.update("insert into places(id,name,address) values ('none','No category','x')"))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.update("insert into place_secondary_categories(place_id,category_id) values ('a','bar')"))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);

        as("moderator", "ADMIN");
        for (String invalid : new String[]{
                "{\"primaryCategoryId\":\"bar\"}",
                "{\"secondaryCategoryIds\":[\"bar\"]}",
                "{\"secondaryCategoryIds\":[\"cafe\"]}",
                "{\"secondaryCategoryIds\":[\"restaurant-food\",\"restaurant-food\"]}",
                "{\"primaryCategoryId\":\"\"}",
                "{\"primaryCategoryId\":[\"cafe\",\"fashion-store\"]}"}) {
            mvc.perform(patch("/api/places/a").contentType("application/json").content(invalid)).andExpect(status().isBadRequest());
        }
        mvc.perform(get("/api/places/a")).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.primaryCategoryId").value("cafe"))
                .andExpect(jsonPath("$.data.secondaryCategoryIds.length()").value(0));

        mvc.perform(patch("/api/places/a").contentType("application/json").content("{\"secondaryCategoryIds\":[\"restaurant-food\"]}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.primaryCategoryId").value("cafe"))
                .andExpect(jsonPath("$.data.secondaryCategoryIds[0]").value("restaurant-food"));
        // A new primary that is already a secondary would leave the Place with the same domain twice.
        mvc.perform(patch("/api/places/a").contentType("application/json").content("{\"primaryCategoryId\":\"restaurant-food\"}"))
                .andExpect(status().isBadRequest());
        mvc.perform(patch("/api/places/a").contentType("application/json")
                        .content("{\"primaryCategoryId\":\"fashion-store\",\"secondaryCategoryIds\":[\"cafe\"]}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.primaryCategoryId").value("fashion-store"))
                .andExpect(jsonPath("$.data.secondaryCategoryIds[0]").value("cafe"));
    }

    @Test
    void ac2BranchesOfOneBrandKeepTheirOwnIdAddressPinPostsAndScore() throws Exception {
        String first = approvedBranch("86 Cao Thắng, Q.3", 10.7712, 106.6801);
        String second = approvedBranch("268 Lý Thường Kiệt, Q.10", 10.7726, 106.6576);
        assertThat(first).isNotEqualTo(second);
        assertThat(jdbc.queryForObject("select count(*) from places where name='The Coffee House'", Long.class)).isEqualTo(2);

        CurrentUserContext.clearForTests();
        mvc.perform(get("/api/places/" + first)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.name").value("The Coffee House"))
                .andExpect(jsonPath("$.data.location.address").value("86 Cao Thắng, Q.3"))
                .andExpect(jsonPath("$.data.location.latitude").value(10.7712))
                .andExpect(jsonPath("$.data.secondaryCategoryIds[0]").value("restaurant-food"));
        mvc.perform(get("/api/places/" + second)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.location.address").value("268 Lý Thường Kiệt, Q.10"))
                .andExpect(jsonPath("$.data.location.longitude").value(106.6576));

        String firstReview = post("alice", first, "REVIEW", 5).path("postId").asText();
        String firstShare = post("bob", first, "SHARE", null).path("postId").asText();
        String secondReview = post("carol", second, "REVIEW", 2).path("postId").asText();
        CurrentUserContext.clearForTests();
        mvc.perform(get("/api/places/" + first + "/rating")).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.rating").value(5.0)).andExpect(jsonPath("$.data.nReview").value(1));
        mvc.perform(get("/api/places/" + second + "/rating")).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.rating").value(2.0)).andExpect(jsonPath("$.data.nReview").value(1));
        var firstPosts = new HashSet<String>();
        data(mvc.perform(get("/api/places/" + first + "/posts")).andExpect(status().isOk())).path("content")
                .forEach(item -> firstPosts.add(item.path("id").asText()));
        assertThat(firstPosts).containsExactlyInAnyOrder(firstReview, firstShare);
        mvc.perform(get("/api/places/" + second + "/posts")).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content.length()").value(1))
                .andExpect(jsonPath("$.data.content[0].id").value(secondReview));
        mvc.perform(get("/api/places").param("q", "Coffee House")).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalElements").value(2));
    }

    @Test
    void ac3PagingIsStableWithoutDuplicatesOrGapsAndNeverLeaksUnapprovedData() throws Exception {
        var visible = new HashSet<String>();
        String[] categories = {"cafe", "restaurant-food", "fashion-store"};
        String[] statuses = {"ACTIVE", "TEMPORARILY_CLOSED", "PERMANENTLY_CLOSED"};
        for (int i = 0; i < 23; i++) {
            // Many identical names force the id tie-breaker to keep the order total.
            String id = "p-" + String.format("%02d", (i * 7) % 23);
            place(id, i % 3 == 0 ? "Chi nhánh" : "Place " + (i % 5), categories[i % 3], "Address " + i, statuses[i % 3], "ACTIVE");
            visible.add(id);
        }
        place("archived", "Chi nhánh", "cafe", "Old", "ACTIVE", "ARCHIVED");
        place("merged", "Chi nhánh", "cafe", "Merged", "ACTIVE", "MERGED");
        jdbc.update("insert into place_proposals(id,proposer_id,name,primary_category_id,address) values ('pending','alice','Secret pending','cafe','Hidden')");

        var seen = new ArrayList<String>();
        for (int page = 0; ; page++) {
            var body = data(mvc.perform(get("/api/places").param("page", String.valueOf(page)).param("size", "5")).andExpect(status().isOk()));
            assertThat(body.path("totalElements").asLong()).isEqualTo(23);
            assertThat(body.path("totalPages").asInt()).isEqualTo(5);
            body.path("content").forEach(item -> {
                seen.add(item.path("id").asText());
                var fields = new HashSet<String>();
                item.fieldNames().forEachRemaining(fields::add);
                // PB-67 adds the declared price level and area: public facts of the Place used by the filters.
                assertThat(fields).as("public Place shape only").containsExactlyInAnyOrder(
                        "id", "name", "primaryCategoryId", "secondaryCategoryIds", "businessStatus", "recordStatus", "location",
                        "priceLevel", "areaId");
                assertThat(item.path("recordStatus").asText()).isEqualTo("ACTIVE");
            });
            if (body.path("last").asBoolean()) break;
        }
        assertThat(seen).doesNotHaveDuplicates().hasSize(23);
        assertThat(new HashSet<>(seen)).isEqualTo(visible);
        var again = new ArrayList<String>();
        for (int page = 0; page < 5; page++) {
            data(mvc.perform(get("/api/places").param("page", String.valueOf(page)).param("size", "5"))).path("content")
                    .forEach(item -> again.add(item.path("id").asText()));
        }
        assertThat(again).as("repeat reads give the same order").isEqualTo(seen);

        var fashion = new ArrayList<String>();
        for (int page = 0; page < 3; page++) {
            data(mvc.perform(get("/api/places").param("categoryId", "fashion-store").param("page", String.valueOf(page)).param("size", "3")))
                    .path("content").forEach(item -> fashion.add(item.path("id").asText()));
        }
        assertThat(fashion).doesNotHaveDuplicates()
                .hasSize(jdbc.queryForObject("select count(*) from places where primary_category_id='fashion-store' and record_status='ACTIVE'", Integer.class));
        mvc.perform(get("/api/places").param("page", "9").param("size", "5")).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content.length()").value(0));
        mvc.perform(get("/api/places").param("q", "Secret")).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalElements").value(0));
        mvc.perform(get("/api/places").param("q", "Old")).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalElements").value(0));

        for (String hidden : new String[]{"missing", "archived", "merged", "pending"}) {
            mvc.perform(get("/api/places/" + hidden)).andExpect(status().isNotFound());
            mvc.perform(get("/api/places/" + hidden + "/rating")).andExpect(status().isNotFound());
            mvc.perform(get("/api/places/" + hidden + "/posts")).andExpect(status().isNotFound());
        }
        for (String[] invalid : new String[][]{{"page", "-1"}, {"size", "0"}, {"size", "101"}, {"page", "x"}}) {
            mvc.perform(get("/api/places").param(invalid[0], invalid[1])).andExpect(status().isBadRequest());
        }
    }

    @Test
    void ac4OnlyAdminsChangeStatusAndAChangeToBranchADoesNotTouchBranchB() throws Exception {
        place("branch-a", "Brand", "cafe", "Address A", "ACTIVE", "ACTIVE");
        place("branch-b", "Brand", "cafe", "Address B", "ACTIVE", "ACTIVE");
        String statusPatch = "{\"businessStatus\":\"TEMPORARILY_CLOSED\"}";

        mvc.perform(patch("/api/places/branch-a").contentType("application/json").content(statusPatch))
                .andExpect(status().isUnauthorized());
        as("member", "USER");
        mvc.perform(patch("/api/places/branch-a").contentType("application/json").content(statusPatch))
                .andExpect(status().isForbidden());
        mvc.perform(patch("/api/places/branch-a").contentType("application/json")
                        .content("{\"name\":\"Hijacked\",\"location\":{\"address\":\"Elsewhere\",\"latitude\":1,\"longitude\":1}}"))
                .andExpect(status().isForbidden());
        assertThat(jdbc.queryForMap("select name,address,business_status from places where id='branch-a'"))
                .containsEntry("name", "Brand").containsEntry("address", "Address A").containsEntry("business_status", "ACTIVE");

        as("moderator", "ADMIN");
        mvc.perform(patch("/api/places/branch-a").contentType("application/json").content(statusPatch))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.businessStatus").value("TEMPORARILY_CLOSED"));
        mvc.perform(patch("/api/places/branch-a").contentType("application/json").content("{\"businessStatus\":\"RELOCATED\"}"))
                .andExpect(status().isBadRequest());
        mvc.perform(patch("/api/places/branch-a").contentType("application/json")
                        .content("{\"name\":\"Brand - Q3\",\"location\":{\"address\":\"New A\",\"latitude\":10.8,\"longitude\":106.7}}"))
                .andExpect(status().isOk());
        assertThat(jdbc.queryForMap("select name,address,latitude,business_status from places where id='branch-b'"))
                .containsEntry("name", "Brand").containsEntry("address", "Address B")
                .containsEntry("latitude", 10.7).containsEntry("business_status", "ACTIVE");

        // The stored status drives the posting/Review modules (PB-16 decision table).
        assertThatThrownBy(() -> post("alice", "branch-a", "REVIEW", 4)).isInstanceOfSatisfying(PostPayloadFailure.class,
                failure -> assertThat(failure.code()).isEqualTo("PLACE_CLOSED"));
        assertThat(post("alice", "branch-a", "SHARE", null).path("publishStatus").asText()).isEqualTo("PUBLISHED");
        assertThat(post("alice", "branch-b", "REVIEW", 4).path("publishStatus").asText()).isEqualTo("PUBLISHED");

        as("moderator", "ADMIN");
        mvc.perform(patch("/api/places/branch-a").contentType("application/json").content("{\"businessStatus\":\"PERMANENTLY_CLOSED\"}"))
                .andExpect(status().isOk());
        assertThatThrownBy(() -> post("bob", "branch-a", "SHARE", null)).isInstanceOfSatisfying(PostPayloadFailure.class,
                failure -> assertThat(failure.code()).isEqualTo("PLACE_CLOSED"));
        CurrentUserContext.clearForTests();
        mvc.perform(get("/api/places/branch-a")).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.businessStatus").value("PERMANENTLY_CLOSED"))
                .andExpect(jsonPath("$.data.name").value("Brand - Q3"));
        mvc.perform(get("/api/places/branch-b")).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.businessStatus").value("ACTIVE"))
                .andExpect(jsonPath("$.data.name").value("Brand"));
        assertThat(Set.of("branch-a", "branch-b")).allSatisfy(id ->
                assertThat(jdbc.queryForObject("select count(*) from places where id=?", Integer.class, id)).isOne());
    }

    @Test
    void pb63Ac5AndAc6_profileNeverLeaksFriendsReviewOrShareWhilePlaceShowsAnonymousReadOnlyProjection() throws Exception {
        place("place-p", "Quan P", "cafe", "123 Le Loi", "ACTIVE", "ACTIVE");
        as("alice", "USER");
        String publicShare = typedPosts.create(mapper.readTree(
                "{\"postType\":\"SHARE\",\"visibility\":\"PUBLIC\",\"placeId\":\"place-p\",\"content\":\"Public share\"}"),
                UUID.randomUUID().toString()).path("postId").asText();
        String friendsShare = typedPosts.create(mapper.readTree(
                "{\"postType\":\"SHARE\",\"visibility\":\"FRIENDS\",\"placeId\":\"place-p\",\"content\":\"Friends share\"}"),
                UUID.randomUUID().toString()).path("postId").asText();
        String friendsReview = typedPosts.create(mapper.readTree(
                "{\"postType\":\"REVIEW\",\"visibility\":\"FRIENDS\",\"placeId\":\"place-p\",\"content\":\"Friends review at P\",\"review\":{\"authorScore\":5}}"),
                UUID.randomUUID().toString()).path("postId").asText();
        session.clear();

        when(relationships.get("alice", "follower-b")).thenReturn(new PostRelationshipClient.Relationship(false, false));
        when(relationships.get("alice", "friend-c")).thenReturn(new PostRelationshipClient.Relationship(false, true));
        when(relationships.get("alice", "blocked-d")).thenReturn(new PostRelationshipClient.Relationship(true, false));

        // Follow-only outsider B opening Alice's profile sees ONLY publicShare (never REVIEW FRIENDS or SHARE FRIENDS).
        as("follower-b", "USER");
        var followerProfilePosts = data(mvc.perform(get("/api/posts/author/alice")).andExpect(status().isOk())).path("content");
        assertThat(followerProfilePosts.size()).isEqualTo(1);
        assertThat(followerProfilePosts.get(0).path("id").asText()).isEqualTo(publicShare);

        // Follow-only outsider B opening Place P sees REVIEW FRIENDS ONLY as ANONYMOUS_READ_ONLY (no authorId/mediaUrls), and never SHARE FRIENDS.
        var followerPlaceReviews = data(mvc.perform(get("/api/places/place-p/posts").param("postType", "REVIEW"))
                .andExpect(status().isOk())).path("content");
        assertThat(followerPlaceReviews.size()).isEqualTo(1);
        var anonReview = followerPlaceReviews.get(0);
        assertThat(anonReview.path("postId").asText()).isEqualTo(friendsReview);
        assertThat(anonReview.path("accessMode").asText()).isEqualTo("ANONYMOUS_READ_ONLY");
        assertThat(anonReview.path("author").isNull()).isTrue();
        assertThat(anonReview.path("authorDisplay").asText()).isEqualTo("Người dùng ẩn danh");
        assertThat(anonReview.has("authorId")).isFalse();
        assertThat(anonReview.has("mediaUrls")).isFalse();
        assertThat(anonReview.path("permissions").path("canViewAuthor").asBoolean()).isFalse();
        assertThat(anonReview.path("permissions").path("canReact").asBoolean()).isFalse();
        assertThat(anonReview.path("permissions").path("canComment").asBoolean()).isFalse();
        assertThat(anonReview.path("permissions").path("canRate").asBoolean()).isFalse();

        var followerPlaceShares = data(mvc.perform(get("/api/places/place-p/posts").param("postType", "SHARE"))
                .andExpect(status().isOk())).path("content");
        assertThat(followerPlaceShares.size()).isEqualTo(1);
        assertThat(followerPlaceShares.get(0).path("postId").asText()).isEqualTo(publicShare);

        // Accepted friend C sees all 3 on Profile and FULL projection at Place.
        as("friend-c", "USER");
        var friendProfileIds = new HashSet<String>();
        data(mvc.perform(get("/api/posts/author/alice")).andExpect(status().isOk())).path("content")
                .forEach(item -> friendProfileIds.add(item.path("id").asText()));
        assertThat(friendProfileIds).containsExactlyInAnyOrder(publicShare, friendsShare, friendsReview);

        var friendPlaceReviews = data(mvc.perform(get("/api/places/place-p/posts").param("postType", "REVIEW"))
                .andExpect(status().isOk())).path("content");
        assertThat(friendPlaceReviews.get(0).path("accessMode").asText()).isEqualTo("FULL");
        assertThat(friendPlaceReviews.get(0).path("author").path("id").asText()).isEqualTo("alice");

        // Blocked user D sees no posts on Alice's Profile and none at Place P.
        as("blocked-d", "USER");
        mvc.perform(get("/api/posts/author/alice")).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content.length()").value(0));
        mvc.perform(get("/api/places/place-p/posts")).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content.length()").value(0));
    }
}
