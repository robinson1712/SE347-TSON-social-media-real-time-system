package com.socialapp.feed.service;

import com.socialapp.common.dto.ApiResponse;
import com.socialapp.feed.client.PostClient;
import com.socialapp.feed.dto.PostDto;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.redis.core.SetOperations;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ZSetOperations;

import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * Unit tests for FeedQueryService — the Redis candidate-pool read, the
 * Hacker-News-style gravity ranking formula (engagement boost + recency
 * decay), and in-memory pagination over the ranked result.
 */
@ExtendWith(MockitoExtension.class)
class FeedQueryServiceTest {

    private static final String KEY = "feed:user1";

    @Mock
    private StringRedisTemplate redisTemplate;
    @Mock
    private ZSetOperations<String, String> zSetOperations;
    @Mock
    private SetOperations<String, String> setOperations;
    @Mock
    private PostClient postClient;
    @Mock
    private com.socialapp.feed.client.UserClient userClient;

    private FeedQueryService feedQueryService;

    @BeforeEach
    void setUp() {
        lenient().when(redisTemplate.opsForZSet()).thenReturn(zSetOperations);
        lenient().when(redisTemplate.opsForSet()).thenReturn(setOperations);
        lenient().when(setOperations.members(anyString())).thenReturn(Set.of());
        feedQueryService = new FeedQueryService(redisTemplate, postClient, userClient);
    }

    private void mockPool(List<String> postIds) {
        Set<String> pool = new LinkedHashSet<>(postIds);
        when(zSetOperations.reverseRange(eq(KEY), eq(0L), anyLong())).thenReturn(pool);
    }

    private void mockSeen(String userId, Set<String> seenPostIds) {
        when(setOperations.members("feed:seen:" + userId)).thenReturn(seenPostIds);
    }

    private void mockPosts(List<PostDto> posts) {
        when(postClient.getBatch(anyString(), anyString())).thenReturn(ApiResponse.success(posts));
    }

    private static PostDto post(String id, Instant createdAt, long reactionCount, long commentCount) {
        return new PostDto(id, "author1", "content", List.of(), "PUBLIC", List.of(), null, null, null,
                commentCount, reactionCount, false, 0, createdAt);
    }

    // ---------- empty pool ----------

    @Test
    void getFeed_nullPool_returnsEmptyListWithoutCallingPostClient() {
        when(zSetOperations.reverseRange(eq(KEY), eq(0L), anyLong())).thenReturn(null);

        List<PostDto> result = feedQueryService.getFeed("user1", 0, 10);

        assertThat(result).isEmpty();
        verify(postClient, never()).getBatch(anyString(), anyString());
    }

    @Test
    void getFeed_emptyPool_returnsEmptyListWithoutCallingPostClient() {
        when(zSetOperations.reverseRange(eq(KEY), eq(0L), anyLong())).thenReturn(Set.of());

        List<PostDto> result = feedQueryService.getFeed("user1", 0, 10);

        assertThat(result).isEmpty();
        verify(postClient, never()).getBatch(anyString(), anyString());
    }

    // ---------- ranking ----------

    @Test
    void getFeed_sameAge_higherEngagementRanksFirst() {
        Instant now = Instant.now();
        PostDto lowEngagement = post("low", now.minus(5, ChronoUnit.HOURS), 0, 0);
        PostDto highEngagement = post("high", now.minus(5, ChronoUnit.HOURS), 10, 5);
        mockPool(List.of("low", "high"));
        mockPosts(List.of(lowEngagement, highEngagement));

        List<PostDto> result = feedQueryService.getFeed("user1", 0, 10);

        assertThat(result).extracting(PostDto::id).containsExactly("high", "low");
    }

    @Test
    void getFeed_zeroEngagementForAll_fallsBackToPureRecencyNewestFirst() {
        Instant now = Instant.now();
        PostDto older = post("older", now.minus(10, ChronoUnit.HOURS), 0, 0);
        PostDto newer = post("newer", now.minus(1, ChronoUnit.HOURS), 0, 0);
        mockPool(List.of("older", "newer"));
        mockPosts(List.of(older, newer));

        List<PostDto> result = feedQueryService.getFeed("user1", 0, 10);

        assertThat(result).extracting(PostDto::id).containsExactly("newer", "older");
    }

    @Test
    void getFeed_heavyEngagementCanOutrankAnOlderPostOverANewerOne() {
        // A much older but heavily-engaged post should still be able to beat a
        // very fresh post with zero engagement, demonstrating the engagement
        // boost is not merely a tiebreaker.
        Instant now = Instant.now();
        PostDto viralButOld = post("viral", now.minus(6, ChronoUnit.HOURS), 500, 200);
        PostDto freshNoEngagement = post("fresh", now.minus(5, ChronoUnit.MINUTES), 0, 0);
        mockPool(List.of("fresh", "viral"));
        mockPosts(List.of(viralButOld, freshNoEngagement));

        List<PostDto> result = feedQueryService.getFeed("user1", 0, 10);

        assertThat(result).extracting(PostDto::id).containsExactly("viral", "fresh");
    }

