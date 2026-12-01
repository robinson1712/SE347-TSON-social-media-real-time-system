package com.socialapp.user.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.exception.GlobalExceptionHandler;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.user.controller.FollowController;
import com.socialapp.user.controller.FriendshipController;
import com.socialapp.user.controller.InternalRelationshipController;
import com.socialapp.user.entity.Block;
import com.socialapp.user.entity.Follow;
import com.socialapp.user.entity.Friendship;
import com.socialapp.user.entity.FriendshipStatus;
import com.socialapp.user.repository.BlockRepository;
import com.socialapp.user.repository.FollowRepository;
import com.socialapp.user.repository.FriendshipRepository;
import com.socialapp.user.repository.UserProfileRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.web.PageableHandlerMethodArgumentResolver;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.lang.reflect.Proxy;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.verify;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * PB-28 end-to-end HTTP + service tests covering AC1-AC4 across FollowController,
 * FriendshipController and InternalRelationshipController with stateful in-memory
 * repository fakes.
 */
class RelationshipPrivacyMatrixTest {

    private final ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
    private final List<Friendship> friendships = new ArrayList<>();
    private final List<Follow> follows = new ArrayList<>();
    private final List<Block> blocks = new ArrayList<>();

    private KafkaTemplate<String, Object> kafkaTemplate;
    private MockMvc mvc;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        friendships.clear();
        follows.clear();
        blocks.clear();

        FriendshipRepository friendshipRepository = inMemoryFriendshipRepository();
        FollowRepository followRepository = inMemoryFollowRepository();
        BlockRepository blockRepository = inMemoryBlockRepository();
        UserProfileRepository profileRepository = mock(UserProfileRepository.class);
        kafkaTemplate = mock(KafkaTemplate.class);

        FollowService followService = new FollowService(followRepository, blockRepository, kafkaTemplate);
        FriendshipService friendshipService = new FriendshipService(
                friendshipRepository, blockRepository, profileRepository, kafkaTemplate, followService);

