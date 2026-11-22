package com.socialapp.post.dto;

import com.fasterxml.jackson.annotation.JsonInclude;

public record PlaceRatingResponse(String placeId, @JsonInclude(JsonInclude.Include.ALWAYS) Double rating,
                                  int nReview, long summaryVersion) {}
