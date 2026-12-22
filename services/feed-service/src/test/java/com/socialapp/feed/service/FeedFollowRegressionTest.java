package com.socialapp.feed.service;

import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.event.PostCreatedEvent;
import com.socialapp.feed.client.FanpageClient;
import com.socialapp.feed.client.PostClient;
import com.socialapp.feed.client.UserClient;
import com.socialapp.feed.dto.FeedPage;
import com.socialapp.feed.dto.FeedSourcesDto;
import com.socialapp.feed.dto.PostDto;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.core.SetOperations;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ZSetOperations;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyDouble;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * PB-55 AC1, AC2, AC5 end to end inside feed-service: fanout writes into an
 * in-memory Redis ZSET, reads go through FeedQueryService, and post-service /
 * user-service are fakes that apply the real read rules (PUBLIC to anyone,
 * FRIENDS to friends only, Follow never upgrades to Friend).
 */
class FeedFollowRegressionTest {

    private final Map<String, Map<String, Double>> zsets = new HashMap<>();
    private final Map<String, PostDto> posts = new LinkedHashMap<>();
    private final Set<String> friendships = new HashSet<>();
    private final Set<String> follows = new HashSet<>();
    private final List<String> batchCalls = new ArrayList<>();
    private long clock = 1_000_000L;

    private FeedFanoutService fanout;
    private FeedQueryService feed;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        StringRedisTemplate redis = mock(StringRedisTemplate.class);
        ZSetOperations<String, String> zset = mock(ZSetOperations.class);
        SetOperations<String, String> sets = mock(SetOperations.class);
        when(redis.opsForZSet()).thenReturn(zset);
        when(redis.opsForSet()).thenReturn(sets);
        when(sets.members(anyString())).thenReturn(Set.of());
        when(zset.add(anyString(), anyString(), anyDouble())).thenAnswer(inv -> {
            zsets.computeIfAbsent(inv.getArgument(0), k -> new HashMap<>())
                    .put(inv.getArgument(1), (double) clock++);
            return true;
        });
        when(zset.removeRange(anyString(), anyLong(), anyLong())).thenReturn(0L);
        when(zset.reverseRange(anyString(), anyLong(), anyLong())).thenAnswer(inv -> {
            List<String> ordered = zsets.getOrDefault(inv.getArgument(0), Map.of()).entrySet().stream()
                    .sorted(Map.Entry.<String, Double>comparingByValue().reversed())
                    .map(Map.Entry::getKey).toList();
            int from = (int) Math.min((long) inv.getArgument(1), ordered.size());
            int to = (int) Math.min((long) inv.getArgument(2) + 1, ordered.size());
            return new LinkedHashSet<>(ordered.subList(from, to));
        });

