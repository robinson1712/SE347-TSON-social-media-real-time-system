package com.socialapp.feed.integration;

import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.event.PostCreatedEvent;
import com.socialapp.common.exception.GlobalExceptionHandler;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.common.security.HeaderAuthFilter;
import com.socialapp.feed.client.FanpageClient;
import com.socialapp.feed.client.PostClient;
import com.socialapp.feed.client.UserClient;
import com.socialapp.feed.controller.FeedController;
import com.socialapp.feed.dto.FeedSourcesDto;
import com.socialapp.feed.dto.PostDto;
import com.socialapp.feed.service.FeedFanoutService;
import com.socialapp.feed.service.FeedQueryService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.core.SetOperations;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ZSetOperations;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.time.Instant;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

import static org.mockito.ArgumentMatchers.anyDouble;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * PB-30 (Issue #74) AC4: Feed fanout & read-time privacy enforcement for FRIENDS REVIEW / SHARE
 * across Guest, Stranger, Follow-only, Blocked, Friend, and Author.
 */
class Pb30FeedPrivacyAcceptanceTest {

    private static final String FRIENDS_REVIEW = "pb30-friends-review";
    private static final String AUTHOR = "user-author";
    private static final String FRIEND = "user-friend";
    private static final String FOLLOW_ONLY = "user-follower";
    private static final String STRANGER = "user-stranger";
    private static final String BLOCKED = "user-blocked";

    private StringRedisTemplate redisTemplate;
    private ZSetOperations<String, String> zSetOps;
    private SetOperations<String, String> setOps;
    private PostClient postClient;
    private UserClient userClient;
    private FeedFanoutService fanoutService;
    private MockMvc mvc;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        redisTemplate = mock(StringRedisTemplate.class);
        zSetOps = mock(ZSetOperations.class);
        setOps = mock(SetOperations.class);
        postClient = mock(PostClient.class);
        userClient = mock(UserClient.class);
        when(redisTemplate.opsForZSet()).thenReturn(zSetOps);
        when(redisTemplate.opsForSet()).thenReturn(setOps);
        when(setOps.members(anyString())).thenReturn(Set.of());

        fanoutService = new FeedFanoutService(redisTemplate, mock(FanpageClient.class), userClient);
        FeedQueryService queryService = new FeedQueryService(redisTemplate, postClient, userClient);
        mvc = MockMvcBuilders.standaloneSetup(new FeedController(queryService))
                .setControllerAdvice(new GlobalExceptionHandler())
                .addFilters(new HeaderAuthFilter())
                .build();
    }

    @AfterEach
    void tearDown() {
        CurrentUserContext.clearForTests();
    }

    @Test
    void ac4_friendsReviewNeverLeaksToGuestStrangerFollowOnlyOrBlockedInFanoutOrFeedQuery() throws Exception {
        // 1. Fanout on write: FRIENDS post goes ONLY to Author and ACCEPTED Friend, NEVER to Follow-only or Stranger.
        when(userClient.getFriendIds(AUTHOR)).thenReturn(List.of(FRIEND));
        when(userClient.getFollowerIds(AUTHOR)).thenReturn(List.of(FOLLOW_ONLY));

        fanoutService.fanout(new PostCreatedEvent(
                FRIENDS_REVIEW, AUTHOR, null, null, "FRIENDS", Instant.parse("2026-11-26T10:00:00Z")));

        verify(zSetOps).add(eq("feed:" + AUTHOR), eq(FRIENDS_REVIEW), anyDouble());
        verify(zSetOps).add(eq("feed:" + FRIEND), eq(FRIENDS_REVIEW), anyDouble());
        verify(zSetOps, never()).add(eq("feed:" + FOLLOW_ONLY), anyString(), anyDouble());
        verify(zSetOps, never()).add(eq("feed:" + STRANGER), anyString(), anyDouble());
        verify(zSetOps, never()).add(eq("feed:" + BLOCKED), anyString(), anyDouble());

        // 2. Guest hitting /api/feed/me -> 401 UNAUTHENTICATED.
        mvc.perform(get("/api/feed/me")).andExpect(status().isUnauthorized());

        // 3. Even if a stale ID sits in Redis ZSET, read-time re-verification drops FRIENDS REVIEW for
        //    Stranger, Follow-only, and Blocked, while keeping it for Friend and Author.
        PostDto friendsReviewDto = new PostDto(
                FRIENDS_REVIEW, AUTHOR, "Review bạn bè PB-30", List.of(), "FRIENDS",
                List.of(), null, null, null, 0, 0, false, 0,
                Instant.now().minusSeconds(60), "REVIEW", "place-p", 1L);

        when(zSetOps.reverseRange(eq("feed:" + STRANGER), eq(0L), anyLong()))
                .thenReturn(new LinkedHashSet<>(List.of(FRIENDS_REVIEW)));
        when(zSetOps.reverseRange(eq("feed:" + FOLLOW_ONLY), eq(0L), anyLong()))
                .thenReturn(new LinkedHashSet<>(List.of(FRIENDS_REVIEW)));
        when(zSetOps.reverseRange(eq("feed:" + BLOCKED), eq(0L), anyLong()))
                .thenReturn(new LinkedHashSet<>(List.of(FRIENDS_REVIEW)));
        when(zSetOps.reverseRange(eq("feed:" + FRIEND), eq(0L), anyLong()))
                .thenReturn(new LinkedHashSet<>(List.of(FRIENDS_REVIEW)));
        when(zSetOps.reverseRange(eq("feed:" + AUTHOR), eq(0L), anyLong()))
                .thenReturn(new LinkedHashSet<>(List.of(FRIENDS_REVIEW)));

        // Even if post-service somehow returned the DTO to Follow-only, FeedQueryService.allowedByCurrentRelation
        // also blocks non-PUBLIC posts for Follow-only!
        when(postClient.getBatch(FRIENDS_REVIEW, STRANGER)).thenReturn(ApiResponse.success(List.of()));
        when(postClient.getBatch(FRIENDS_REVIEW, FOLLOW_ONLY)).thenReturn(ApiResponse.success(List.of(friendsReviewDto)));
        when(postClient.getBatch(FRIENDS_REVIEW, BLOCKED)).thenReturn(ApiResponse.success(List.of()));
        when(postClient.getBatch(FRIENDS_REVIEW, FRIEND)).thenReturn(ApiResponse.success(List.of(friendsReviewDto)));
        when(postClient.getBatch(FRIENDS_REVIEW, AUTHOR)).thenReturn(ApiResponse.success(List.of(friendsReviewDto)));

        when(userClient.getFeedSources(STRANGER)).thenReturn(new FeedSourcesDto(List.of(), List.of()));
        when(userClient.getFeedSources(FOLLOW_ONLY)).thenReturn(new FeedSourcesDto(List.of(), List.of(AUTHOR)));
        when(userClient.getFeedSources(BLOCKED)).thenReturn(new FeedSourcesDto(List.of(), List.of()));
        when(userClient.getFeedSources(FRIEND)).thenReturn(new FeedSourcesDto(List.of(AUTHOR), List.of()));
        when(userClient.getFeedSources(AUTHOR)).thenReturn(new FeedSourcesDto(List.of(), List.of()));

        for (String denied : List.of(STRANGER, FOLLOW_ONLY, BLOCKED)) {
            mvc.perform(get("/api/feed/me").header("X-User-Id", denied).header("X-User-Roles", "USER"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.items.length()").value(0));
        }
        for (String allowed : List.of(FRIEND, AUTHOR)) {
            mvc.perform(get("/api/feed/me").header("X-User-Id", allowed).header("X-User-Roles", "USER"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.items.length()").value(1))
                    .andExpect(jsonPath("$.data.items[0].id").value(FRIENDS_REVIEW));
        }
    }
}
