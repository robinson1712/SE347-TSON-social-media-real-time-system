package com.socialapp.post.dto;

import com.fasterxml.jackson.annotation.JsonInclude;

import java.util.List;

public record PlaceResponse(String id, String name, String primaryCategoryId,
                            List<String> secondaryCategoryIds, String businessStatus,
                            String recordStatus, Location location) {
    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record Location(String address, Double latitude, Double longitude) {}
}
