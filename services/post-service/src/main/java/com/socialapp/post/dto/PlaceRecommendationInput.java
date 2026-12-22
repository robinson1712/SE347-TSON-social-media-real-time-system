package com.socialapp.post.dto;

import java.time.Instant;
import java.util.List;

public record PlaceRecommendationInput(List<Place> places, String nextCursor) {
    public record Place(String placeId, String name, String categoryId, String categoryName,
                        String recordStatus, String businessStatus, String mergedIntoPlaceId,
                        Double rating, int reviewCount, Double latitude, Double longitude, List<Review> reviews) {}

    public record Review(String reviewId, String visibility, String authorId, int authorScore, String content,
                         Instant publishedAt, long contentVersion, List<ReviewTasteInputResponse.AttributeAnswer> attributeAnswers) {}
}