    // ---------- pagination ----------

    @Test
    void getFeed_pagination_slicesRankedOrderNotRedisOrder() {
        Instant now = Instant.now();
        // Deliberately mocked pool order is scrambled relative to actual recency
        // ranking, to prove pagination slices the RANKED list, not pool order.
        PostDto p1 = post("p1", now.minus(1, ChronoUnit.HOURS), 0, 0);
        PostDto p2 = post("p2", now.minus(2, ChronoUnit.HOURS), 0, 0);
        PostDto p3 = post("p3", now.minus(3, ChronoUnit.HOURS), 0, 0);
        PostDto p4 = post("p4", now.minus(4, ChronoUnit.HOURS), 0, 0);
        PostDto p5 = post("p5", now.minus(5, ChronoUnit.HOURS), 0, 0);
        mockPool(List.of("p3", "p1", "p5", "p2", "p4"));
        mockPosts(List.of(p3, p1, p5, p2, p4));

        List<PostDto> firstPage = feedQueryService.getFeed("user1", 0, 2);
        List<PostDto> secondPage = feedQueryService.getFeed("user1", 1, 2);
        List<PostDto> thirdPage = feedQueryService.getFeed("user1", 2, 2);

        assertThat(firstPage).extracting(PostDto::id).containsExactly("p1", "p2");
        assertThat(secondPage).extracting(PostDto::id).containsExactly("p3", "p4");
        assertThat(thirdPage).extracting(PostDto::id).containsExactly("p5");
    }

    @Test
    void getFeed_pageBeyondAvailableResults_returnsEmptyList() {
        Instant now = Instant.now();
        mockPool(List.of("p1"));
        mockPosts(List.of(post("p1", now, 0, 0)));

        List<PostDto> result = feedQueryService.getFeed("user1", 5, 10);

        assertThat(result).isEmpty();
    }

    // ---------- postClient fallback ----------

    @Test
    void getFeed_postClientReturnsNullData_returnsEmptyList() {
        mockPool(List.of("p1"));
        when(postClient.getBatch(anyString(), anyString())).thenReturn(ApiResponse.error("post-service unavailable"));

        List<PostDto> result = feedQueryService.getFeed("user1", 0, 10);

        assertThat(result).isEmpty();
    }

    @Test
    void getFeed_postClientReturnsNullResponse_returnsEmptyList() {
        mockPool(List.of("p1"));
        when(postClient.getBatch(anyString(), anyString())).thenReturn(null);

        List<PostDto> result = feedQueryService.getFeed("user1", 0, 10);

        assertThat(result).isEmpty();
    }

    @Test
    void getFeed_postClientReturnsEmptyBatch_returnsEmptyList() {
        mockPool(List.of("p1"));
        mockPosts(List.of());

        List<PostDto> result = feedQueryService.getFeed("user1", 0, 10);

        assertThat(result).isEmpty();
    }

    // ---------- seen tracking / 7-day flop ----------

    @Test
    void getFeed_unseenPostOlderThanSevenDays_isFlopped() {
        Instant now = Instant.now();
        PostDto stale = post("stale", now.minus(8, ChronoUnit.DAYS), 0, 0);
        PostDto fresh = post("fresh", now.minus(1, ChronoUnit.HOURS), 0, 0);
        mockPool(List.of("stale", "fresh"));
        mockPosts(List.of(stale, fresh));
        mockSeen("user1", Set.of());

        List<PostDto> result = feedQueryService.getFeed("user1", 0, 10);

        assertThat(result).extracting(PostDto::id).containsExactly("fresh");
    }

    @Test
    void getFeed_whenAllPostsAreOlderThanSevenDaysAndUnseen_neverReturnsEmptyAndKeepsNewerFirst() {
        Instant now = Instant.now();
        PostDto older = post("older-15d", now.minus(15, ChronoUnit.DAYS), 0, 0);
        PostDto newer = post("newer-9d", now.minus(9, ChronoUnit.DAYS), 0, 0);
        mockPool(List.of("older-15d", "newer-9d"));
        mockPosts(List.of(older, newer));
        mockSeen("user1", Set.of());

        List<PostDto> result = feedQueryService.getFeed("user1", 0, 10);

        assertThat(result).extracting(PostDto::id).containsExactly("newer-9d", "older-15d");
    }

