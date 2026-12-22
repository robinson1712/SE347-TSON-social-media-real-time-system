package com.socialapp.feed.service;

import com.socialapp.common.event.ReactionEvent;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.core.RedisOperations;
import org.springframework.data.redis.core.SessionCallback;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ZSetOperations.TypedTuple;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Remembers each user's latest liked posts in {@code feed:likes:{userId}} (post id, time of the like).
 * <p>
 * The feed reads the lists of the viewer's current friends. Likes are not copied into friends' feeds, so an unlike
 * or an unfriend counts from the next read with nothing to clean up.
 */
@Component
public class FriendLikes {

    private static final String KEY_PREFIX = "feed:likes:";
    private static final int KEPT_PER_USER = 50;
    private static final Duration TTL = Duration.ofDays(30);
    private static final int READ_PER_FRIEND = 10;
    static final int MAX_POSTS = 50;
    /** SAD and ANGRY are reactions too, but not a reason to show the post to friends. */
    private static final Set<String> POSITIVE = Set.of("LIKE", "LOVE", "HAHA", "WOW");

    private final StringRedisTemplate redis;

    public FriendLikes(StringRedisTemplate redis) {
        this.redis = redis;
    }

    /** Takes new, changed and removed reactions. Replaying the same event gives the same list. */
    public void record(ReactionEvent event) {
        if (!"POST".equals(event.targetType()) || event.userId() == null || event.targetId() == null) {
            return;
        }
        String key = KEY_PREFIX + event.userId();
        if (event.removed() || !POSITIVE.contains(event.reactionType())) {
            redis.opsForZSet().remove(key, event.targetId());
            return;
        }
        long score = event.occurredAt() != null ? event.occurredAt().toEpochMilli() : System.currentTimeMillis();
        redis.opsForZSet().add(key, event.targetId(), score);
        redis.opsForZSet().removeRange(key, 0, -(KEPT_PER_USER + 1));
        redis.expire(key, TTL);
    }

    /** Posts these friends liked, the most recently liked first. Empty when Redis cannot answer. */
    Set<String> likedBy(Collection<String> friendIds) {
        if (friendIds == null || friendIds.isEmpty()) {
            return Set.of();
        }
        Map<String, Double> likedAt = new HashMap<>();
        try {
            List<Object> results = latestLikes(friendIds);
            if (results == null) {
                return Set.of();
            }
            for (Object likes : results) {
                if (!(likes instanceof Collection<?> entries)) {
                    continue;
                }
                for (Object entry : entries) {
                    if (entry instanceof TypedTuple<?> like && like.getValue() != null && like.getScore() != null) {
                        likedAt.merge((String) like.getValue(), like.getScore(), Math::max);
                    }
                }
            }
        } catch (RuntimeException unavailable) {
            // Friends' likes only add to the feed.
            return Set.of();
        }
        var newest = new LinkedHashSet<String>();
        likedAt.entrySet().stream()
                .sorted(Map.Entry.<String, Double>comparingByValue(Comparator.reverseOrder())
                        .thenComparing(Map.Entry.comparingByKey()))
                .limit(MAX_POSTS)
                .forEach(like -> newest.add(like.getKey()));
        return newest;
    }

    /** One list per friend, read in a single round trip. */
    private List<Object> latestLikes(Collection<String> friendIds) {
        return redis.executePipelined(new SessionCallback<Object>() {
            @Override
            @SuppressWarnings("unchecked")
            public <K, V> Object execute(RedisOperations<K, V> operations) {
                var likes = ((RedisOperations<String, String>) operations).opsForZSet();
                friendIds.forEach(id -> likes.reverseRangeWithScores(KEY_PREFIX + id, 0, READ_PER_FRIEND - 1));
                return null;
            }
        });
    }
}
