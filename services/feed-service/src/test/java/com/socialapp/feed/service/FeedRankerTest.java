package com.socialapp.feed.service;

import com.socialapp.feed.dto.FeedReason;
import com.socialapp.feed.dto.PostDto;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

class FeedRankerTest {

    private final FeedRanker ranker = new FeedRanker(1.5, 0.8, 0.5);

    @Test
    void scoreMatchesGravityEngagementReasonAndSeenFormula() {
        Instant now = Instant.parse("2026-12-19T12:00:00Z");
        PostDto review = new PostDto("p1", "bob", "Great coffee", List.of(), "PUBLIC", List.of(),
                null, null, null, 1, 2, false, 0, now.minus(2, ChronoUnit.HOURS))
                .withFeedReason(FeedReason.FRIEND_RATED);

        double expected = (1 + Math.log1p(2 + 2 * 1)) / Math.pow(4.0, 1.5) * 1.5;
        assertThat(ranker.score(review, false, now)).isCloseTo(expected, within(1e-9));
        assertThat(ranker.score(review, true, now)).isCloseTo(expected * 0.3, within(1e-9));
    }

    @Test
    void reasonWeightsOrderFriendRatedAboveOrdinaryAboveFriendLikedAboveDiscover() {
        Instant now = Instant.parse("2026-12-19T12:00:00Z");
        Instant twoHoursAgo = now.minus(2, ChronoUnit.HOURS);
        PostDto discover = post("d", twoHoursAgo).withFeedReason(FeedReason.DISCOVER);
        PostDto liked = post("l", twoHoursAgo).withFeedReason(FeedReason.FRIEND_LIKED);
        PostDto ordinary = post("o", twoHoursAgo);
        PostDto rated = post("r", twoHoursAgo).withFeedReason(FeedReason.FRIEND_RATED);

        List<PostDto> ranked = ranker.rank(List.of(discover, liked, ordinary, rated), Set.of(), now);

        assertThat(ranked).extracting(PostDto::id).containsExactly("r", "o", "l", "d");
    }

    private static PostDto post(String id, Instant createdAt) {
        return new PostDto(id, "author", "content", List.of(), "PUBLIC", List.of(),
                null, null, null, 0, 0, false, 0, createdAt);
    }
}
