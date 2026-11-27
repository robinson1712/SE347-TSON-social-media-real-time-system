package com.socialapp.comment.repository;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.socialapp.comment.client.CommentRelationshipClient;
import com.socialapp.comment.client.PostAccessClient;
import com.socialapp.comment.controller.CommentController;
import com.socialapp.comment.dto.CommentView;
import com.socialapp.comment.service.CommentBlockGuard;
import com.socialapp.comment.service.CommentService;
import com.socialapp.comment.service.CommentTargetAccessService;
import com.socialapp.common.dto.ContentAccessResponse;
import com.socialapp.common.exception.GlobalExceptionHandler;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.common.security.HeaderAuthFilter;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.http.converter.StringHttpMessageConverter;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * PB-30 (Issue #74) AC4: Comment read/write privacy matrix on real PostgreSQL 16 via
 * {@link CommentController} + {@link HeaderAuthFilter} + {@link CommentService}.
 */
@DataJpaTest(properties = {
        "spring.cloud.config.enabled=false",
        "eureka.client.enabled=false",
        "spring.datasource.url=${POST_TEST_POSTGRES_URL}",
        "spring.datasource.username=${POST_TEST_POSTGRES_USER:postgres}",
        "spring.datasource.password=${POST_TEST_POSTGRES_PASSWORD:}",
        "spring.jpa.hibernate.ddl-auto=create-drop",
        "spring.jpa.properties.hibernate.default_schema=comment_pb30_test",
        "spring.jpa.properties.hibernate.hbm2ddl.create_namespaces=true"
})
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Import({CommentService.class, CommentTargetAccessService.class, CommentBlockGuard.class})
@Transactional(propagation = Propagation.NOT_SUPPORTED)
@EnabledIfEnvironmentVariable(named = "RUN_NATIVE_POSTGRES_TESTS", matches = "true")
class Pb30CommentPrivacyAcceptancePostgresTest {

    private static final String FRIENDS_REVIEW = "pb30-friends-review";
    private static final String FRIENDS_SHARE = "pb30-friends-share";
    private static final String AUTHOR = "user-author";
    private static final String FRIEND = "user-friend";
    private static final String FOLLOW_ONLY = "user-follower";
    private static final String STRANGER = "user-stranger";
    private static final String BLOCKED = "user-blocked";

    private final ObjectMapper mapper = new ObjectMapper()
            .findAndRegisterModules()
            .disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS);

    @Autowired private CommentService commentService;
    @Autowired private CommentRepository commentRepository;
    @MockBean private PostAccessClient postAccessClient;
    @MockBean private CommentRelationshipClient relationshipClient;
    @MockBean private KafkaTemplate<String, Object> kafkaTemplate;

    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        commentRepository.deleteAll();
        reset(postAccessClient, relationshipClient, kafkaTemplate);
        when(relationshipClient.get(anyString(), anyString()))
                .thenReturn(new CommentRelationshipClient.Relationship(false, false));
        when(relationshipClient.get(AUTHOR, FRIEND))
                .thenReturn(new CommentRelationshipClient.Relationship(false, true));
        when(relationshipClient.get(AUTHOR, BLOCKED))
                .thenReturn(new CommentRelationshipClient.Relationship(true, false));

        // Matches post-service /internal/posts/{id}/comment-access semantics:
        when(postAccessClient.check(FRIENDS_REVIEW, AUTHOR))
                .thenReturn(new ContentAccessResponse(true, true, AUTHOR, false, false));
        when(postAccessClient.check(FRIENDS_REVIEW, FRIEND))
                .thenReturn(new ContentAccessResponse(true, true, AUTHOR, false, false));
        when(postAccessClient.check(FRIENDS_REVIEW, STRANGER))
                .thenReturn(new ContentAccessResponse(true, false, null, false, true));
        when(postAccessClient.check(FRIENDS_REVIEW, FOLLOW_ONLY))
                .thenReturn(new ContentAccessResponse(true, false, null, false, true));
        when(postAccessClient.check(FRIENDS_REVIEW, ""))
                .thenReturn(new ContentAccessResponse(true, false, null, false, true));
        when(postAccessClient.check(FRIENDS_REVIEW, BLOCKED))
                .thenReturn(new ContentAccessResponse(true, false, null, false, false));

        when(postAccessClient.check(FRIENDS_SHARE, AUTHOR))
                .thenReturn(new ContentAccessResponse(true, true, AUTHOR, false, false));
        when(postAccessClient.check(FRIENDS_SHARE, FRIEND))
                .thenReturn(new ContentAccessResponse(true, true, AUTHOR, false, false));
        when(postAccessClient.check(FRIENDS_SHARE, STRANGER))
                .thenReturn(new ContentAccessResponse(true, false, null, false, false));
        when(postAccessClient.check(FRIENDS_SHARE, FOLLOW_ONLY))
                .thenReturn(new ContentAccessResponse(true, false, null, false, false));
        when(postAccessClient.check(FRIENDS_SHARE, BLOCKED))
                .thenReturn(new ContentAccessResponse(true, false, null, false, false));

        mvc = MockMvcBuilders.standaloneSetup(new CommentController(commentService))
                .setControllerAdvice(new GlobalExceptionHandler())
                .setMessageConverters(
                        new StringHttpMessageConverter(StandardCharsets.UTF_8),
                        new MappingJackson2HttpMessageConverter(mapper))
                .addFilters(new HeaderAuthFilter())
                .build();
    }

    @AfterEach
    void tearDown() {
        CurrentUserContext.clearForTests();
    }

    @Test
    void ac4_commentMatrixEnforcesGuestStrangerFollowOnlyBlockFriendAuthorAndClosedPlace() throws Exception {
        // Friend & Author can create comments on FRIENDS REVIEW.
        mvc.perform(post("/api/comments")
                        .header("X-User-Id", FRIEND).header("X-User-Roles", "USER")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetType\":\"POST\",\"targetId\":\"" + FRIENDS_REVIEW + "\",\"content\":\"Quán này ổn áp\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.data.authorId").value(FRIEND))
                .andExpect(jsonPath("$.data.targetOwnerId").value(AUTHOR));
        mvc.perform(post("/api/comments")
                        .header("X-User-Id", AUTHOR).header("X-User-Roles", "USER")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetType\":\"POST\",\"targetId\":\"" + FRIENDS_REVIEW + "\",\"content\":\"Cảm ơn bạn!\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.data.authorId").value(AUTHOR));
        assertThat(commentRepository.count()).isEqualTo(2);

        // Guest -> 401 Unauthorized on POST /api/comments.
        mvc.perform(post("/api/comments")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetType\":\"POST\",\"targetId\":\"" + FRIENDS_REVIEW + "\",\"content\":\"Guest\"}"))
                .andExpect(status().isUnauthorized());

        // Stranger, Follow-only, Blocked -> 403 PERMISSION_DENIED on POST /api/comments.
        for (String denied : List.of(STRANGER, FOLLOW_ONLY, BLOCKED)) {
            mvc.perform(post("/api/comments")
                            .header("X-User-Id", denied).header("X-User-Roles", "USER")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"targetType\":\"POST\",\"targetId\":\"" + FRIENDS_REVIEW + "\",\"content\":\"Thử vượt quyền\"}"))
                    .andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));
        }
        assertThat(commentRepository.count()).isEqualTo(2);

        // Stranger & Follow-only reading comments on FRIENDS REVIEW see anonymized projection (no authorId/targetOwnerId).
        for (String anonViewer : List.of(STRANGER, FOLLOW_ONLY)) {
            String body = mvc.perform(get("/api/comments")
                            .header("X-User-Id", anonViewer).header("X-User-Roles", "USER")
                            .param("targetType", "POST").param("targetId", FRIENDS_REVIEW))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.content.length()").value(2))
                    .andExpect(jsonPath("$.data.content[0].authorDisplay").value(CommentView.ANONYMOUS_DISPLAY))
                    .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);
            assertThat(body).doesNotContain(AUTHOR).doesNotContain(FRIEND).doesNotContain("targetOwnerId");
        }

        // Blocked cannot read comments at all (403 PERMISSION_DENIED), and outsiders cannot read FRIENDS SHARE comments.
        mvc.perform(get("/api/comments")
                        .header("X-User-Id", BLOCKED).header("X-User-Roles", "USER")
                        .param("targetType", "POST").param("targetId", FRIENDS_REVIEW))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));
        mvc.perform(get("/api/comments")
                        .header("X-User-Id", FOLLOW_ONLY).header("X-User-Roles", "USER")
                        .param("targetType", "POST").param("targetId", FRIENDS_SHARE))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));

        // Place PERMANENTLY_CLOSED: history stays readable, new comments fail with 409 PLACE_CLOSED.
        when(postAccessClient.check(FRIENDS_REVIEW, FRIEND))
                .thenReturn(new ContentAccessResponse(true, true, AUTHOR, true, false));
        mvc.perform(post("/api/comments")
                        .header("X-User-Id", FRIEND).header("X-User-Roles", "USER")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetType\":\"POST\",\"targetId\":\"" + FRIENDS_REVIEW + "\",\"content\":\"Sau khi đóng\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("PLACE_CLOSED"));
        mvc.perform(get("/api/comments")
                        .header("X-User-Id", FRIEND).header("X-User-Roles", "USER")
                        .param("targetType", "POST").param("targetId", FRIENDS_REVIEW))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content.length()").value(2));
        assertThat(commentRepository.count()).isEqualTo(2);
    }
}
