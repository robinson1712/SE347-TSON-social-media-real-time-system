package com.socialapp.post.place;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.enums.Privacy;
import com.socialapp.post.entity.Post;
import com.socialapp.post.repository.PostRepository;
import com.socialapp.post.client.MediaMetadataClient;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(properties = {
        "spring.datasource.url=${PB12_TEST_JDBC_URL}",
        "spring.datasource.username=${PB12_TEST_DB_USER:pb12}",
        "spring.datasource.password=${PB12_TEST_DB_PASSWORD:}",
        "spring.cloud.config.enabled=false",
        "eureka.client.enabled=false",
        "spring.kafka.listener.auto-startup=false",
        "management.tracing.enabled=false"
})
@AutoConfigureMockMvc
@EnabledIfEnvironmentVariable(named = "PB12_TEST_JDBC_URL", matches = "jdbc:postgresql:.*")
class PlaceProposalIntegrationTest {
    private static final String PROPOSALS = "/api/place-proposals";
    private static final String WITH_PIN = """
            {"name":"Cafe A","primaryCategoryId":"cafe","address":"Address A","imageIds":["image-a"],
             "latitude":10.7735,"longitude":106.659}
            """;
    private static final String ADDRESS_ONLY = """
            {"name":"Cafe A","primaryCategoryId":"cafe","address":"Address A","imageIds":["image-a"]}
            """;

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper mapper;
    @Autowired PostRepository posts;
    @MockBean MediaMetadataClient media;
    @MockBean KafkaTemplate<String, Object> kafka;

    private String author;

    @BeforeEach
    void prepareMedia() {
        author = UUID.randomUUID().toString();
        when(media.get(anyString())).thenAnswer(call -> {
            String id = call.getArgument(0);
            return ApiResponse.success(new MediaMetadataClient.MediaMetadata(id,
                    "image-a".equals(id) ? author : "another-user", "https://example.test/" + id, "image/png"));
        });
    }

    @Test
    void rejectsMissingImagesAndImagesBelongingToAnotherUserWithoutWriting() throws Exception {
        send(PROPOSALS, author, "USER", "empty", ADDRESS_ONLY.replace("[\"image-a\"]", "[]"))
                .andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.code").value("VALIDATION_ERROR"));
        send(PROPOSALS, author, "USER", "wrong-owner", ADDRESS_ONLY.replace("image-a", "image-b"))
                .andExpect(status().isUnprocessableEntity());
        assertThat(countProposals()).isZero();
    }