        mvc = MockMvcBuilders.standaloneSetup(
                        new FollowController(followService),
                        new FriendshipController(friendshipService),
                        new InternalRelationshipController(friendshipService, followService))
                .setControllerAdvice(new GlobalExceptionHandler())
                .setCustomArgumentResolvers(new PageableHandlerMethodArgumentResolver())
                .build();
    }

    @AfterEach
    void tearDown() {
        CurrentUserContext.clearForTests();
    }

    @Test
    void ac1FriendRequiresAcceptanceAndOnlyAcceptedOpensFriendsAccess() throws Exception {
        asUser("user-a");
        String pendingId = mapper.readTree(mvc.perform(post("/api/users/user-b/friend-request"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("PENDING"))
                .andReturn().getResponse().getContentAsString()).path("data").path("id").asText();

        mvc.perform(get("/api/users/user-b/friendship-status"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("PENDING_SENT"))
                .andExpect(jsonPath("$.data.blocked").value(false));

        asUser("user-b");
        mvc.perform(get("/api/users/user-a/friendship-status"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("PENDING_RECEIVED"))
                .andExpect(jsonPath("$.data.blocked").value(false));

        // While PENDING, neither side gets FRIENDS access.
        mvc.perform(get("/internal/users/relationship").param("authorId", "user-b").param("viewerId", "user-a"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.blocked").value(false))
                .andExpect(jsonPath("$.friends").value(false));
        mvc.perform(get("/internal/users/relationship").param("authorId", "user-a").param("viewerId", "user-b"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.blocked").value(false))
                .andExpect(jsonPath("$.friends").value(false));
        mvc.perform(get("/internal/users/user-b/friend-ids"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$").isEmpty());

        // Declining keeps FRIENDS access closed and removes the pending row.
        mvc.perform(put("/api/users/friend-requests/" + pendingId + "/decline"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("DECLINED"));
        mvc.perform(get("/internal/users/relationship").param("authorId", "user-b").param("viewerId", "user-a"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.friends").value(false));

        // Re-requesting and accepting creates bidirectional FRIENDS access.
        asUser("user-a");
        String acceptedId = mapper.readTree(mvc.perform(post("/api/users/user-b/friend-request"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString()).path("data").path("id").asText();

        asUser("user-b");
        mvc.perform(put("/api/users/friend-requests/" + acceptedId + "/accept"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("ACCEPTED"));

        mvc.perform(get("/internal/users/relationship").param("authorId", "user-b").param("viewerId", "user-a"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.blocked").value(false))
                .andExpect(jsonPath("$.friends").value(true));
        mvc.perform(get("/internal/users/relationship").param("authorId", "user-a").param("viewerId", "user-b"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.blocked").value(false))
                .andExpect(jsonPath("$.friends").value(true));
        mvc.perform(get("/internal/users/user-b/friend-ids"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0]").value("user-a"));
    }

    @Test
    void ac2FollowAloneNeverGrantsFriendAccess() throws Exception {
        asUser("user-a");
        mvc.perform(post("/api/users/user-b/follow"))
                .andExpect(status().isOk());

        mvc.perform(get("/api/users/user-b/follow-status"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.following").value(true))
                .andExpect(jsonPath("$.data.followerCount").value(1));

        mvc.perform(get("/api/users/user-b/friendship-status"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("NONE"))
                .andExpect(jsonPath("$.data.blocked").value(false));

        mvc.perform(get("/internal/users/relationship").param("authorId", "user-b").param("viewerId", "user-a"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.blocked").value(false))
                .andExpect(jsonPath("$.friends").value(false));
        mvc.perform(get("/internal/users/user-b/friend-ids"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$").isEmpty());
    }

    @Test
    void ac3BlockRemovesFriendshipAndBothWayFollowsAndRejectsNewFollowsInEitherDirection() throws Exception {
        // Establish ACCEPTED friendship (which also creates both-way follows).
        asUser("user-a");
        String requestId = mapper.readTree(mvc.perform(post("/api/users/user-b/friend-request"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString()).path("data").path("id").asText();
        asUser("user-b");
        mvc.perform(put("/api/users/friend-requests/" + requestId + "/accept"))
                .andExpect(status().isOk());
        assertThat(follows).hasSize(2);
        reset(kafkaTemplate);

        // User A blocks User B.
        asUser("user-a");
        mvc.perform(post("/api/users/user-b/block"))
                .andExpect(status().isOk());

        assertThat(friendships).isEmpty();
        assertThat(follows).isEmpty();
        // Blocking does not emit any deletion/cascade Kafka events for historical interactions.
        verify(kafkaTemplate, never()).send(anyString(), any());

        // Follow status & counters reflect both-way follow removal.
        mvc.perform(get("/api/users/user-b/follow-status"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.following").value(false))
                .andExpect(jsonPath("$.data.followerCount").value(0));
        asUser("user-b");
        mvc.perform(get("/api/users/user-a/follow-status"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.following").value(false))
                .andExpect(jsonPath("$.data.followerCount").value(0));

        // Both directions report blocked=true, friends=false.
        mvc.perform(get("/internal/users/relationship").param("authorId", "user-a").param("viewerId", "user-b"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.blocked").value(true))
                .andExpect(jsonPath("$.friends").value(false));
        mvc.perform(get("/internal/users/relationship").param("authorId", "user-b").param("viewerId", "user-a"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.blocked").value(true))
                .andExpect(jsonPath("$.friends").value(false));

        // Follow is rejected with 409 Conflict in BOTH directions.
        mvc.perform(post("/api/users/user-a/follow"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.success").value(false));
        mvc.perform(post("/api/users/user-a/friend-request"))
                .andExpect(status().isConflict());

        asUser("user-a");
        mvc.perform(post("/api/users/user-b/follow"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.success").value(false));

        assertThat(follows).isEmpty();
        verify(kafkaTemplate, never()).send(anyString(), any());
    }

    @Test
    void ac4UnfollowClearsFollowAndNeverGrantsFriendsAccess() throws Exception {
        asUser("user-a");
        mvc.perform(post("/api/users/user-b/follow")).andExpect(status().isOk());
        mvc.perform(delete("/api/users/user-b/follow")).andExpect(status().isOk());

        mvc.perform(get("/api/users/user-b/follow-status"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.following").value(false))
                .andExpect(jsonPath("$.data.followerCount").value(0));
        mvc.perform(get("/internal/users/relationship").param("authorId", "user-b").param("viewerId", "user-a"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.blocked").value(false))
                .andExpect(jsonPath("$.friends").value(false));
    }

    private void asUser(String userId) {
        CurrentUserContext.setForTests(userId, List.of("USER"));
    }

    private FriendshipRepository inMemoryFriendshipRepository() {
        return (FriendshipRepository) Proxy.newProxyInstance(
                FriendshipRepository.class.getClassLoader(),
                new Class<?>[]{FriendshipRepository.class},
                (proxy, method, args) -> switch (method.getName()) {
                    case "save" -> {
                        Friendship f = (Friendship) args[0];
                        if (f.getId() == null) f.setId(UUID.randomUUID().toString());
                        if (f.getCreatedAt() == null) f.setCreatedAt(Instant.now());
                        friendships.removeIf(existing -> existing.getId().equals(f.getId()));
                        friendships.add(f);
                        yield f;
                    }
                    case "delete" -> {
                        Friendship f = (Friendship) args[0];
                        friendships.removeIf(existing -> existing.getId().equals(f.getId()));
                        yield null;
                    }
                    case "findById" -> friendships.stream()
                            .filter(f -> f.getId().equals(args[0]))
                            .findFirst();
                    case "findAnyBetween" -> friendships.stream()
                            .filter(f -> samePair(f.getRequesterId(), f.getAddresseeId(), (String) args[0], (String) args[1]))
                            .findFirst();
                    case "findAcceptedBetween" -> friendships.stream()
                            .filter(f -> f.getStatus() == FriendshipStatus.ACCEPTED
                                    && samePair(f.getRequesterId(), f.getAddresseeId(), (String) args[0], (String) args[1]))
                            .findFirst();
                    case "findAcceptedFriendships" -> friendships.stream()
                            .filter(f -> f.getStatus() == FriendshipStatus.ACCEPTED
                                    && (f.getRequesterId().equals(args[0]) || f.getAddresseeId().equals(args[0])))
                            .toList();
                    default -> throw new UnsupportedOperationException("Unexpected FriendshipRepository method: " + method.getName());
                });
    }

    private FollowRepository inMemoryFollowRepository() {
        return (FollowRepository) Proxy.newProxyInstance(
                FollowRepository.class.getClassLoader(),
                new Class<?>[]{FollowRepository.class},
                (proxy, method, args) -> switch (method.getName()) {
                    case "save" -> {
                        Follow f = (Follow) args[0];
                        if (f.getId() == null) f.setId(UUID.randomUUID().toString());
                        if (f.getCreatedAt() == null) f.setCreatedAt(Instant.now());
                        follows.removeIf(existing -> existing.getFollowerId().equals(f.getFollowerId())
                                && existing.getFolloweeId().equals(f.getFolloweeId()));
                        follows.add(f);
                        yield f;
                    }
                    case "delete" -> {
                        Follow f = (Follow) args[0];
                        follows.removeIf(existing -> existing.getId().equals(f.getId()));
                        yield null;
                    }
                    case "existsByFollowerIdAndFolloweeId" -> follows.stream()
                            .anyMatch(f -> f.getFollowerId().equals(args[0]) && f.getFolloweeId().equals(args[1]));
                    case "findByFollowerIdAndFolloweeId" -> follows.stream()
                            .filter(f -> f.getFollowerId().equals(args[0]) && f.getFolloweeId().equals(args[1]))
                            .findFirst();
                    case "countByFolloweeId" -> follows.stream()
                            .filter(f -> f.getFolloweeId().equals(args[0]))
                            .count();
                    case "countByFollowerId" -> follows.stream()
                            .filter(f -> f.getFollowerId().equals(args[0]))
                            .count();
                    default -> throw new UnsupportedOperationException("Unexpected FollowRepository method: " + method.getName());
                });
    }

    private BlockRepository inMemoryBlockRepository() {
        return (BlockRepository) Proxy.newProxyInstance(
                BlockRepository.class.getClassLoader(),
                new Class<?>[]{BlockRepository.class},
                (proxy, method, args) -> switch (method.getName()) {
                    case "save" -> {
                        Block b = (Block) args[0];
                        if (b.getId() == null) b.setId(UUID.randomUUID().toString());
                        if (b.getCreatedAt() == null) b.setCreatedAt(Instant.now());
                        blocks.add(b);
                        yield b;
                    }
                    case "delete" -> {
                        Block b = (Block) args[0];
                        blocks.removeIf(existing -> existing.getId().equals(b.getId()));
                        yield null;
                    }
                    case "existsByBlockerIdAndBlockedId" -> blocks.stream()
                            .anyMatch(b -> b.getBlockerId().equals(args[0]) && b.getBlockedId().equals(args[1]));
                    case "findByBlockerIdAndBlockedId" -> blocks.stream()
                            .filter(b -> b.getBlockerId().equals(args[0]) && b.getBlockedId().equals(args[1]))
                            .findFirst();
                    case "existsEitherDirection" -> blocks.stream()
                            .anyMatch(b -> samePair(b.getBlockerId(), b.getBlockedId(), (String) args[0], (String) args[1]));
                    default -> throw new UnsupportedOperationException("Unexpected BlockRepository method: " + method.getName());
                });
    }

    private static boolean samePair(String left1, String right1, String left2, String right2) {
        return (left1.equals(left2) && right1.equals(right2))
                || (left1.equals(right2) && right1.equals(left2));
    }
}
