package com.socialapp.post.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.exception.ResourceNotFoundException;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.post.service.FanpagePlaceService;
import com.socialapp.post.service.PlaceQueryService;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

/**
 * Web-app routes for what the Official Fanpage declares about its Place. The page id in the path is
 * the acting Fanpage; every rule is in {@link FanpagePlaceService}.
 */
@RestController
public class FanpageProfileWebController {
    private final FanpagePlaceService fanpagePlaces;
    private final PlaceQueryService places;

    public FanpageProfileWebController(FanpagePlaceService fanpagePlaces, PlaceQueryService places) {
        this.fanpagePlaces = fanpagePlaces;
        this.places = places;
    }

    /** Public read for a Place page; 404 when its Official Fanpage declared nothing. */
    @GetMapping("/api/places/{placeId}/fanpage-profile")
    public ApiResponse<Map<String, Object>> forPlace(@PathVariable String placeId) {
        places.getPlace(placeId); // 404 for a Place that is not visible
        Map<String, Object> view = fanpagePlaces.webProfileView(placeId, false, null);
        if (view == null) throw new ResourceNotFoundException("The Official Fanpage has not declared information for this Place");
        return ApiResponse.success(view);
    }

    @GetMapping("/api/pages/{pageId}/place-profile")
    public ApiResponse<Map<String, Object>> forPage(@PathVariable String pageId, @RequestParam(required = false) String placeId) {
        String place = fanpagePlaces.officialPlaceOf(pageId, placeId);
        places.getPlace(place);
        fanpagePlaces.requireOfficialManager(pageId, place, CurrentUserContext.getUserId());
        return ApiResponse.success(fanpagePlaces.webProfileView(place, true, pageId));
    }

    @PutMapping("/api/pages/{pageId}/place-profile")
    public ResponseEntity<ApiResponse<Map<String, Object>>> update(@PathVariable String pageId,
            @RequestParam(required = false) String placeId, @RequestBody(required = false) JsonNode body) {
        String place = fanpagePlaces.officialPlaceOf(pageId, placeId);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(ApiResponse.success("Information saved",
                fanpagePlaces.updateWebProfile(place, CurrentUserContext.getUserId(), pageId, body)));
    }
}
