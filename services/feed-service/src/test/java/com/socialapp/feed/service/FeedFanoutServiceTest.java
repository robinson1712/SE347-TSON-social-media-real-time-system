package com.socialapp.feed.service;

import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.dto.PageResponse;
import com.socialapp.common.event.PostCreatedEvent;
import com.socialapp.feed.client.FanpageClient;
import com.socialapp.feed.client.UserClient;
import com.socialapp.feed.dto.PageFollowerDto;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ZSetOperations;

import java.time.Instant;
import java.util.Collections;
import java.util.List;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyDouble;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * Unit tests for FeedFanoutService — pins down which users' feed:{userId}
 * ZSETs receive a postId add() call for each PostCreatedEvent shape (group
 * post, page post, personal post at each privacy level), and confirms the
 * fallback-factory-driven "empty audience" case never throws.
 */
@ExtendWith(MockitoExtension.class)
class FeedFanoutServiceTest {

    @Mock
    private StringRedisTemplate redisTemplate;
    @Mock
    private ZSetOperations<String, String> zSetOperations;
    @Mock
    private FanpageClient fanpageClient;
    @Mock
    private UserClient userClient;

    private FeedFanoutService feedFanoutService;

    @BeforeEach
    void setUp() {
        lenient().when(redisTemplate.opsForZSet()).thenReturn(zSetOperations);
        feedFanoutService = new FeedFanoutService(redisTemplate, fanpageClient, userClient);
    }

    private static PostCreatedEvent groupEvent(String postId, String authorId, String groupId) {
        return new PostCreatedEvent(postId, authorId, groupId, null, "PUBLIC", Instant.now());
    }

    private static PostCreatedEvent pageEvent(String postId, String authorId, String pageId) {
        return new PostCreatedEvent(postId, authorId, null, pageId, "PUBLIC", Instant.now());
    }

    private static PostCreatedEvent personalEvent(String postId, String authorId, String privacy) {
        return new PostCreatedEvent(postId, authorId, null, null, privacy, Instant.now());
    }

    private static ApiResponse<PageResponse<PageFollowerDto>> followersResponse(List<String> userIds) {
        List<PageFollowerDto> followers = userIds.stream().map(PageFollowerDto::new).toList();
        PageResponse<PageFollowerDto> page = new PageResponse<>(followers, 0, followers.size(), followers.size(), 1, true);
        return ApiResponse.success(page);
    }

    // ---------- legacy group posts (groups removed from P0) ----------

    @Test
    void fanout_legacyGroupPost_pushesOnlyToAuthor() {
        PostCreatedEvent event = groupEvent("post1", "author1", "group1");

        feedFanoutService.fanout(event);

        verify(zSetOperations).add(eq("feed:author1"), eq("post1"), anyDouble());
        verify(zSetOperations).add(anyString(), anyString(), anyDouble());
        verifyNoInteractions(fanpageClient, userClient);
    }

    // ---------- page posts ----------

    @Test
    void fanout_pagePost_pushesToEveryFollowerAndAlwaysToAuthor() {
        PostCreatedEvent event = pageEvent("post1", "author1", "page1");
        when(fanpageClient.getFollowers(eq("page1"), eq(0), anyInt()))
                .thenReturn(followersResponse(List.of("follower1", "follower2")));

        feedFanoutService.fanout(event);

        verify(zSetOperations).add(eq("feed:follower1"), eq("post1"), anyDouble());
        verify(zSetOperations).add(eq("feed:follower2"), eq("post1"), anyDouble());
        verify(zSetOperations).add(eq("feed:author1"), eq("post1"), anyDouble());
        verifyNoInteractions(userClient);
    }

    @Test
    void fanout_pagePost_authorNotAFollower_stillReceivesPost() {
        PostCreatedEvent event = pageEvent("post1", "author1", "page1");
        when(fanpageClient.getFollowers(eq("page1"), eq(0), anyInt()))
                .thenReturn(followersResponse(List.of("follower1")));

        feedFanoutService.fanout(event);

        verify(zSetOperations).add(eq("feed:author1"), eq("post1"), anyDouble());
        verify(zSetOperations).add(eq("feed:follower1"), eq("post1"), anyDouble());
    }

