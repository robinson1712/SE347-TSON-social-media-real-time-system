package com.socialapp.post.dto;

import com.fasterxml.jackson.annotation.JsonInclude;

import java.util.List;

public record PlaceResponse(String id, String name, String primaryCategoryId,
                            List<String> secondaryCategoryIds, String businessStatus,
                            String recordStatus, Location location, Integer priceLevel, String areaId,
                            @JsonInclude(JsonInclude.Include.NON_NULL) String coverImageUrl) {
    /** Pre-PB-67 shape: the price level and area are not declared. */
    public PlaceResponse(String id, String name, String primaryCategoryId, List<String> secondaryCategoryIds,
                         String businessStatus, String recordStatus, Location location) {
        this(id, name, primaryCategoryId, secondaryCategoryIds, businessStatus, recordStatus, location, null, null, null);
    }

    /** Pre-cover-image shape: price level and area declared, coverImageUrl absent. */
    public PlaceResponse(String id, String name, String primaryCategoryId, List<String> secondaryCategoryIds,
                         String businessStatus, String recordStatus, Location location,
                         Integer priceLevel, String areaId) {
        this(id, name, primaryCategoryId, secondaryCategoryIds, businessStatus, recordStatus, location, priceLevel, areaId, null);
    }

    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record Location(String address, Double latitude, Double longitude) {}
}
