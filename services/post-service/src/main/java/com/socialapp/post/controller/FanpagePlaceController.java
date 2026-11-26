package com.socialapp.post.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.exception.BadRequestException;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.post.service.FanpagePlaceService;
import com.socialapp.post.service.PlaceQueryService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.Map;

/**
 * PB-32: actions of the Official Fanpage of a Place. Writes act as the Fanpage, chosen with
 * the X-Fanpage-Id header (or actingFanpageId); the caller must manage that Fanpage and it
 * must be the Official Fanpage of the Place.
 */
@RestController
@RequiredArgsConstructor
public class FanpagePlaceController {
    private final FanpagePlaceService fanpagePlaces;
    private final PlaceQueryService places;

    /** AC4: create or replace the Official Fanpage reply to a REVIEW. Body {@code {"content": "..."}}. */
    @PutMapping("/api/reviews/{id}/fanpage-reply")
    public ResponseEntity<ApiResponse<Map<String, Object>>> reply(@PathVariable String id, @RequestBody(required = false) JsonNode body,
            @RequestHeader(name = "X-Fanpage-Id", required = false) String fanpageHeader,
            @RequestParam(required = false) String actingFanpageId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(ApiResponse.success("Reply saved",
                fanpagePlaces.reply(id, CurrentUserContext.getUserId(), actingFanpage(actingFanpageId, fanpageHeader), body)));
    }

    @DeleteMapping("/api/reviews/{id}/fanpage-reply")
    public ApiResponse<Void> deleteReply(@PathVariable String id,
            @RequestHeader(name = "X-Fanpage-Id", required = false) String fanpageHeader,
            @RequestParam(required = false) String actingFanpageId) {
        fanpagePlaces.deleteReply(id, CurrentUserContext.getUserId(), actingFanpage(actingFanpageId, fanpageHeader));
        return ApiResponse.success("Reply deleted", null);
    }

    /** AC6: public read of what the Official Fanpage declares about the Place. */
    @GetMapping("/api/places/{id}/self-declared")
    public ApiResponse<Map<String, Object>> selfDeclared(@PathVariable String id) {
        places.getPlace(id); // 404 for a Place that is not visible
        return ApiResponse.success(fanpagePlaces.selfDeclaredView(id));
    }

    /**
     * AC6: replace the self-declared information (openingHours, menuMediaIds, photoMediaIds,
     * amenityIds). Canonical fields such as name, address or coordinates are refused with 403.
     */
    @PutMapping("/api/places/{id}/self-declared")
    public ResponseEntity<ApiResponse<Map<String, Object>>> updateSelfDeclared(@PathVariable String id,
            @RequestBody(required = false) JsonNode body,
            @RequestHeader(name = "X-Fanpage-Id", required = false) String fanpageHeader,
            @RequestParam(required = false) String actingFanpageId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(ApiResponse.success("Information saved",
                fanpagePlaces.updateSelfDeclared(id, CurrentUserContext.getUserId(),
                        actingFanpage(actingFanpageId, fanpageHeader), body)));
    }

    /** Amenities a Fanpage can declare; PB-26 filters Places by these ids. */
    @GetMapping("/api/places/amenities")
    public ApiResponse<List<Map<String, Object>>> amenities() {
        return ApiResponse.success(fanpagePlaces.amenityDefinitions());
    }

    private static String actingFanpage(String query, String header) {
        String fromQuery = query == null || query.isBlank() ? null : query.trim();
        String fromHeader = header == null || header.isBlank() ? null : header.trim();
        if (fromQuery != null && fromHeader != null && !fromQuery.equals(fromHeader)) {
            throw new BadRequestException("Conflicting actingFanpageId and X-Fanpage-Id");
        }
        return fromQuery != null ? fromQuery : fromHeader;
    }
}