    @Test
    void fanout_pagePost_emptyFollowerList_stillPushesToAuthorOnly() {
        PostCreatedEvent event = pageEvent("post1", "author1", "page1");
        when(fanpageClient.getFollowers(eq("page1"), eq(0), anyInt())).thenReturn(followersResponse(Collections.emptyList()));

        feedFanoutService.fanout(event);

        verify(zSetOperations).add(eq("feed:author1"), eq("post1"), anyDouble());
        verify(zSetOperations, never()).add(eq("feed:follower1"), any(), anyDouble());
    }

    // ---------- personal posts ----------

    @Test
    void fanout_personalPost_public_pushesToAuthorAndAllFriends() {
        PostCreatedEvent event = personalEvent("post1", "author1", "PUBLIC");
        when(userClient.getFriendIds("author1")).thenReturn(List.of("friend1", "friend2"));

        feedFanoutService.fanout(event);

        verify(zSetOperations).add(eq("feed:author1"), eq("post1"), anyDouble());
        verify(zSetOperations).add(eq("feed:friend1"), eq("post1"), anyDouble());
        verify(zSetOperations).add(eq("feed:friend2"), eq("post1"), anyDouble());
        verifyNoInteractions(fanpageClient);
    }

    @Test
    void fanout_personalPost_friends_pushesToAuthorAndAllFriends() {
        PostCreatedEvent event = personalEvent("post1", "author1", "FRIENDS");
        when(userClient.getFriendIds("author1")).thenReturn(List.of("friend1"));

        feedFanoutService.fanout(event);

        verify(zSetOperations).add(eq("feed:author1"), eq("post1"), anyDouble());
        verify(zSetOperations).add(eq("feed:friend1"), eq("post1"), anyDouble());
    }

    @Test
    void fanout_personalPost_private_pushesOnlyToAuthorAndNeverCallsFriendIds() {
        PostCreatedEvent event = personalEvent("post1", "author1", "PRIVATE");

        feedFanoutService.fanout(event);

        verify(zSetOperations).add(eq("feed:author1"), eq("post1"), anyDouble());
        verify(zSetOperations, never()).add(eq("feed:friend1"), any(), anyDouble());
        verify(userClient, never()).getFriendIds(any());
        verifyNoInteractions(fanpageClient);
        // exactly one add() call total — nobody else's feed touched.
        verify(zSetOperations).add(anyString(), anyString(), anyDouble());
    }

    @Test
    void fanout_personalPost_public_emptyFriendList_pushesOnlyToAuthorButStillCallsClient() {
        PostCreatedEvent event = personalEvent("post1", "author1", "PUBLIC");
        when(userClient.getFriendIds("author1")).thenReturn(Collections.emptyList());

        feedFanoutService.fanout(event);

        verify(zSetOperations).add(eq("feed:author1"), eq("post1"), anyDouble());
        verify(zSetOperations).add(anyString(), anyString(), anyDouble());
    }

    @Test
    void fanout_personalPost_public_nullFriendListFromFallback_doesNotThrow() {
        PostCreatedEvent event = personalEvent("post1", "author1", "PUBLIC");
        when(userClient.getFriendIds("author1")).thenReturn(null);

        feedFanoutService.fanout(event);

        verify(zSetOperations).add(eq("feed:author1"), eq("post1"), anyDouble());
        verify(zSetOperations).add(anyString(), anyString(), anyDouble());
    }

    // ---------- PB-55: followers ----------

    @Test
    void fanout_personalPublic_reachesFollowersWhoAreNotFriends() {
        when(userClient.getFriendIds("author1")).thenReturn(List.of("friend1"));
        when(userClient.getFollowerIds("author1")).thenReturn(List.of("follower1", "follower2"));

        feedFanoutService.fanout(personalEvent("post1", "author1", "PUBLIC"));

        verify(zSetOperations).add(eq("feed:author1"), eq("post1"), anyDouble());
        verify(zSetOperations).add(eq("feed:friend1"), eq("post1"), anyDouble());
        verify(zSetOperations).add(eq("feed:follower1"), eq("post1"), anyDouble());
        verify(zSetOperations).add(eq("feed:follower2"), eq("post1"), anyDouble());
    }