        UserClient users = new UserClient() {
            @Override
            public List<String> getFriendIds(String id) {
                return friendsOf(id);
            }

            @Override
            public List<String> getFollowerIds(String id) {
                return follows.stream().filter(f -> f.endsWith(">" + id)).map(f -> f.split(">")[0]).sorted().toList();
            }

            @Override
            public FeedSourcesDto getFeedSources(String id) {
                return new FeedSourcesDto(friendsOf(id),
                        follows.stream().filter(f -> f.startsWith(id + ">")).map(f -> f.split(">")[1]).sorted().toList());
            }
        };
        PostClient postService = new PostClient() {
            @Override
            public ApiResponse<List<PostDto>> getBatch(String ids, String viewerId) {
                batchCalls.add(ids);
                List<PostDto> readable = Arrays.stream(ids.split(","))
                        .map(posts::get)
                        .filter(post -> post != null && canView(post, viewerId))
                        .toList();
                return ApiResponse.success(readable);
            }

            @Override
            public List<String> getRecentPublicReviewIds(String viewerId, int limit) {
                return List.of();
            }

            @Override
            public ApiResponse<List<PostDto>> getRecentByAuthor(String authorId, String viewerId, int limit) {
                return ApiResponse.success(List.of());
            }
        };
        fanout = new FeedFanoutService(redis, mock(FanpageClient.class), users);
        feed = new FeedQueryService(redis, postService, users);
    }

    @Test
    void ac1FollowWithoutFriendshipDeliversPublicButNeverFriendsShare() {
        follow("a", "b");
        publish("b-public", "b", "PUBLIC");
        publish("b-friends", "b", "FRIENDS");

        assertThat(zsets.get("feed:a")).containsOnlyKeys("b-public");
        assertThat(ids(feed.getFeedPage("a", 0, 20))).containsExactly("b-public");
    }

    @Test
    void ac1FriendsShareAlreadyInZsetIsDroppedAtReadTimeAfterUnfriend() {
        befriend("a", "b");
        publish("b-friends", "b", "FRIENDS");
        assertThat(ids(feed.getFeedPage("a", 0, 20))).containsExactly("b-friends");

        unfriend("a", "b");
        follow("a", "b");

        assertThat(zsets.get("feed:a")).containsKey("b-friends");
        assertThat(ids(feed.getFeedPage("a", 0, 20))).isEmpty();
    }

    @Test
    void ac2UnfollowRemovesFollowOnlyPostsAndRefollowRestoresThem() {
        follow("a", "b");
        publish("b-public", "b", "PUBLIC");
        publish("a-own", "a", "PUBLIC");
        assertThat(ids(feed.getFeedPage("a", 0, 20))).containsExactlyInAnyOrder("b-public", "a-own");

        unfollow("a", "b");
        assertThat(ids(feed.getFeedPage("a", 0, 20))).containsExactly("a-own");

        follow("a", "b");
        assertThat(ids(feed.getFeedPage("a", 0, 20))).containsExactlyInAnyOrder("b-public", "a-own");
    }

    @Test
    void ac2UnfollowKeepsPostsStillAllowedThroughFriendshipAndDoesNotGrantFriendAudience() {
        befriend("a", "c");
        follow("a", "c");
        follow("a", "b");
        publish("c-public", "c", "PUBLIC");
        publish("c-friends", "c", "FRIENDS");
        publish("b-public", "b", "PUBLIC");
        publish("b-friends", "b", "FRIENDS");

        unfollow("a", "c");
        unfollow("a", "b");

        assertThat(ids(feed.getFeedPage("a", 0, 20)))
                .as("friend source keeps C's posts; B's follow-only post is gone; B's FRIENDS post never appears")
                .containsExactlyInAnyOrder("c-public", "c-friends");
    }

    @Test
    void ac5UnreadableRunAtTheTopDoesNotEndTheFeed() {
        follow("a", "b");
        for (int i = 0; i < 10; i++) {
            publish("b-public-" + i, "b", "PUBLIC");
        }
        // 150 newer entries the reader may not see any more (e.g. FRIENDS posts of an ex-friend).
        for (int i = 0; i < 150; i++) {
            posts.put("x-" + i, post("x-" + i, "x", "FRIENDS"));
            zsets.computeIfAbsent("feed:a", k -> new HashMap<>()).put("x-" + i, (double) clock++);
        }

        FeedPage first = feed.getFeedPage("a", 0, 20);

        assertThat(ids(first)).hasSize(10).allMatch(id -> id.startsWith("b-public-"));
        assertThat(first.hasNext()).isFalse();
        assertThat(batchCalls).as("scan continued past the first chunk of unreadable ids").hasSizeGreaterThan(1);
    }

    @Test
    void ac5PagesAreStableWithoutDuplicatesAndMetadataReachesTheEnd() {
        follow("a", "b");
        for (int i = 0; i < 45; i++) {
            publish("b-" + i, "b", "PUBLIC");
            posts.put("hidden-" + i, post("hidden-" + i, "x", "FRIENDS"));
            zsets.computeIfAbsent("feed:a", k -> new HashMap<>()).put("hidden-" + i, (double) clock++);
        }

        List<String> seen = new ArrayList<>();
        int page = 0;
        FeedPage current;
        do {
            current = feed.getFeedPage("a", page, 20);
            seen.addAll(ids(current));
            assertThat(current.page()).isEqualTo(page);
            assertThat(current.nextPage()).isEqualTo(current.hasNext() ? page + 1 : null);
            page++;
        } while (current.hasNext());

        assertThat(page).isEqualTo(3);
        assertThat(seen).hasSize(45).doesNotHaveDuplicates().allMatch(id -> id.startsWith("b-"));
    }

    // ---------- fake world ----------

    private void publish(String id, String authorId, String privacy) {
        posts.put(id, post(id, authorId, privacy));
        fanout.fanout(new PostCreatedEvent(id, authorId, null, null, privacy, Instant.now()));
    }

    private PostDto post(String id, String authorId, String privacy) {
        return new PostDto(id, authorId, "content", List.of(), privacy, List.of(), null, null, null,
                0, 0, false, 0, Instant.now().minus(1, ChronoUnit.HOURS).plusMillis(clock));
    }

    private boolean canView(PostDto post, String viewerId) {
        if (post.authorId().equals(viewerId)) return true;
        return switch (post.privacy()) {
            case "PUBLIC" -> true;
            case "FRIENDS" -> friendsOf(post.authorId()).contains(viewerId);
            default -> false;
        };
    }

    private List<String> friendsOf(String id) {
        return friendships.stream().filter(pair -> Arrays.asList(pair.split("&")).contains(id))
                .map(pair -> Arrays.stream(pair.split("&")).filter(other -> !other.equals(id)).findFirst().orElseThrow())
                .sorted().collect(Collectors.toList());
    }

    private void befriend(String a, String b) {
        friendships.add(pair(a, b));
    }

    private void unfriend(String a, String b) {
        friendships.remove(pair(a, b));
    }

    private void follow(String follower, String followee) {
        follows.add(follower + ">" + followee);
    }

    private void unfollow(String follower, String followee) {
        follows.remove(follower + ">" + followee);
    }

    private static String pair(String a, String b) {
        return a.compareTo(b) < 0 ? a + "&" + b : b + "&" + a;
    }

    private static List<String> ids(FeedPage page) {
        return page.items().stream().map(PostDto::id).toList();
    }
}
