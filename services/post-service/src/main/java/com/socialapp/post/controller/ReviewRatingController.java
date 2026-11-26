package com.socialapp.post.controller;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.post.dto.ReviewRatingResponse;
import com.socialapp.post.service.PostPayloadFailure;
import com.socialapp.post.service.ReviewRatingService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/reviews")
@RequiredArgsConstructor
public class ReviewRatingController {
    private final ReviewRatingService ratings;
    private final ObjectMapper mapper;

    @PutMapping("/{id}/community-rating")
    public ResponseEntity<ApiResponse<ReviewRatingResponse>> rate(@PathVariable String id,
            @RequestHeader(name = "Idempotency-Key", required = false) String key,
            @RequestHeader(name = "X-Fanpage-Id", required = false) String fanpageHeader,
            @RequestParam(required = false) String actingFanpageId,
            @RequestBody(required = false) String rawBody) {
        String fanpage = fanpageHeader != null && !fanpageHeader.isBlank() ? fanpageHeader : actingFanpageId;
        return ResponseEntity.ok().cacheControl(CacheControl.noStore().cachePrivate())
                .body(ApiResponse.success(ratings.rate(id, CurrentUserContext.getUserId(), parse(rawBody), key, fanpage)));
    }

    @GetMapping("/{id}/rating-summary")
    public ResponseEntity<ApiResponse<ReviewRatingResponse>> summary(@PathVariable String id,
            @RequestParam(required = false) String actingFanpageId,
            @RequestHeader(name = "X-Fanpage-Id", required = false) String fanpageHeader) {
        String fanpage = fanpageHeader != null && !fanpageHeader.isBlank() ? fanpageHeader : actingFanpageId;
        // The answer depends on the viewer (myScore, Block), so no shared cache may keep it.
        return ResponseEntity.ok().cacheControl(CacheControl.noStore().cachePrivate())
                .header("Vary", "Authorization")
                .body(ApiResponse.success(ratings.summary(id, CurrentUserContext.getUserId(), fanpage)));
    }

    private JsonNode parse(String rawBody) {
        if (rawBody == null || rawBody.isBlank()) return null;
        try {
            return mapper.readTree(rawBody);
        } catch (JsonProcessingException ex) {
            throw new PostPayloadFailure(400, "BAD_REQUEST", "Invalid JSON");
        }
    }
}
