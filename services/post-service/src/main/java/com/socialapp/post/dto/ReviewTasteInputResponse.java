package com.socialapp.post.dto;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;

/**
 * Read-only input for recommendation-service's taste profile.
 * Only the caller-supplied author's own PUBLISHED reviews are returned; nothing here is written back (D-06).
 */
public record ReviewTasteInputResponse(List<Review> reviews, List<SelectionRate> selectionRates) {

    /** One PUBLISHED REVIEW; {@code contentVersion} changes whenever the author edits it. */
    public record Review(
            String reviewId,
            String placeId,
            String primaryCategoryId,
            String primaryCategoryName,
            String content,
            Instant publishedAt,
            long contentVersion,
            List<AttributeAnswer> attributeAnswers
    ) {}

    /** The author's score for an official attribute, next to the place's current average (null if none yet). */
    public record AttributeAnswer(String attributeId, String attributeName, int score, BigDecimal placeAverageScore) {}

    /** Platform-wide: of {@code totalReviews} PUBLISHED reviews in the category, {@code answeredReviews} rated the attribute. */
    public record SelectionRate(String attributeId, String attributeName, String categoryId, long answeredReviews, long totalReviews) {}
}
