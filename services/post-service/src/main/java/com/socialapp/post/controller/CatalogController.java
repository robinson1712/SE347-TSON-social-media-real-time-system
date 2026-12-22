package com.socialapp.post.controller;

import com.socialapp.common.dto.ApiResponse;
import com.socialapp.post.dto.AreaResponse;
import com.socialapp.post.service.FanpagePlaceService;
import com.socialapp.post.service.PlaceQueryService;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.Map;

/** Top-level catalog reads: the same data as {@code /api/places/areas} and {@code /api/places/amenities}. */
@RestController
public class CatalogController {
    private final PlaceQueryService places;
    private final FanpagePlaceService fanpagePlaces;

    public CatalogController(PlaceQueryService places, FanpagePlaceService fanpagePlaces) {
        this.places = places;
        this.fanpagePlaces = fanpagePlaces;
    }

    @GetMapping("/api/areas")
    public ApiResponse<List<AreaResponse>> areas() {
        return ApiResponse.success(places.areas());
    }

    @GetMapping("/api/amenities")
    public ApiResponse<List<Map<String, Object>>> amenities() {
        return ApiResponse.success(fanpagePlaces.amenityDefinitions());
    }
}
