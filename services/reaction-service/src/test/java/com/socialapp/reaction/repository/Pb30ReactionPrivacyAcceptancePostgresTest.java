package com.socialapp.reaction.repository;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.socialapp.common.dto.ContentAccessResponse;
import com.socialapp.common.exception.GlobalExceptionHandler;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.common.security.HeaderAuthFilter;
import com.socialapp.reaction.client.CommentAccessClient;
import com.socialapp.reaction.client.PostAccessClient;
import com.socialapp.reaction.controller.ReactionController;
import com.socialapp.reaction.service.ReactionService;
import com.socialapp.reaction.service.ReactionTargetAccessService;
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
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * PB-30 (Issue #74) AC4: Reaction privacy matrix on real PostgreSQL 16 via
 * {@link ReactionController} + {@link HeaderAuthFilter} + {@link ReactionService}.
 */
@DataJpaTest(properties = {
        "spring.cloud.config.enabled=false",
        "eureka.client.enabled=false",
        "spring.datasource.url=${POST_TEST_POSTGRES_URL}",
        "spring.datasource.username=${POST_TEST_POSTGRES_USER:postgres}",
        "spring.datasource.password=${POST_TEST_POSTGRES_PASSWORD:}",
        "spring.jpa.hibernate.ddl-auto=create-drop",
        "spring.jpa.properties.hibernate.default_schema=reaction_pb30_test",
        "spring.jpa.properties.hibernate.hbm2ddl.create_namespaces=true"
})
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Import({ReactionService.class, ReactionTargetAccessService.class})
@Transactional(propagation = Propagation.NOT_SUPPORTED)
@EnabledIfEnvironmentVariable(named = "RUN_NATIVE_POSTGRES_TESTS", matches = "true")
class Pb30ReactionPrivacyAcceptancePostgresTest {

    private static final String FRIENDS_REVIEW = "pb30-friends-review";
    private static final String AUTHOR = "user-author";
    private static final String FRIEND = "user-friend";
    private static final String FOLLOW_ONLY = "user-follower";
    private static final String STRANGER = "user-stranger";
    private static final String BLOCKED = "user-blocked";

    private final ObjectMapper mapper = new ObjectMapper()
            .findAndRegisterModules()
            .disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS);

    @Autowired private ReactionService reactionService;
    @Autowired private ReactionRepository reactionRepository;
    @MockBean private PostAccessClient postAccessClient;
    @MockBean private CommentAccessClient commentAccessClient;
    @MockBean private KafkaTemplate<String, Object> kafkaTemplate;

    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        reactionRepository.deleteAll();
        reset(postAccessClient, commentAccessClient, kafkaTemplate);

        when(postAccessClient.check(FRIENDS_REVIEW, AUTHOR))
                .thenReturn(new ContentAccessResponse(true, true, AUTHOR, false, false));
        when(postAccessClient.check(FRIENDS_REVIEW, FRIEND))
                .thenReturn(new ContentAccessResponse(true, true, AUTHOR, false, false));
        when(postAccessClient.check(FRIENDS_REVIEW, STRANGER))
                .thenReturn(new ContentAccessResponse(true, false, null, false, true));
        when(postAccessClient.check(FRIENDS_REVIEW, FOLLOW_ONLY))
                .thenReturn(new ContentAccessResponse(true, false, null, false, true));
        when(postAccessClient.check(FRIENDS_REVIEW, BLOCKED))
                .thenReturn(new ContentAccessResponse(true, false, null, false, false));

        mvc = MockMvcBuilders.standaloneSetup(new ReactionController(reactionService))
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
    void ac4_reactionMatrixEnforcesGuestStrangerFollowOnlyBlockFriendAuthorAndClosedPlace() throws Exception {
        String body = "{\"targetType\":\"POST\",\"targetId\":\"" + FRIENDS_REVIEW + "\",\"type\":\"LIKE\"}";

        // Guest -> 401 UNAUTHENTICATED.
        mvc.perform(put("/api/reactions").contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isUnauthorized());

        // Stranger, Follow-only, Blocked -> 403 PERMISSION_DENIED (nothing written to PostgreSQL).
        for (String denied : List.of(STRANGER, FOLLOW_ONLY, BLOCKED)) {
            mvc.perform(put("/api/reactions")
                            .header("X-User-Id", denied).header("X-User-Roles", "USER")
                            .contentType(MediaType.APPLICATION_JSON).content(body))
                    .andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));
        }
        assertThat(reactionRepository.count()).isZero();

        // Friend & Author -> 200 OK.
        mvc.perform(put("/api/reactions")
                        .header("X-User-Id", FRIEND).header("X-User-Roles", "USER")
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.userId").value(FRIEND))
                .andExpect(jsonPath("$.data.type").value("LIKE"));
        mvc.perform(put("/api/reactions")
                        .header("X-User-Id", AUTHOR).header("X-User-Roles", "USER")
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.userId").value(AUTHOR));
        assertThat(reactionRepository.count()).isEqualTo(2);

        // Place PERMANENTLY_CLOSED -> 409 PLACE_CLOSED even for Friend.
        when(postAccessClient.check(FRIENDS_REVIEW, FRIEND))
                .thenReturn(new ContentAccessResponse(true, true, AUTHOR, true, false));
        mvc.perform(put("/api/reactions")
                        .header("X-User-Id", FRIEND).header("X-User-Roles", "USER")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetType\":\"POST\",\"targetId\":\"" + FRIENDS_REVIEW + "\",\"type\":\"LOVE\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("PLACE_CLOSED"));
        assertThat(reactionRepository.count()).isEqualTo(2);
    }
}
