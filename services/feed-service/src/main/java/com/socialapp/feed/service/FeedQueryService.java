package com.socialapp.feed.service;

import com.socialapp.feed.client.PostClient;
import com.socialapp.feed.client.UserClient;
import com.socialapp.feed.dto.FeedPage;
import com.socialapp.feed.dto.FeedSourcesDto;
import com.socialapp.feed.dto.PostDto;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Service;

import java.time.Duration;
import java.time.Instant;
import java.util.Collections;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Reads pull a bounded, recency-ordered candidate window out of Redis, then
 * re-rank it by a Hacker-News-style gravity score: engagement (reactions +
 * heavier-weighted comments) pushes a post up, but the boost decays as the
 * post ages, so a post that went viral yesterday doesn't permanently bury
 * everything posted since. Fanout (see FeedFanoutService) still writes pure
 * recency into the ZSET — ranking only happens at read time, which keeps
 * writes cheap and means the ranking formula can change without touching any
 * stored data.
 * <p>
 * PostClient carries its own Resilience4j circuit breaker + fallback (see
 * application.yml and PostClientFallbackFactory) — if post-service is down,
 * fetchPosts() below simply gets an empty list back instead of throwing, so a
 * feed request degrades to "temporarily empty" rather than failing outright.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class FeedQueryService {

    private static final String FEED_KEY_PREFIX = "feed:";
    private static final String SEEN_KEY_PREFIX = "feed:seen:";
    /** Seen-post markers don't need to live forever — this is long enough to cover the 7-day flop window below with room to spare. */
    private static final Duration SEEN_TTL = Duration.ofDays(14);

    /** How many readable posts a read collects before re-ranking. */
    private static final int CANDIDATE_POOL_SIZE = 200;
    /** Ids hydrated per post-service batch call while scanning the ZSET. */
    private static final int SCAN_CHUNK_SIZE = 100;
    /** Fanout trims each feed to 500 ids; never scan past that. */
    private static final int MAX_SCAN = 500;

    private static final double REACTION_WEIGHT = 1.0;
    private static final double COMMENT_WEIGHT = 2.0;
    /** Hacker News uses 1.8; a social feed wants engagement to decay a bit slower. */
    private static final double GRAVITY = 1.5;

    /** A post you've already seen is de-prioritized, not hidden — it can still resurface if there's little else to show. */
    private static final double SEEN_PENALTY = 0.3;
    /** Never-seen posts older than this are dropped from the feed entirely ("flopped") rather than just decayed further. */
    private static final Duration FLOP_AGE = Duration.ofDays(7);

    private final StringRedisTemplate redisTemplate;
    private final PostClient postClient;
    private final UserClient userClient;

    public List<PostDto> getFeed(String userId, int page, int size) {
        return getFeedPage(userId, page, size).items();
    }

    /**
     * Reads the feed with permissions evaluated now, not at fanout time:
     * post-service drops what the viewer may not read (privacy, block,
     * pending), then the current Friend/Follow relations drop entries that
     * only arrived through a relation that no longer exists. The ZSET is
     * scanned chunk by chunk so a run of unreadable ids never ends the feed
     * early while readable posts remain further back.
     */
    public FeedPage getFeedPage(String userId, int page, int size) {
        int safePage = Math.max(page, 0);
        int safeSize = Math.max(1, Math.min(size, 100));
        String key = FEED_KEY_PREFIX + userId;

        Set<String> seenIds = redisTemplate.opsForSet().members(SEEN_KEY_PREFIX + userId);
        final Set<String> seen = seenIds == null ? Collections.emptySet() : seenIds;
        FeedSourcesDto sources = userClient.getFeedSources(userId);

        Map<String, PostDto> readable = new LinkedHashMap<>();
        for (int start = 0; start < MAX_SCAN && readable.size() < CANDIDATE_POOL_SIZE; start += SCAN_CHUNK_SIZE) {
            Set<String> chunk = redisTemplate.opsForZSet().reverseRange(key, start, start + SCAN_CHUNK_SIZE - 1);
            if (chunk == null || chunk.isEmpty()) {
                break;
            }
            List<String> ids = chunk.stream().filter(id -> !readable.containsKey(id)).toList();
            if (!ids.isEmpty()) {
                for (PostDto post : fetchPosts(ids, userId)) {
                    if (post != null && post.id() != null && ids.contains(post.id())
                            && allowedByCurrentRelation(post, userId, sources)) {
                        readable.putIfAbsent(post.id(), post);
                    }
                }
            }
            if (chunk.size() < SCAN_CHUNK_SIZE) {
                break;
            }
        }

        Instant now = Instant.now();
        // Only apply the 7-day unseen flop filter when at least one post in the pool is fresh;
        // otherwise keep all readable posts ranked so stale feeds and pagination never collapse after markSeen.
        boolean hasFresh = readable.values().stream()
                .anyMatch(post -> post.createdAt() == null
                        || Duration.between(post.createdAt(), now).compareTo(FLOP_AGE) < 0);
        List<PostDto> ranked = readable.values().stream()
                .filter(post -> !hasFresh || !isFlopped(post, seen, now))
                .sorted(Comparator.comparingDouble((PostDto post) -> rankScore(post, seen, now)).reversed()
                        .thenComparing(PostDto::id))
                .toList();
        return FeedPage.of(ranked, safePage, safeSize);
    }

    /**
     * A feed entry stays only while one of its sources still holds: own post,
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

    /** Records that [userId] has had these posts rendered in their feed — see rankScore/isFlopped for how this is used on the next read. */
    public void markSeen(String userId, List<String> postIds) {
        if (postIds == null || postIds.isEmpty()) {
            return;
        }
        String key = SEEN_KEY_PREFIX + userId;
        redisTemplate.opsForSet().add(key, postIds.toArray(new String[0]));
        redisTemplate.expire(key, SEEN_TTL);
    }

    private boolean isFlopped(PostDto post, Set<String> seen, Instant now) {
        if (post.createdAt() == null || seen.contains(post.id())) {
            return false;
        }
        return Duration.between(post.createdAt(), now).compareTo(FLOP_AGE) >= 0;
    }

    private double rankScore(PostDto post, Set<String> seen, Instant now) {
        double ageHours = post.createdAt() == null
                ? 0
                : Duration.between(post.createdAt(), now).toMinutes() / 60.0;

        // Pure time decay — with zero engagement this alone reduces to a plain
        // recency ordering, so a feed of never-reacted-to posts still reads
        // newest-first exactly like before this feature existed.
        double recencyScore = 1.0 / Math.pow(ageHours + 2, GRAVITY);

        // Multiplicative boost from engagement, comments weighted heavier than
        // reactions since leaving a comment is a stronger signal than a tap.
        double engagement = REACTION_WEIGHT * post.reactionCount() + COMMENT_WEIGHT * post.commentCount();
        double engagementBoost = Math.log(1 + engagement);

        double score = recencyScore * (1 + engagementBoost);
        return seen.contains(post.id()) ? score * SEEN_PENALTY : score;
    }

    private List<PostDto> fetchPosts(List<String> postIds, String viewerId) {
        var response = postClient.getBatch(String.join(",", postIds), viewerId);
        if (response == null || response.data() == null) {
            return Collections.emptyList();
        }
        return response.data();
    }
}
