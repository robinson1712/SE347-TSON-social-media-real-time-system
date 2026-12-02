package com.socialapp.post.dto;

import java.util.List;

public record PlacePatchRequest(String name, String primaryCategoryId, List<String> secondaryCategoryIds,
                                String businessStatus, LocationPatch location, Integer priceLevel, String areaId) {
    public record LocationPatch(String address, Double latitude, Double longitude) {}
}
