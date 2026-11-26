package com.socialapp.post.dto;

import com.fasterxml.jackson.annotation.JsonInclude;

import java.util.List;

/**
 * PB-23 / PB-24: Aggregated Place advantages and disadvantages (OpenAPI PlaceAttributes).
 * Each AttributeResult carries exclusively positiveRatio (in advantages) or negativeRatio
 * (in disadvantages), matching the OpenAPI oneOf constraint.
 */
public record PlaceAttributesResponse(
        String placeId,
        List<AttributeResult> advantages,
        List<AttributeResult> disadvantages,
        boolean hasMore
) {
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record AttributeResult(
            String attributeId,
            String name,
            double averageScore,
            int respondents,
            Double positiveRatio,
            Double negativeRatio
    ) {
        public static AttributeResult advantage(String attributeId, String name,
                                                double averageScore, int respondents, double positiveRatio) {
            return new AttributeResult(attributeId, name, averageScore, respondents, positiveRatio, null);
        }

        public static AttributeResult disadvantage(String attributeId, String name,
                                                   double averageScore, int respondents, double negativeRatio) {
            return new AttributeResult(attributeId, name, averageScore, respondents, null, negativeRatio);
        }
    }
}
