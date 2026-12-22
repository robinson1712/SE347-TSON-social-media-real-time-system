package com.socialapp.feed.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.socialapp.common.exception.BadRequestException;
import com.socialapp.feed.client.PostClient;
import com.socialapp.feed.client.UserClient;
import com.socialapp.feed.dto.FeedPage;
import com.socialapp.feed.dto.FeedReason;
import com.socialapp.feed.dto.FeedSourcesDto;
import com.socialapp.feed.dto.PostDto;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Service;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Reads and ranks the home feed using pure social signals (no AI):
 * <ol>
 *   <li>Network candidates from Redis ZSET, verified on every read against current Friend/Follow relations.</li>
 *   <li>Outside-network PUBLIC candidates: posts liked by current friends ({@link FeedReason#FRIEND_LIKED})
 *       and recent PUBLIC reviews ({@link FeedReason#DISCOVER}).</li>
 *   <li>Gravity + engagement + reason-weight + seen-penalty ranking via {@link FeedRanker}.</li>
 *   <li>Optional session-order pinning via {@link FeedPageOrder} so later pages stay stable across reads.</li>
 * </ol>
 */
@Slf4j
@Service
public class FeedQueryService {

    private static final String FEED_KEY_PREFIX = "feed:";
    private static final String SEEN_KEY_PREFIX = "feed:seen:";
    private static final Duration SEEN_TTL = Duration.ofDays(14);

    /** How many readable network posts a read collects before re-ranking. */
    private static final int CANDIDATE_POOL_SIZE = 200;
    /** Ids hydrated per post-service batch call while scanning the ZSET. */
    private static final int SCAN_CHUNK_SIZE = 100;
    /** Fanout trims each feed to 500 ids; never scan past that. */
    private static final int MAX_SCAN = 500;
    private static final int DISCOVER_LIMIT = 30;
    private static final int MAX_PAGE_SIZE = 100;
    private static final int MAX_MARK_SEEN_IDS = 100;
    private static final int GOOD_REVIEW_SCORE = 4;
    /** Never-seen posts older than this are dropped when fresh posts exist. */
    private static final Duration FLOP_AGE = Duration.ofDays(7);

    private final StringRedisTemplate redisTemplate;
    private final PostClient postClient;
    private final UserClient userClient;
    private final FriendLikes friendLikes;
    private final FeedRanker ranker;
    private final FeedPageOrder pageOrder;

    public FeedQueryService(StringRedisTemplate redisTemplate, PostClient postClient, UserClient userClient) {
        this(redisTemplate, postClient, userClient, new FriendLikes(redisTemplate), new FeedRanker(1.5, 0.8, 0.5), null);
    }

    @Autowired
    public FeedQueryService(
            StringRedisTemplate redisTemplate,
            PostClient postClient,
            UserClient userClient,
            FriendLikes friendLikes,
            FeedRanker ranker,
            FeedPageOrder pageOrder) {
        this.redisTemplate = redisTemplate;
        this.postClient = postClient;
        this.userClient = userClient;
        this.friendLikes = friendLikes;
        this.ranker = ranker;
        this.pageOrder = pageOrder;
    }

    public List<PostDto> getFeed(String userId, int page, int size) {
        return getFeedPage(userId, page, size).items();
    }

    public FeedPage getFeedPage(String userId, int page, int size) {
        if (page < 0 || size < 1 || size > MAX_PAGE_SIZE) {
            throw new BadRequestException("Invalid pagination parameters: page must be >= 0 and size must be between 1 and 100");
        }
        FeedSourcesDto relationSources = userClient.getFeedSources(userId);
        Set<String> friends = resolveFriends(userId, relationSources);

        if (page > 0 && pageOrder != null) {
            try {
                FeedPageOrder.Order saved = pageOrder.get(userId, size);
                if (saved != null) {
                    var slice = pageOrder.pageSlice(saved, page, size,
                            ids -> reload(ids, saved.sources(), userId, friends, relationSources));
                    return new FeedPage(slice.items(), page, size, slice.hasNext(),
                            slice.hasNext() ? page + 1 : null);
                }
            } catch (DataAccessException | JsonProcessingException | IllegalArgumentException ignored) {
                // Stored order is optional: fall through and re-rank below.
            }
        }

        String key = FEED_KEY_PREFIX + userId;
        Set<String> seenIds = redisTemplate.opsForSet().members(SEEN_KEY_PREFIX + userId);
        final Set<String> seen = seenIds == null ? Collections.emptySet() : seenIds;

        Map<String, PostDto> readable = new LinkedHashMap<>();
        Set<String> scannedNetworkIds = new LinkedHashSet<>();
        for (int start = 0; start < MAX_SCAN && readable.size() < CANDIDATE_POOL_SIZE; start += SCAN_CHUNK_SIZE) {
            Set<String> chunk = redisTemplate.opsForZSet().reverseRange(key, start, start + SCAN_CHUNK_SIZE - 1);
            if (chunk == null || chunk.isEmpty()) {
                break;
            }
            scannedNetworkIds.addAll(chunk);
            List<String> ids = chunk.stream().filter(id -> !readable.containsKey(id)).toList();
            if (!ids.isEmpty()) {
                for (PostDto post : fetchPosts(ids, userId)) {
                    if (post != null && post.id() != null && ids.contains(post.id())
                            && allowedByCurrentRelation(post, userId, relationSources)) {
                        PostDto labelled = label(post, null, userId, friends, relationSources);
                        if (labelled != null) {
                            readable.putIfAbsent(post.id(), labelled);
                        }
                    }
                }
            }
            if (chunk.size() < SCAN_CHUNK_SIZE) {
                break;
            }
        }

        Map<String, FeedReason> outsideSources = outsideSources(userId, scannedNetworkIds, friends);
        if (!outsideSources.isEmpty()) {
            List<String> outsideIds = new ArrayList<>(outsideSources.keySet());
            for (int from = 0; from < outsideIds.size(); from += CANDIDATE_POOL_SIZE) {
                List<String> batch = outsideIds.subList(from, Math.min(from + CANDIDATE_POOL_SIZE, outsideIds.size()));
                for (PostDto post : fetchPosts(batch, userId)) {
                    if (post == null || post.id() == null || readable.containsKey(post.id())) {
                        continue;
                    }
                    PostDto labelled = label(post, outsideSources.get(post.id()), userId, friends, relationSources);
                    if (labelled != null) {
                        readable.putIfAbsent(post.id(), labelled);
                    }
                }
            }
        }

        Instant now = Instant.now();
        boolean hasFresh = readable.values().stream()
                .anyMatch(post -> post.postedAt() == null
                        || Duration.between(post.postedAt(), now).compareTo(FLOP_AGE) < 0);
        List<PostDto> eligible = readable.values().stream()
                .filter(post -> !hasFresh || !isFlopped(post, seen, now))
                .toList();
        List<PostDto> ranked = ranker.rank(eligible, seen, now);

        if (page == 0 && pageOrder != null) {
            try {
                pageOrder.begin(userId, size, ranked, outsideSources);
            } catch (DataAccessException | JsonProcessingException ignored) {
                pageOrder.clear(userId, size);
            }
        }
        return FeedPage.of(ranked, page, size);
    }

    private Map<String, FeedReason> outsideSources(String userId, Set<String> network, Set<String> friends) {
        Map<String, FeedReason> sources = new LinkedHashMap<>();
        if (friendLikes != null && !friends.isEmpty()) {
            friendLikes.likedBy(friends).forEach(id -> sources.put(id, FeedReason.FRIEND_LIKED));
        }
        List<String> recentReviews = postClient.getRecentPublicReviewIds(userId, DISCOVER_LIMIT);
        if (recentReviews != null) {
            recentReviews.forEach(id -> sources.putIfAbsent(id, FeedReason.DISCOVER));
        }
        sources.keySet().removeAll(network);
        return sources;
    }

    private Map<String, PostDto> reload(List<String> ids, Map<String, FeedReason> sources, String userId,
                                        Set<String> friends, FeedSourcesDto relationSources) {
        List<String> current = ids;
        if (ids.stream().anyMatch(id -> sources.get(id) == FeedReason.FRIEND_LIKED)) {
            Set<String> liked = friendLikes != null ? friendLikes.likedBy(friends) : Set.of();
            current = ids.stream()
                    .filter(id -> sources.get(id) != FeedReason.FRIEND_LIKED || liked.contains(id))
                    .toList();
        }
        Map<String, PostDto> posts = new LinkedHashMap<>();
        for (int from = 0; from < current.size(); from += CANDIDATE_POOL_SIZE) {
            List<String> batch = current.subList(from, Math.min(from + CANDIDATE_POOL_SIZE, current.size()));
            for (PostDto post : fetchPosts(batch, userId)) {
                if (post == null || post.id() == null) {
                    continue;
                }
                FeedReason source = sources.get(post.id());
                PostDto labelled = label(post, source, userId, friends, relationSources);
                if (labelled != null) {
                    posts.putIfAbsent(post.id(), labelled);
                }
            }
        }
        return posts;
    }

    private PostDto label(PostDto post, FeedReason source, String viewerId, Set<String> friends,
                          FeedSourcesDto relationSources) {
        if (source == null) {
            if (!allowedByCurrentRelation(post, viewerId, relationSources)) {
                return null;
            }
        } else {
            // Only PUBLIC posts by other people may enter the feed from outside the viewer's network.
            if (viewerId.equals(post.authorId()) || !"PUBLIC".equals(post.privacy())) {
                return null;
            }
        }
        boolean personal = post.pageId() == null || post.pageId().isBlank();
        if (personal && post.authorId() != null && friends.contains(post.authorId())) {
            return isGoodReview(post) ? post.withFeedReason(FeedReason.FRIEND_RATED) : post;
        }
        return source == null ? post : post.withFeedReason(source);
    }

    private boolean isGoodReview(PostDto post) {
        return "REVIEW".equals(post.postType()) && post.review() != null && post.review().authorScore() != null
                && post.review().authorScore() >= GOOD_REVIEW_SCORE;
    }

    private Set<String> resolveFriends(String viewerId, FeedSourcesDto relationSources) {
        if (relationSources != null && relationSources.friendIds() != null) {
            return Set.copyOf(relationSources.friendIds());
        }
        List<String> friendIds = userClient.getFriendIds(viewerId);
        return friendIds == null ? Set.of() : Set.copyOf(friendIds);
    }

    /**
     * A network feed entry stays only while one of its sources still holds: own post,
     * Fanpage/legacy rows (their own read rules apply in post-service), a
     * current Friend, or a current Follow — and Follow only ever carries PUBLIC.
     * {@code sources == null} means user-service is unavailable; post-service's
     * read check is then the only filter rather than emptying the feed.
     */
    static boolean allowedByCurrentRelation(PostDto post, String viewerId, FeedSourcesDto sources) {
        if (sources == null || viewerId.equals(post.authorId())) {
            return true;
        }
        if (post.pageId() != null || post.groupId() != null) {
            return true;
        }
        if (sources.friendIds() != null && sources.friendIds().contains(post.authorId())) {
            return true;
        }
        return "PUBLIC".equals(post.privacy())
                && sources.followingIds() != null && sources.followingIds().contains(post.authorId());
    }

    /** Records that [userId] has had these posts rendered in their feed — drops null/blank IDs and caps at 100. */
    public void markSeen(String userId, List<String> postIds) {
        if (postIds == null || postIds.isEmpty()) {
            return;
        }
        List<String> validIds = postIds.stream()
                .filter(id -> id != null && !id.isBlank())
                .map(String::trim)
                .distinct()
                .limit(MAX_MARK_SEEN_IDS)
                .toList();
        if (validIds.isEmpty()) {
            return;
        }
        String key = SEEN_KEY_PREFIX + userId;
        redisTemplate.opsForSet().add(key, validIds.toArray(new String[0]));
        redisTemplate.expire(key, SEEN_TTL);
    }

    private boolean isFlopped(PostDto post, Set<String> seen, Instant now) {
        Instant posted = post.postedAt();
        if (posted == null || seen.contains(post.id())) {
            return false;
        }
        return Duration.between(posted, now).compareTo(FLOP_AGE) >= 0;
    }

    private List<PostDto> fetchPosts(List<String> postIds, String viewerId) {
        var response = postClient.getBatch(String.join(",", postIds), viewerId);
        if (response == null || response.data() == null) {
            return Collections.emptyList();
        }
        return response.data();
    }
}
