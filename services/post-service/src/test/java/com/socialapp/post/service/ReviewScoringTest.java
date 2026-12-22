package com.socialapp.post.service;

import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.HashMap;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

class ReviewScoringTest {
    private static final Instant T = Instant.parse("2026-01-01T00:00:00Z");

    private static ReviewScoring.ReviewInput review(String id, String author, int days, String status, int a, int n, Double c) {
        return new ReviewScoring.ReviewInput(id, author, T.plusSeconds(days * 86_400L), status, a, n, c);
    }

    @Test
    void withoutCommunityRatingsScoreEqualsAuthorScoreAndWeightIsOne() {
        assertThat(ReviewScoring.reviewScore(4, 0, null)).isEqualTo(4.0);
        assertThat(ReviewScoring.weight(0)).isEqualTo(1.0);
    }

    @Test
    void withCommunityRatingsScoreIsHalfAuthorHalfCommunity() {
        assertThat(ReviewScoring.reviewScore(5, 2, 3.0)).isEqualTo(4.0);
        assertThat(ReviewScoring.reviewScore(2, 3, 4.5)).isEqualTo(3.25);
        assertThat(ReviewScoring.weight(1)).isCloseTo(2.0, within(1e-12));
        assertThat(ReviewScoring.weight(3)).isCloseTo(3.0, within(1e-12));
        assertThat(ReviewScoring.weight(7)).isCloseTo(4.0, within(1e-12));
        assertThat(ReviewScoring.weight(2)).isCloseTo(1 + Math.log(3) / Math.log(2), within(1e-12));
    }

    @Test
    void updatingARatingDoesNotIncreaseN() {
        // Ratings are keyed by rater, mirroring unique(review_post_id, rater_id) + upsert.
        var ratings = new HashMap<String, Integer>();
        ratings.put("rater", 1);
        ratings.put("rater", 5);
        ratings.put("other", 3);
        double mean = ratings.values().stream().mapToInt(Integer::intValue).average().orElseThrow();
        assertThat(ratings).hasSize(2);
        assertThat(ReviewScoring.reviewScore(4, ratings.size(), mean)).isEqualTo(4.0);
        assertThat(ReviewScoring.weight(ratings.size())).isCloseTo(1 + Math.log(3) / Math.log(2), within(1e-12));
    }

    @Test
    void placeScoreIsWeightedAverageOfEachAuthorsLatestPublishedReview() {
        var score = ReviewScoring.placeScore(List.of(
                review("a-old", "alice", 0, "PUBLISHED", 1, 0, null),   // superseded by alice's newer review
                review("a-new", "alice", 40, "PUBLISHED", 5, 1, 3.0),   // P = 4, w = 2
                review("b", "bob", 5, "PUBLISHED", 2, 0, null)));       // P = 2, w = 1
        assertThat(score.reviewCount()).isEqualTo(2);
        assertThat(score.rating()).isEqualTo(ReviewScoring.round((2 * 4.0 + 1 * 2.0) / 3));
    }

    @Test
    void removedLatestReviewFallsBackToAuthorsPreviousValidReview() {
        var score = ReviewScoring.placeScore(List.of(
                review("a-old", "alice", 0, "PUBLISHED", 3, 0, null),
                review("a-new", "alice", 40, "DELETED", 5, 7, 5.0)));
        assertThat(score).isEqualTo(new ReviewScoring.PlaceScore(3.0, 1));
    }

    @Test
    void placeWithoutValidReviewsHasNoScore() {
        assertThat(ReviewScoring.placeScore(List.of())).isEqualTo(ReviewScoring.PlaceScore.NONE);
        assertThat(ReviewScoring.placeScore(List.of(review("x", "alice", 0, "DELETED", 5, 0, null))).rating()).isNull();
    }

    /** SRS fixture F-2 (AT-11, AT-12): A=4, votes [5,3] -> C=4, P=4, w=1+log2(3); changing 5 to 3 keeps n=2, C=3, P=3.5. */
    @Test
    void fixtureF2ChangingAVoteKeepsNAndMovesTheScore() {
        assertThat(ReviewScoring.reviewScore(4, 2, (5 + 3) / 2.0)).isEqualTo(4.0);
        assertThat(ReviewScoring.weight(2)).isCloseTo(2.585, within(1e-3));
        assertThat(ReviewScoring.reviewScore(4, 2, (3 + 3) / 2.0)).isEqualTo(3.5);
    }

    /** SRS fixtures F-3 and F-4 (AT-14, AT-24): R=4.25 with only X's newest REVIEW; removing it falls back to R1 and gives R=3.5. */
    @Test
    void fixtureF3AndF4PlaceScoreAndFallbackMatchTheSrs() {
        var y = review("y", "Y", 10, "PUBLISHED", 3, 3, 5.0);                  // C=5, P=4, w=3
        var r1 = review("x-r1", "X", 0, "PUBLISHED", 2, 0, null);               // old REVIEW, A=2
        var r2 = review("x-r2", "X", 40, "PUBLISHED", 5, 0, null);              // newest, A=5
        assertThat(ReviewScoring.placeScore(List.of(r1, r2, y))).isEqualTo(new ReviewScoring.PlaceScore(4.25, 2));
        var r2Removed = review("x-r2", "X", 40, "REMOVED", 5, 0, null);
        assertThat(ReviewScoring.placeScore(List.of(r1, r2Removed, y))).isEqualTo(new ReviewScoring.PlaceScore(3.5, 2));
    }
}
