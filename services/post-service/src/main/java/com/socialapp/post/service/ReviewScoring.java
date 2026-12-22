package com.socialapp.post.service;

import java.time.Instant;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.Map;

/**
 * Pure scoring rules (SRS FR-12, FR-13, BR-01..08, D-01).
 * <ul>
 *   <li>REVIEW score: without Community Ratings P = A; with n ratings P = 0.5·A + 0.5·C (C = mean rating).</li>
 *   <li>REVIEW weight: w = 1 + log2(1 + n), so w = 1 when n = 0.</li>
 *   <li>Place score: Σ(w·P) / Σw over each author's latest PUBLISHED REVIEW at the Place. A removed REVIEW is
 *       simply not PUBLISHED, so the author's previous valid REVIEW takes its place.</li>
 * </ul>
 * Everything is computed from source rows on read, which keeps retries and edits free of double counting.
 */
public final class ReviewScoring {
    private ReviewScoring() {}

    public record ReviewInput(String reviewId, String authorId, Instant publishedAt, String publishStatus,
                              int authorScore, int ratingCount, Double communityAverage) {}

    public record PlaceScore(Double rating, int reviewCount) {
        public static final PlaceScore NONE = new PlaceScore(null, 0);
    }

    public static double weight(int ratingCount) {
        if (ratingCount < 0) throw new IllegalArgumentException("ratingCount must not be negative");
        return 1 + Math.log1p(ratingCount) / Math.log(2);
    }

    public static double reviewScore(int authorScore, int ratingCount, Double communityAverage) {
        if (ratingCount < 0) throw new IllegalArgumentException("ratingCount must not be negative");
        if (ratingCount == 0 || communityAverage == null) return authorScore;
        return 0.5 * authorScore + 0.5 * communityAverage;
    }

    public static PlaceScore placeScore(Collection<ReviewInput> reviews) {
        Map<String, ReviewInput> latest = new HashMap<>();
        Comparator<ReviewInput> order = Comparator.comparing(ReviewInput::publishedAt).thenComparing(ReviewInput::reviewId);
        for (ReviewInput review : reviews) {
            if (!"PUBLISHED".equals(review.publishStatus()) || review.publishedAt() == null) continue;
            latest.merge(review.authorId(), review, (a, b) -> order.compare(a, b) >= 0 ? a : b);
        }
        if (latest.isEmpty()) return PlaceScore.NONE;
        double weighted = 0;
        double weights = 0;
        for (ReviewInput review : latest.values()) {
            double w = weight(review.ratingCount());
            weighted += w * reviewScore(review.authorScore(), review.ratingCount(), review.communityAverage());
            weights += w;
        }
        return new PlaceScore(round(weighted / weights), latest.size());
    }

    /** Four decimals, matching place_rating_summary.rating numeric(10,4). */
    public static double round(double value) {
        return Math.round(value * 10_000d) / 10_000d;
    }
}
