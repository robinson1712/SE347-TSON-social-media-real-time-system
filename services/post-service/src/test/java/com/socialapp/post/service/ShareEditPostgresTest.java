package com.socialapp.post.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.post.client.PostAccountClient;
import com.socialapp.post.client.PostMediaClient;
import com.socialapp.post.client.PostRelationshipClient;
import com.socialapp.post.controller.PostPayloadExceptionHandler;
import com.socialapp.post.controller.ShareEditController;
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

/** PB-53: PATCH /api/shares/{id} — two shared edits for content and media. */
@EnabledIfEnvironmentVariable(named = "POST_TEST_POSTGRES_URL", matches = "jdbc:postgresql:.*")
class ShareEditPostgresTest {
    private final ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
    private final PostAccountClient accounts = mock(PostAccountClient.class);
    private final PostMediaClient media = mock(PostMediaClient.class);
    private final PostRelationshipClient relationships = mock(PostRelationshipClient.class);
    private final Instant now = Instant.parse("2026-11-21T00:00:00Z");
    private JdbcTemplate jdbc;
    private JdbcTemplate admin;
    private String schema;
    private PlaceLinkedPostService creator;
    private ShareEditService shares;
    private MockMvc mvc;

    @BeforeEach
    void setup() {
        String url = System.getenv("POST_TEST_POSTGRES_URL");
        String user = System.getenv().getOrDefault("POST_TEST_POSTGRES_USER", "postgres");
        String password = System.getenv().getOrDefault("POST_TEST_POSTGRES_PASSWORD", "");
        admin = new JdbcTemplate(new DriverManagerDataSource(url, user, password));
        schema = "share_edit_" + UUID.randomUUID().toString().replace("-", "");
        admin.execute("create schema " + schema);
        Flyway.configure().dataSource(url, user, password).defaultSchema(schema).load().migrate();
        var dataSource = new DriverManagerDataSource(url + (url.contains("?") ? "&" : "?") + "currentSchema=" + schema, user, password);
        jdbc = new JdbcTemplate(dataSource);
        var repository = new PlaceLinkedPostRepository(jdbc, schema);
        var transactions = new TransactionInterceptor(new DataSourceTransactionManager(dataSource), new AnnotationTransactionAttributeSource());
        creator = proxy(new PlaceLinkedPostService(repository, media, accounts, relationships, mapper, Clock.fixed(now, ZoneOffset.UTC)), transactions);
        shares = proxy(new ShareEditService(repository, new TypedEditSupport(repository, accounts, media, mapper),
                Clock.fixed(now.plusSeconds(60), ZoneOffset.UTC)), transactions);
        mvc = MockMvcBuilders.standaloneSetup(new ShareEditController(shares))
                .setControllerAdvice(new PostPayloadExceptionHandler(), new com.socialapp.common.exception.GlobalExceptionHandler()).build();
        jdbc.update("insert into places(id,name,primary_category_id) values ('place','Cafe','cafe'),('other-place','Cafe 2','cafe')");
        when(accounts.get(anyString())).thenAnswer(call -> ApiResponse.success(new PostAccountClient.Account(call.getArgument(0), "ACTIVE")));
        when(relationships.get(anyString(), anyString())).thenReturn(new PostRelationshipClient.Relationship(false, true));
        for (String id : List.of("m1", "m2")) {
            when(media.get(id)).thenReturn(ApiResponse.success(new PostMediaClient.Media(id, "actor", "https://media/" + id, "image/jpeg")));
        }
        when(media.get("foreign")).thenReturn(ApiResponse.success(new PostMediaClient.Media("foreign", "other", "https://media/f", "image/jpeg")));
        CurrentUserContext.setForTests("actor", List.of("USER"));
    }

    @SuppressWarnings("unchecked")
    private static <T> T proxy(T target, TransactionInterceptor transactions) {
        var factory = new ProxyFactory(target);
        factory.setProxyTargetClass(true);
        factory.addAdvice(transactions);
        return (T) factory.getProxy();
    }

    @AfterEach
    void cleanup() {
        CurrentUserContext.clearForTests();
        if (schema != null) admin.execute("drop schema " + schema + " cascade");
    }

    @Test
    void ac4TwoSharedEditsThenLimitAndReviewCounterUntouched() throws Exception {
        String review = create("REVIEW", "other-place", "review");
        String share = create("SHARE", "place", "share");

        send(share, "k1", "{\"expectedVersion\":1,\"content\":\"Lần 1\"}").andExpect(status().isOk())
                .andExpect(jsonPath("$.data.postId").value(share))
                .andExpect(jsonPath("$.data.editCount").value(1))
                .andExpect(jsonPath("$.data.remainingEdits").value(1))
                .andExpect(jsonPath("$.data.version").value(2));
        send(share, "k2", "{\"expectedVersion\":2,\"content\":\"Lần 2\",\"mediaIds\":[\"m1\",\"m2\"]}").andExpect(status().isOk())
                .andExpect(jsonPath("$.data.editCount").value(2)) // content + media in one save = one edit
                .andExpect(jsonPath("$.data.remainingEdits").value(0))
                .andExpect(jsonPath("$.data.version").value(3));
        send(share, "k3", "{\"expectedVersion\":3,\"mediaIds\":[\"m1\"]}").andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("SHARE_EDIT_LIMIT_REACHED"))
                .andExpect(jsonPath("$.details.editCount").value(2));