    @Test
    void fanout_personalFriends_neverReachesFollowOnlyAudience() {
        when(userClient.getFriendIds("author1")).thenReturn(List.of("friend1"));

        feedFanoutService.fanout(personalEvent("post1", "author1", "FRIENDS"));

        verify(userClient, never()).getFollowerIds(anyString());
        verify(zSetOperations).add(eq("feed:friend1"), eq("post1"), anyDouble());
        verify(zSetOperations, never()).add(eq("feed:follower1"), anyString(), anyDouble());
    }

    @Test
    void fanout_personalPublic_friendWhoAlsoFollowsGetsOneEntryAndAuthorIsNotRepeated() {
        when(userClient.getFriendIds("author1")).thenReturn(List.of("both"));
        when(userClient.getFollowerIds("author1")).thenReturn(List.of("both", "author1"));

        feedFanoutService.fanout(personalEvent("post1", "author1", "PUBLIC"));

        verify(zSetOperations, org.mockito.Mockito.times(1)).add(eq("feed:both"), eq("post1"), anyDouble());
        verify(zSetOperations, org.mockito.Mockito.times(1)).add(eq("feed:author1"), eq("post1"), anyDouble());
    }

    @Test
    void fanout_personalPrivate_neverCallsFollowerIds() {
        feedFanoutService.fanout(personalEvent("post1", "author1", "PRIVATE"));

        verify(userClient, never()).getFollowerIds(anyString());
    }

    @Test
    void backfillFollow_addsRecentAuthorPostsUsingAddIfAbsent() {
        var postClient = org.mockito.Mockito.mock(com.socialapp.feed.client.PostClient.class);
        var serviceWithPosts = new FeedFanoutService(redisTemplate, fanpageClient, userClient, postClient);
        Instant t = Instant.parse("2026-12-18T10:00:00Z");
        var p1 = new com.socialapp.feed.dto.PostDto("p1", "bob", "hi", List.of(), "PUBLIC",
                List.of(), null, null, null, 0, 0, false, 0, t);
        when(postClient.getRecentByAuthor("bob", "alice", FeedFanoutService.BACKFILL_LIMIT))
                .thenReturn(ApiResponse.success(List.of(p1)));

        serviceWithPosts.backfillFollow(new com.socialapp.common.event.FollowEvent("alice", "bob", t));

        verify(zSetOperations).addIfAbsent("feed:alice", "p1", (double) t.toEpochMilli());
    }

    @Test
    void evictUnfollow_removesFolloweePersonalPostsWhenNotFriends() {
        var postClient = org.mockito.Mockito.mock(com.socialapp.feed.client.PostClient.class);
        var serviceWithPosts = new FeedFanoutService(redisTemplate, fanpageClient, userClient, postClient);
        when(userClient.getFriendIds("alice")).thenReturn(List.of());
        when(zSetOperations.range("feed:alice", 0, -1)).thenReturn(java.util.Set.of("p-bob", "p-page"));
        Instant t = Instant.now();
        var bobPersonal = new com.socialapp.feed.dto.PostDto("p-bob", "bob", "hi", List.of(), "PUBLIC",
                List.of(), null, null, null, 0, 0, false, 0, t);
        var bobPage = new com.socialapp.feed.dto.PostDto("p-page", "bob", "promo", List.of(), "PUBLIC",
                List.of(), null, "page-1", null, 0, 0, false, 0, t);
        when(postClient.getBatch(anyString(), eq("alice")))
                .thenReturn(ApiResponse.success(List.of(bobPersonal, bobPage)));

        serviceWithPosts.evictUnfollow(new com.socialapp.common.event.FollowEvent("alice", "bob", t));

        verify(zSetOperations).remove(eq("feed:alice"), eq("p-bob"));
    }
}