    @Test
    void getFeed_whenAllPostsAreOlderThanSevenDaysAndSomeAreSeen_keepsUnseenPostsAndPagination() {
        Instant now = Instant.now();
        PostDto seenOld = post("seen-9d", now.minus(9, ChronoUnit.DAYS), 0, 0);
        PostDto unseenMid = post("unseen-10d", now.minus(10, ChronoUnit.DAYS), 0, 0);
        PostDto unseenOlder = post("unseen-12d", now.minus(12, ChronoUnit.DAYS), 0, 0);
        mockPool(List.of("seen-9d", "unseen-10d", "unseen-12d"));
        mockPosts(List.of(seenOld, unseenMid, unseenOlder));
        mockSeen("user1", Set.of("seen-9d"));

        List<PostDto> page0 = feedQueryService.getFeed("user1", 0, 2);
        List<PostDto> page1 = feedQueryService.getFeed("user1", 1, 2);

        assertThat(page0).extracting(PostDto::id).containsExactly("unseen-10d", "unseen-12d");
        assertThat(page1).extracting(PostDto::id).containsExactly("seen-9d");
    }

    @Test
    void getFeed_seenPostOlderThanSevenDays_isNotFloppedJustDeprioritized() {
        Instant now = Instant.now();
        PostDto staleButSeen = post("stale", now.minus(8, ChronoUnit.DAYS), 0, 0);
        mockPool(List.of("stale"));
        mockPosts(List.of(staleButSeen));
        mockSeen("user1", Set.of("stale"));

        List<PostDto> result = feedQueryService.getFeed("user1", 0, 10);

        assertThat(result).extracting(PostDto::id).containsExactly("stale");
    }

    @Test
    void getFeed_seenPost_ranksBelowOtherwiseEqualUnseenPost() {
        Instant now = Instant.now();
        PostDto seen = post("seen", now.minus(1, ChronoUnit.HOURS), 3, 1);
        PostDto unseen = post("unseen", now.minus(1, ChronoUnit.HOURS), 3, 1);
        mockPool(List.of("seen", "unseen"));
        mockPosts(List.of(seen, unseen));
        mockSeen("user1", Set.of("seen"));

        List<PostDto> result = feedQueryService.getFeed("user1", 0, 10);

        assertThat(result).extracting(PostDto::id).containsExactly("unseen", "seen");
    }

    @Test
    void markSeen_addsPostIdsToUsersSeenSetAndSetsExpiry() {
        feedQueryService.markSeen("user1", List.of("p1", "p2"));

        verify(setOperations).add("feed:seen:user1", "p1", "p2");
        verify(redisTemplate).expire(eq("feed:seen:user1"), any(Duration.class));
    }

    @Test
    void markSeen_emptyList_doesNothing() {
        feedQueryService.markSeen("user1", List.of());

        verifyNoInteractions(setOperations);
        verify(redisTemplate, never()).expire(anyString(), any(Duration.class));
    }

    @Test
    void postDtoPreservesPlaceLinkedFieldsAndOmitsThemForLegacyPosts() throws Exception {
        var mapper = new com.fasterxml.jackson.databind.ObjectMapper().findAndRegisterModules();
        String placeLinkedJson = """
                {
                  "id": "post-review-1",
                  "authorId": "author1",
                  "content": "Review quán",
                  "mediaUrls": [],
                  "privacy": "PUBLIC",
                  "taggedUserIds": [],
                  "commentCount": 0,
                  "reactionCount": 1,
                  "pinned": false,
                  "shareCount": 0,
                  "createdAt": "2026-11-24T10:00:00Z",
                  "postType": "REVIEW",
                  "placeId": "place-1",
                  "version": 2
                }
                """;
        PostDto placeLinked = mapper.readValue(placeLinkedJson, PostDto.class);
        assertThat(placeLinked.postType()).isEqualTo("REVIEW");
        assertThat(placeLinked.placeId()).isEqualTo("place-1");
        assertThat(placeLinked.version()).isEqualTo(2L);
        var serializedTyped = mapper.readTree(mapper.writeValueAsString(placeLinked));
        assertThat(serializedTyped.path("postType").asText()).isEqualTo("REVIEW");
        assertThat(serializedTyped.path("placeId").asText()).isEqualTo("place-1");
        assertThat(serializedTyped.path("version").asLong()).isEqualTo(2L);

        String legacyPrivateJson = """
                {
                  "id": "post-legacy-1",
                  "authorId": "author1",
                  "content": "Bài cũ riêng tư",
                  "mediaUrls": [],
                  "privacy": "PRIVATE",
                  "taggedUserIds": [],
                  "commentCount": 0,
                  "reactionCount": 0,
                  "pinned": false,
                  "shareCount": 0,
                  "createdAt": "2026-10-01T08:00:00Z"
                }
                """;
        PostDto legacy = mapper.readValue(legacyPrivateJson, PostDto.class);
        assertThat(legacy.privacy()).isEqualTo("PRIVATE");
        assertThat(legacy.postType()).isNull();
        assertThat(legacy.placeId()).isNull();
        assertThat(legacy.version()).isNull();
        var serializedLegacy = mapper.readTree(mapper.writeValueAsString(legacy));
        assertThat(serializedLegacy.has("postType")).isFalse();
        assertThat(serializedLegacy.has("placeId")).isFalse();
        assertThat(serializedLegacy.has("version")).isFalse();
    }
}