        assertThat(jdbc.queryForObject("select content from posts where id=?", String.class, share)).isEqualTo("Lần 2");
        assertThat(jdbc.queryForList("select media_url from post_media_urls where post_id=? order by media_url", String.class, share))
                .containsExactly("https://media/m1", "https://media/m2");
        assertThat(jdbc.queryForObject("select edit_count from posts where id=?", Integer.class, share)).isEqualTo(2);
        assertThat(jdbc.queryForObject("select edit_count from review_data where post_id=?", Integer.class, review)).isZero();
    }

    @Test
    void ac1NoOpDoesNotSpendAndRetryWithSameKeyWritesOnce() throws Exception {
        String share = create("SHARE", "place", "share");
        jdbc.update("update posts set edit_count=1, version=2 where id=?", share);

        send(share, "noop", "{\"expectedVersion\":2,\"content\":\"Nice cafe\"}").andExpect(status().isOk())
                .andExpect(jsonPath("$.data.editCount").value(1))
                .andExpect(jsonPath("$.data.remainingEdits").value(1))
                .andExpect(jsonPath("$.data.version").value(2));

        String body = "{\"expectedVersion\":2,\"content\":\"Sửa thật\"}";
        String first = send(share, "real", body).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.editCount").value(2)).andReturn().getResponse().getContentAsString();
        String retry = send(share, "real", body).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.editCount").value(2)).andReturn().getResponse().getContentAsString();
        assertThat(mapper.readTree(retry).path("data")).isEqualTo(mapper.readTree(first).path("data"));
        assertThat(jdbc.queryForObject("select version from posts where id=?", Long.class, share)).isEqualTo(3L);

        send(share, "real", "{\"expectedVersion\":2,\"content\":\"Khác\"}").andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("IDEMPOTENCY_KEY_REUSED"));
    }

    @Test
    void ac2ConcurrentLastEditCommitsOnlyOnce() throws Exception {
        String share = create("SHARE", "place", "share");
        jdbc.update("update posts set edit_count=1, version=2 where id=?", share);
        var executor = Executors.newFixedThreadPool(2);
        var ready = new CountDownLatch(2);
        try {
            List<Callable<Object>> tabs = new ArrayList<>();
            for (String tab : List.of("tab-a", "tab-b")) {
                tabs.add(() -> {
                    CurrentUserContext.setForTests("actor", List.of("USER"));
                    try {
                        ready.countDown();
                        ready.await(10, TimeUnit.SECONDS);
                        return shares.patch(share, mapper.readTree("{\"expectedVersion\":2,\"content\":\"" + tab + "\"}"), tab);
                    } catch (PostPayloadFailure failure) {
                        return failure;
                    } finally { CurrentUserContext.clearForTests(); }
                });
            }
            var results = new ArrayList<Object>();
            for (var future : executor.invokeAll(tabs, 30, TimeUnit.SECONDS)) results.add(future.get());
            assertThat(results.stream().filter(JsonNode.class::isInstance)).hasSize(1);
            assertThat(results.stream().filter(PostPayloadFailure.class::isInstance).map(r -> ((PostPayloadFailure) r).code()))
                    .singleElement().isIn("CONCURRENT_MODIFICATION", "SHARE_EDIT_LIMIT_REACHED");
            assertThat(jdbc.queryForObject("select edit_count from posts where id=?", Integer.class, share)).isEqualTo(2);
            assertThat(jdbc.queryForObject("select version from posts where id=?", Long.class, share)).isEqualTo(3L);
        } finally { executor.shutdownNow(); }
    }

    @Test
    void ac3PlaceIdAndPostTypeAreImmutable() throws Exception {
        String share = create("SHARE", "place", "share");
        for (String forged : List.of("\"placeId\":\"other-place\"", "\"postType\":\"REVIEW\"")) {
            send(share, "forged-" + forged.length(), "{\"expectedVersion\":1,\"content\":\"x\"," + forged + "}")
                    .andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.code").value("INVALID_POST_PAYLOAD"));
        }
        var row = jdbc.queryForMap("select place_id, post_type, edit_count, version, content from posts where id=?", share);
        assertThat(row).containsEntry("place_id", "place").containsEntry("post_type", "SHARE")
                .containsEntry("edit_count", 0).containsEntry("version", 1L).containsEntry("content", "Nice cafe");
    }

    @Test
    void ac5ShareHasNoReviewCooldownAndDoesNotTouchReviewEdits() throws Exception {
        String review = create("REVIEW", "place", "review");
        String first = create("SHARE", "place", "share-1");
        String second = create("SHARE", "place", "share-2");
        assertThat(List.of(first, second)).doesNotHaveDuplicates();
        assertThat(jdbc.queryForObject("select count(*) from posts where post_type='SHARE' and publish_status='PUBLISHED'", Long.class)).isEqualTo(2);
        send(first, "edit", "{\"expectedVersion\":1,\"content\":\"Sửa\"}").andExpect(status().isOk());
        assertThat(jdbc.queryForObject("select edit_count from posts where id=?", Integer.class, second)).isZero();
        assertThat(jdbc.queryForObject("select edit_count from review_data where post_id=?", Integer.class, review)).isZero();
    }

    @Test
    void guardsAuthorVersionPlaceTypeMediaAndKey() throws Exception {
        String share = create("SHARE", "place", "share");
        String review = create("REVIEW", "other-place", "review");

        send(share, "stale", "{\"expectedVersion\":7,\"content\":\"x\"}").andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CONCURRENT_MODIFICATION")).andExpect(jsonPath("$.details.currentVersion").value(1));
        send(review, "wrong-type", "{\"expectedVersion\":1,\"content\":\"x\"}").andExpect(status().isNotFound());
        send(share, "foreign-media", "{\"expectedVersion\":1,\"mediaIds\":[\"foreign\"]}").andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));
        send(share, "empty", "{\"expectedVersion\":1}").andExpect(status().isUnprocessableEntity());
        mvc.perform(patch("/api/shares/" + share).contentType("application/json").content("{\"expectedVersion\":1,\"content\":\"x\"}"))
                .andExpect(status().isBadRequest());

        CurrentUserContext.setForTests("intruder", List.of("USER"));
        send(share, "intruder", "{\"expectedVersion\":1,\"content\":\"x\"}").andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));
        CurrentUserContext.setForTests("actor", List.of("USER"));

        jdbc.update("update places set business_status='PERMANENTLY_CLOSED' where id='place'");
        send(share, "closed", "{\"expectedVersion\":1,\"content\":\"x\"}").andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("PLACE_CLOSED"));
        assertThat(jdbc.queryForMap("select edit_count, version from posts where id=?", share))
                .containsEntry("edit_count", 0).containsEntry("version", 1L);
    }

    @Test
    void temporarilyClosedPlaceStillAllowsShareEdits() throws Exception {
        String share = create("SHARE", "place", "share");
        jdbc.update("update places set business_status='TEMPORARILY_CLOSED' where id='place'");
        send(share, "temp", "{\"expectedVersion\":1,\"content\":\"Tạm đóng\"}").andExpect(status().isOk())
                .andExpect(jsonPath("$.data.editCount").value(1));
    }

    @Test
    void sharePatchValidatorRejectsUnknownFields() throws Exception {
        assertThat(com.socialapp.post.dto.PlaceLinkedPostPayload.sharePatchError(mapper.readTree("{\"expectedVersion\":0,\"content\":\"x\"}"))).isPresent();
        assertThat(com.socialapp.post.dto.PlaceLinkedPostPayload.sharePatchError(mapper.readTree("{\"expectedVersion\":1,\"content\":\" \"}"))).isPresent();
        assertThat(com.socialapp.post.dto.PlaceLinkedPostPayload.sharePatchError(mapper.readTree("{\"expectedVersion\":1,\"mediaIds\":[\"a\",\"a\"]}"))).isPresent();
        assertThat(com.socialapp.post.dto.PlaceLinkedPostPayload.sharePatchError(mapper.readTree("{\"expectedVersion\":1,\"mediaIds\":[]}"))).isEmpty();
        assertThatThrownBy(() -> shares.patch("missing", mapper.readTree("{\"expectedVersion\":1,\"content\":\"x\"}"), "missing"))
                .isInstanceOfSatisfying(PostPayloadFailure.class, f -> assertThat(f.code()).isEqualTo("RESOURCE_NOT_FOUND"));
    }

    private String create(String type, String place, String key) throws Exception {
        JsonNode body = mapper.readTree("{\"postType\":\"" + type + "\",\"visibility\":\"PUBLIC\",\"placeId\":\"" + place
                + "\",\"content\":\"Nice cafe\"" + (type.equals("REVIEW") ? ",\"review\":{\"authorScore\":4}" : "") + "}");
        return creator.create(body, key).path("postId").asText();
    }

    private ResultActions send(String id, String key, String body) throws Exception {
        return mvc.perform(patch("/api/shares/" + id).header("Idempotency-Key", key).contentType("application/json").content(body));
    }
}
