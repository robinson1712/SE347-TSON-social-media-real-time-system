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
import org.springframework.aop.framework.ProxyFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionInterceptor;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import java.util.function.Consumer;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** PB-50: TEMPORARILY_CLOSED / PERMANENTLY_CLOSED rules on every write path in post-service. */
@EnabledIfEnvironmentVariable(named = "POST_TEST_POSTGRES_URL", matches = "jdbc:postgresql:.*")
class PlaceClosedRulesPostgresTest {
    private final ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
    private final PostAccountClient accounts = mock(PostAccountClient.class);
    private final PostRelationshipClient relationships = mock(PostRelationshipClient.class);
    private final Instant now = Instant.parse("2026-11-21T00:00:00Z");
    private JdbcTemplate jdbc;
    private JdbcTemplate admin;
    private String schema;
    private PlaceLinkedPostService service;
    private MockMvc mvc;

    @BeforeEach
    void setup() {
        String url = System.getenv("POST_TEST_POSTGRES_URL");
        String user = System.getenv().getOrDefault("POST_TEST_POSTGRES_USER", "postgres");
        String password = System.getenv().getOrDefault("POST_TEST_POSTGRES_PASSWORD", "");
        admin = new JdbcTemplate(new DriverManagerDataSource(url, user, password));
        schema = "place_closed_" + UUID.randomUUID().toString().replace("-", "");
        admin.execute("create schema " + schema);
        Flyway.configure().dataSource(url, user, password).defaultSchema(schema).load().migrate();
        var dataSource = new DriverManagerDataSource(url + (url.contains("?") ? "&" : "?") + "currentSchema=" + schema, user, password);
        jdbc = new JdbcTemplate(dataSource);
        var target = new PlaceLinkedPostService(new PlaceLinkedPostRepository(jdbc, schema), mock(PostMediaClient.class),
                accounts, relationships, mapper, Clock.fixed(now, ZoneOffset.UTC));
        var proxy = new ProxyFactory(target);
        proxy.addAdvice(new TransactionInterceptor(new DataSourceTransactionManager(dataSource), new AnnotationTransactionAttributeSource()));
        service = (PlaceLinkedPostService) proxy.getProxy();
        mvc = MockMvcBuilders.standaloneSetup(new PostController(mock(PostService.class), mapper, service))
                .setControllerAdvice(new PostPayloadExceptionHandler(), new com.socialapp.common.exception.GlobalExceptionHandler()).build();
        jdbc.update("insert into places(id,name,primary_category_id) values ('place','Cafe','cafe')");
        when(accounts.get(anyString())).thenAnswer(call -> ApiResponse.success(new PostAccountClient.Account(call.getArgument(0), "ACTIVE")));
        when(relationships.get(anyString(), anyString())).thenReturn(new PostRelationshipClient.Relationship(false, true));
        CurrentUserContext.setForTests("actor", List.of("USER"));
    }

    @AfterEach
    void cleanup() {
        CurrentUserContext.clearForTests();
        if (schema != null) admin.execute("drop schema " + schema + " cascade");
    }

    @Test
    void ac1TemporarilyClosedAcceptsNewShareOnlyAndKeepsRating() throws Exception {
        jdbc.update("insert into place_rating_summary(place_id,rating,review_count) values ('place',4.2500,4)");
        setStatus("TEMPORARILY_CLOSED");

        assertThat(service.create(body("SHARE"), "share").path("publishStatus").asText()).isEqualTo("PUBLISHED");
        assertClosed(() -> service.create(body("REVIEW"), "review"), "TEMPORARILY_CLOSED");

        assertThat(count("posts where post_type='REVIEW'")).isZero();
        assertThat(count("review_creation_ledger")).isZero();
        assertThat(jdbc.queryForObject("select rating from place_rating_summary", java.math.BigDecimal.class))
                .isEqualByComparingTo("4.25");
        assertThat(jdbc.queryForObject("select review_count from place_rating_summary", Integer.class)).isEqualTo(4);
    }

    @Test
    void ac2Ac3PermanentlyClosedIsReadOnlyOnEveryWritePath() throws Exception {
        String share = service.create(body("SHARE"), "old-share").path("postId").asText();
        String review = service.create(body("REVIEW"), "old-review").path("postId").asText();
        long outbox = count("post_outbox");
        setStatus("PERMANENTLY_CLOSED");

        // Read: history stays readable with interaction permissions turned off.
        for (String id : List.of(share, review)) {
            mvc.perform(get("/api/posts/" + id)).andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.postId").value(id))
                    .andExpect(jsonPath("$.data.permissions.canComment").value(false))
                    .andExpect(jsonPath("$.data.permissions.canReact").value(false));
        }

        // New Posts of either type.
        mvc.perform(post("/api/posts").header("Idempotency-Key", "new-share").contentType("application/json")
                        .content(body("SHARE").toString()))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("PLACE_CLOSED"))
                .andExpect(jsonPath("$.details.businessStatus").value("PERMANENTLY_CLOSED"));
        assertClosed(() -> service.create(body("REVIEW"), "new-review"), "PERMANENTLY_CLOSED");

