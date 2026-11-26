package com.socialapp.post.dto;

import com.fasterxml.jackson.annotation.JsonInclude;

/**
 * Score of one REVIEW (SRS §8.4): with n = 0 the community average C is null, P = A and w = 1;
 * otherwise P = (A + C) / 2 and w = 1 + log2(1 + n). Values are not rounded. The author is never
 * part of this response, so rating a FRIENDS REVIEW read anonymously reveals no identity.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record ReviewRatingResponse(String reviewId, int authorScore, int communityCount,
                                   @JsonInclude(JsonInclude.Include.ALWAYS) Double communityAverage,
                                   double reviewScore, double weight, Integer myScore, long summaryVersion) {

    public static ReviewRatingResponse of(String reviewId, int authorScore, int count, Double average,
                                          Integer myScore, long summaryVersion) {
        if (count == 0) {
            return new ReviewRatingResponse(reviewId, authorScore, 0, null, authorScore, 1.0, myScore, summaryVersion);
        }
        double score = (authorScore + average) / 2.0;
        double weight = 1.0 + Math.log(1.0 + count) / Math.log(2.0);
        return new ReviewRatingResponse(reviewId, authorScore, count, average, score, weight, myScore, summaryVersion);
    }
}