    @Test
    void storesTheFinalCoordinatesAndRejectsInvalidOnesBeforeWritingOrClaimingAKey() throws Exception {
        int index = 0;
        for (String pair : List.of(
                "\"latitude\":91,\"longitude\":106.659", "\"latitude\":10.7735,\"longitude\":181",
                "\"latitude\":NaN,\"longitude\":106.659", "\"latitude\":null,\"longitude\":106.659",
                "\"latitude\":106.6,\"longitude\":10.7735", "\"latitude\":10.7735")) {
            String invalid = ADDRESS_ONLY.strip().replace("}", "," + pair + "}");
            send(PROPOSALS, author, "USER", "K0-" + index++, invalid)
                    .andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.code").value("INVALID_LOCATION"));
        }
        assertThat(countProposals()).isZero();
        assertThat(jdbc.queryForObject("select count(*) from place_idempotency_results where actor_id = ?", Integer.class, author))
                .isZero();

        JsonNode saved = created(author, "K1", WITH_PIN);
        assertThat(saved.path("status").asText()).isEqualTo("PENDING");
        assertThat(saved.path("latitude").asDouble()).isEqualTo(10.7735);
        assertThat(saved.path("longitude").asDouble()).isEqualTo(106.659);
        assertThat(jdbc.queryForObject("select latitude from place_proposals where id = ?", Double.class, saved.path("id").asText()))
                .isEqualTo(10.7735);
        assertThat(jdbc.queryForObject("select longitude from place_proposals where id = ?", Double.class, saved.path("id").asText()))
                .isEqualTo(106.659);
        assertThat(created(author, "K1", WITH_PIN)).isEqualTo(saved);
        send(PROPOSALS, author, "USER", "K1", WITH_PIN.replace("10.7735", "10.7"))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("IDEMPOTENCY_KEY_REUSED"));
        assertThat(countProposals()).isEqualTo(1);
    }

    @Test
    void concurrentRequestsWithTheSameKeyReturnOneProposal() throws Exception {
        var executor = Executors.newFixedThreadPool(2);
        try {
            Callable<JsonNode> submit = () -> created(author, "repeat", WITH_PIN);
            var results = executor.invokeAll(List.of(submit, submit));
            assertThat(results.get(0).get()).isEqualTo(results.get(1).get());
            assertThat(countProposals()).isEqualTo(1);
        } finally {
            executor.shutdownNow();
        }
    }

    @Test
    void addressOnlyProposalRequiresVerifiedCoordinatesAndDoesNotGrantPlaceManagement() throws Exception {
        JsonNode original = created(author, "address-only", ADDRESS_ONLY);
        String route = PROPOSALS + "/" + original.path("id").asText() + "/decision";
        String approve = """
                {"decision":"APPROVE","location":{"address":"Verified A","latitude":10.7,"longitude":106.6}}
                """;
        send(route, author, "USER", "approve", approve).andExpect(status().isForbidden());
        send(route, "admin", "ADMIN", "approve", "{\"decision\":\"APPROVE\"}")
                .andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.code").value("INVALID_LOCATION"));
        JsonNode approved = data(send(route, "admin", "ADMIN", "approve", approve).andExpect(status().isOk()));
        assertThat(approved.path("status").asText()).isEqualTo("APPROVED");
        assertThat(data(send(route, "admin", "ADMIN", "approve", approve).andExpect(status().isOk()))).isEqualTo(approved);
        assertThat(created(author, "address-only", ADDRESS_ONLY)).isEqualTo(original);

        String place = "/api/places/" + approved.path("placeId").asText();
        mvc.perform(acting(get(place), author, "USER")).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.location.latitude").value(10.7));
        mvc.perform(acting(patch(place), author, "USER").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Changed by non-admin\"}")).andExpect(status().isForbidden());
        mvc.perform(acting(patch(place), author, "USER").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"businessStatus\":\"TEMPORARILY_CLOSED\"}")).andExpect(status().isForbidden());
        mvc.perform(acting(delete(place), author, "USER")).andExpect(status().isForbidden());
        mvc.perform(acting(patch(place), "admin", "ADMIN").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"businessStatus\":\"TEMPORARILY_CLOSED\"}")).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.businessStatus").value("TEMPORARILY_CLOSED"));
    }

    @Test
    void pendingReviewDoesNotAppearInFeedSearchPlaceOrAnotherUsersApi() throws Exception {
        String proposal = created(author, "proposal", WITH_PIN).path("id").asText();
        String term = "pendingreview" + UUID.randomUUID();
        String review = """
                {"postType":"REVIEW","visibility":"PUBLIC","placeProposalId":"%s",
                 "content":"%s","review":{"authorScore":4}}
                """.formatted(proposal, term);
        JsonNode saved = data(send("/api/posts", author, "USER", "pending-review", review)
                .andExpect(status().isCreated()).andExpect(jsonPath("$.data.publishStatus").value("PENDING_PLACE")));
        String postId = saved.path("postId").asText();
        assertThat(jdbc.queryForObject("select place_proposal_id from posts where id = ?", String.class, postId))
                .isEqualTo(proposal);
        verifyNoInteractions(kafka);

        mvc.perform(acting(get("/api/posts/" + postId), author, "USER")).andExpect(status().isOk());
        mvc.perform(acting(get("/api/posts/" + postId), "bob", "USER")).andExpect(status().isNotFound());
        mvc.perform(acting(get("/api/posts/batch").param("ids", postId), "bob", "USER"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data").isEmpty());
        mvc.perform(acting(get("/api/posts/author/" + author), "bob", "USER"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.totalElements").value(0));
        mvc.perform(get("/internal/posts/batch").param("ids", postId).param("viewerId", author))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data").isEmpty());
        mvc.perform(acting(get("/api/posts/search").param("q", term), "bob", "USER"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.content").isEmpty());

        String otherProposal = created(author, "other", WITH_PIN).path("id").asText();
        JsonNode place = data(send(PROPOSALS + "/" + otherProposal + "/decision", "admin", "ADMIN", "approve",
                "{\"decision\":\"APPROVE\"}").andExpect(status().isOk()));
        mvc.perform(acting(get("/api/places/" + place.path("placeId").asText() + "/posts"), author, "USER"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.content").isEmpty());
    }

    @Test
    void preservesPostLegacyCreationAndSearch() throws Exception {
        String seeded = System.getenv("PB12_TEST_LEGACY_POST_ID");
        if (seeded != null) {
            mvc.perform(acting(get("/api/posts/" + seeded), "bob", "USER"))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.data.content").value("Post before migration"))
                    .andExpect(jsonPath("$.data.publishStatus").doesNotExist());
        }
        String content = "legacypost" + UUID.randomUUID();
        String postId = data(send("/api/posts", author, "USER", "legacy",
                "{\"content\":\"" + content + "\",\"privacy\":\"PUBLIC\"}").andExpect(status().isCreated()))
                .path("id").asText();
        mvc.perform(acting(get("/api/posts/" + postId), "bob", "USER"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.content").value(content))
                .andExpect(jsonPath("$.data.publishStatus").doesNotExist());
        mvc.perform(acting(get("/api/posts/search").param("q", content), "bob", "USER"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.content[0].id").value(postId));
    }

    @Test
    void guestReadsOnlyPublishedPublicReviewsForAnActivePlace() throws Exception {
        String proposal = created(author, "guest-place", WITH_PIN).path("id").asText();
        String id = data(send(PROPOSALS + "/" + proposal + "/decision", "admin", "ADMIN", "approve",
                "{\"decision\":\"APPROVE\"}").andExpect(status().isOk())).path("placeId").asText();
        posts.save(Post.builder().authorId(author).placeId(id).postType("REVIEW").publishStatus("PUBLISHED")
                .privacy(Privacy.PUBLIC).content("Public app review").build());
        posts.save(Post.builder().authorId(author).placeId(id).postType("REVIEW").publishStatus("PUBLISHED")
                .privacy(Privacy.FRIENDS).content("Friends-only review").build());
        mvc.perform(get("/api/places/" + id)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.location.address").value("Address A"));
        mvc.perform(get("/api/places/" + id + "/posts")).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content.length()").value(1))
                .andExpect(jsonPath("$.data.content[0].content").value("Public app review"));

        jdbc.update("update places set record_status = 'ARCHIVED' where id = ?", id);
        mvc.perform(get("/api/places/" + id)).andExpect(status().isNotFound());
        mvc.perform(get("/api/places/" + id + "/posts")).andExpect(status().isNotFound());
        mvc.perform(get("/api/places/" + id).header("X-User-Id", author).header("X-User-Roles", "USER"))
                .andExpect(status().isNotFound());
        mvc.perform(get("/api/places/" + id).header("X-User-Id", "admin").header("X-User-Roles", "ADMIN"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.recordStatus").value("ARCHIVED"));
    }

    @Test
    void filtersReviewsBeforePagingAndPreservesTheUnfilteredPlaceFeed() throws Exception {
        String place = approvedPlace();
        String older = placePost(place, author, "REVIEW", "PUBLISHED", "{\"authorScore\":5}", -4);
        String newer = placePost(place, author, "REVIEW", "PUBLISHED", "{\"authorScore\":3}", -3);
        placePost(place, author, "REVIEW", "PENDING_PLACE", "{\"authorScore\":1}", -2);
        String share = placePost(place, author, "SHARE", "PUBLISHED", null, -1);
        String path = "/api/places/" + place + "/posts";
        mvc.perform(get(path).param("size", "1"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.content[0].id").value(share));
        mvc.perform(get(path).param("postType", "REVIEW").param("size", "1"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.content[0].id").value(newer))
                .andExpect(jsonPath("$.data.last").value(false));
        mvc.perform(get(path).param("postType", "REVIEW").param("size", "1").param("page", "1"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.content[0].id").value(older))
                .andExpect(jsonPath("$.data.last").value(true));
    }

    @Test
    void guestReadsRatingFromLatestEligiblePublishedReviewPerAuthor() throws Exception {
        String place = approvedPlace();
        String path = "/api/places/" + place + "/rating";
        mvc.perform(get(path)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.rating").value(org.hamcrest.Matchers.nullValue()))
                .andExpect(jsonPath("$.data.nReview").value(0));
        placePost(place, author, "REVIEW", "PUBLISHED", "{\"authorScore\":5}", -5);
        placePost(place, author, "REVIEW", "PUBLISHED", "{\"authorScore\":3}", -4);
        placePost(place, author, "REVIEW", "PENDING_PLACE", "{\"authorScore\":1}", -3);
        placePost(place, author, "REVIEW", "PUBLISHED", "{\"authorScore\":9}", -2);
        placePost(place, author, "SHARE", "PUBLISHED", "{\"authorScore\":5}", -1);
        placePost(place, "second-author", "REVIEW", "PUBLISHED", "{\"authorScore\":4}", -1);
        mvc.perform(get(path)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.placeId").value(place))
                .andExpect(jsonPath("$.data.rating").value(3.5))
                .andExpect(jsonPath("$.data.nReview").value(2));
        jdbc.update("update places set record_status = 'ARCHIVED' where id = ?", place);
        mvc.perform(get(path)).andExpect(status().isNotFound());
    }

    private String approvedPlace() throws Exception {
        String proposal = created(author, "review-place", WITH_PIN).path("id").asText();
        return data(send(PROPOSALS + "/" + proposal + "/decision", "admin", "ADMIN", "approve",
                "{\"decision\":\"APPROVE\"}").andExpect(status().isOk())).path("placeId").asText();
    }

    private String placePost(String place, String writer, String type, String status, String review, int age) {
        Post saved = posts.save(Post.builder().placeId(place).authorId(writer).postType(type)
                .publishStatus(status).placeReview(review).content(type).build());
        jdbc.update("update posts set created_at = now() + (? * interval '1 day') where id = ?", age, saved.getId());
        return saved.getId();
    }

    private int countProposals() {
        return jdbc.queryForObject("select count(*) from place_proposals where proposer_id = ?", Integer.class, author);
    }

    private JsonNode created(String user, String key, String body) throws Exception {
        return data(send(PROPOSALS, user, "USER", key, body).andExpect(status().isCreated()));
    }

    private ResultActions send(String path, String actor, String role, String key, String body) throws Exception {
        return mvc.perform(acting(post(path), actor, role).header("Idempotency-Key", key)
                .contentType(MediaType.APPLICATION_JSON).content(body));
    }

    private static MockHttpServletRequestBuilder acting(MockHttpServletRequestBuilder request, String actor, String role) {
        return request.header("X-User-Id", actor).header("X-User-Roles", role);
    }

    private JsonNode data(ResultActions result) throws Exception {
        return mapper.readTree(result.andReturn().getResponse().getContentAsString()).path("data");
    }
}