        // Edits of existing Posts.
        mvc.perform(patch("/api/posts/" + share + "/visibility").header("Idempotency-Key", "edit")
                        .contentType("application/json").content("{\"expectedVersion\":1,\"visibility\":\"PUBLIC\"}"))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("PLACE_CLOSED"));

        assertThat(count("posts")).isEqualTo(2);
        assertThat(count("post_outbox")).isEqualTo(outbox);
        assertThat(jdbc.queryForObject("select privacy from posts where id=?", String.class, share)).isEqualTo("FRIENDS");
        assertThat(jdbc.queryForObject("select version from posts where id=?", Long.class, share)).isEqualTo(1L);

        // Comment / reaction / rating callers get a readable target flagged as closed.
        withLegacyService(legacy -> {
            for (String id : List.of(share, review)) {
                var access = legacy.commentAccess(id, "friend");
                assertThat(access.exists()).isTrue();
                assertThat(access.accessible()).as("history stays readable").isTrue();
                assertThat(access.interactionClosed()).as("new interactions refused").isTrue();
            }
        });
    }

    @Test
    void ac4StatusIsCheckedAtWriteTimeNotFromTheStaleSession() throws Exception {
        String share = service.create(body("SHARE"), "share").path("postId").asText();
        // The stale session loaded the Post while the Place was ACTIVE.
        assertThat(service.read(share, "friend").orElseThrow().path("permissions").path("canComment").asBoolean()).isTrue();
        withLegacyService(legacy -> assertThat(legacy.commentAccess(share, "friend").interactionClosed()).isFalse());

        setStatus("PERMANENTLY_CLOSED"); // admin closes the Place meanwhile

        assertClosed(() -> service.create(body("REVIEW"), "stale-review"), "PERMANENTLY_CLOSED");
        withLegacyService(legacy -> assertThat(legacy.commentAccess(share, "friend").interactionClosed()).isTrue());
        assertThat(count("posts where post_type='REVIEW'")).isZero();
        assertThat(count("post_outbox")).isEqualTo(1);
    }

    @Test
    void placeWriteGuardDecisionTable() {
        assertThat(PlaceWriteGuard.allows("ACTIVE", PlaceWriteGuard.Write.CREATE_REVIEW)).isTrue();
        assertThat(PlaceWriteGuard.allows("TEMPORARILY_CLOSED", PlaceWriteGuard.Write.CREATE_SHARE)).isTrue();
        assertThat(PlaceWriteGuard.allows("TEMPORARILY_CLOSED", PlaceWriteGuard.Write.EDIT)).isTrue();
        assertThat(PlaceWriteGuard.allows("TEMPORARILY_CLOSED", PlaceWriteGuard.Write.INTERACT)).isTrue();
        assertThat(PlaceWriteGuard.allows("TEMPORARILY_CLOSED", PlaceWriteGuard.Write.CREATE_REVIEW)).isFalse();
        for (String closed : List.of("PERMANENTLY_CLOSED", "RELOCATED")) {
            for (var write : PlaceWriteGuard.Write.values()) {
                assertThat(PlaceWriteGuard.allows(closed, write)).as(closed + " " + write).isFalse();
            }
        }
    }

    private void withLegacyService(Consumer<PostService> check) {
        try (var factory = new org.hibernate.cfg.Configuration()
                .addAnnotatedClass(com.socialapp.post.entity.Post.class)
                .setPhysicalNamingStrategy(new org.hibernate.boot.model.naming.CamelCaseToUnderscoresNamingStrategy())
                .setProperty("hibernate.connection.url", System.getenv("POST_TEST_POSTGRES_URL"))
                .setProperty("hibernate.connection.username", System.getenv().getOrDefault("POST_TEST_POSTGRES_USER", "postgres"))
                .setProperty("hibernate.connection.password", System.getenv().getOrDefault("POST_TEST_POSTGRES_PASSWORD", ""))
                .setProperty("hibernate.default_schema", schema)
                .buildSessionFactory(); var session = factory.openSession()) {
            var repository = new org.springframework.data.jpa.repository.support.JpaRepositoryFactory(session)
                    .getRepository(com.socialapp.post.repository.PostRepository.class);
            var friends = mock(com.socialapp.post.client.UserServiceClient.class);
            when(friends.getFriendIds("actor")).thenReturn(List.of("friend"));
            var legacy = new PostService(repository, null, friends, null);
            ReflectionTestUtils.setField(legacy, "typedRelationships", relationships);
            check.accept(legacy);
        }
    }

    private void setStatus(String status) {
        jdbc.update("update places set business_status=?", status);
    }

    private JsonNode body(String type) throws Exception {
        return mapper.readTree("{\"postType\":\"" + type + "\",\"visibility\":\"FRIENDS\",\"placeId\":\"place\","
                + "\"content\":\"Nice cafe\"" + (type.equals("REVIEW") ? ",\"review\":{\"authorScore\":5}" : "") + "}");
    }

    private long count(String tableAndWhere) {
        return jdbc.queryForObject("select count(*) from " + tableAndWhere, Long.class);
    }

    private void assertClosed(org.assertj.core.api.ThrowableAssert.ThrowingCallable action, String businessStatus) {
        assertThatThrownBy(action).isInstanceOfSatisfying(PostPayloadFailure.class, failure -> {
            assertThat(failure.status()).isEqualTo(409);
            assertThat(failure.code()).isEqualTo("PLACE_CLOSED");
            assertThat(failure.details()).containsEntry("businessStatus", businessStatus);
        });
    }
}
