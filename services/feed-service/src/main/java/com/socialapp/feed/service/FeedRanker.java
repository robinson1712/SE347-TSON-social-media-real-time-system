package com.socialapp.feed.service;

import com.socialapp.feed.dto.PostDto;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.time.Instant;
import java.util.Collection;
import java.util.Comparator;
import java.util.List;
import java.util.Set;

/**
 * Pure social feed ranking formula:
 * <pre>
 * score = (1 + ln(1 + reactions + 2 * comments)) / (ageHours + 2)^1.5
 *         * reason weight (friend's good review 1.5, liked by a friend 0.8, stranger 0.5, otherwise 1)
 *         * 0.3 when the viewer has already seen the post
 * </pre>
 */
@Component
public class FeedRanker {

    private static final double COMMENT_WEIGHT = 2.0;
    /** Hacker News uses 1.8; a social feed wants posts to fade a bit slower. */
    private static final double GRAVITY = 1.5;
    /** Keeps a brand-new post from dividing by zero and softens the first two hours. */
    private static final double AGE_OFFSET_HOURS = 2;
    /** A seen post goes down, it is not hidden: it can come back when there is little else to show. */
    private static final double SEEN_PENALTY = 0.3;

    private final double friendRated;
    private final double friendLiked;
    private final double discover;

    public FeedRanker(@Value("${feed.weight.friend-rated:1.5}") double friendRated,
                      @Value("${feed.weight.friend-liked:0.8}") double friendLiked,
                      @Value("${feed.weight.discover:0.5}") double discover) {
        this.friendRated = friendRated;
        this.friendLiked = friendLiked;
        this.discover = discover;
    }

    private record Scored(PostDto post, double score) {}

    /** Highest score first. Equal scores: newest first, then by id, so the same input always gives the same order. */
    List<PostDto> rank(Collection<PostDto> posts, Set<String> seen, Instant now) {
        return posts.stream()
                .map(post -> new Scored(post, score(post, seen.contains(post.id()), now)))
                .sorted(Comparator.comparingDouble(Scored::score).reversed()
                        .thenComparing(row -> row.post().postedAt(), Comparator.nullsFirst(Comparator.reverseOrder()))
                        .thenComparing(row -> row.post().id()))
                .map(Scored::post)
                .toList();
    }

    double score(PostDto post, boolean seen, Instant now) {
        double engagement = post.reactionCount() + COMMENT_WEIGHT * post.commentCount();
        double decay = Math.pow(ageHours(post, now) + AGE_OFFSET_HOURS, GRAVITY);
        double score = (1 + Math.log1p(engagement)) / decay * weight(post);
        return seen ? score * SEEN_PENALTY : score;
    }

    private double weight(PostDto post) {
        if (post.feedReason() == null) {
            return 1;
        }
        return switch (post.feedReason()) {
            case FRIEND_RATED -> friendRated;
            case FRIEND_LIKED -> friendLiked;
            case DISCOVER -> discover;
        };
    }

    private double ageHours(PostDto post, Instant now) {
        Instant posted = post.postedAt();
        // A clock that runs ahead on another service must not give a negative age.
        return posted == null ? 0 : Math.max(0, Duration.between(posted, now).toMinutes() / 60.0);
    }
}
