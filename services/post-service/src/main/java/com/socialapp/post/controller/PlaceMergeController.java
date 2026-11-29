package com.socialapp.post.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.socialapp.common.dto.ApiResponse;
import com.socialapp.post.service.PlaceMergeService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** PB-46: admin merge and relocation of Places, and the public redirect that keeps old IDs resolvable. */
@RestController
@RequestMapping("/api/places")
@RequiredArgsConstructor
public class PlaceMergeController {
    private final PlaceMergeService merges;

    @PostMapping("/{sourceId}/merge")
    public ResponseEntity<ApiResponse<JsonNode>> merge(@PathVariable String sourceId, @RequestBody JsonNode body,
                                                       @RequestHeader(name = "Idempotency-Key", required = false) String key) {
        return ResponseEntity.ok(ApiResponse.success(merges.merge(sourceId, body, key)));
    }

    @PostMapping("/{placeId}/relocate")
    public ResponseEntity<ApiResponse<JsonNode>> relocate(@PathVariable String placeId, @RequestBody JsonNode body,
                                                          @RequestHeader(name = "Idempotency-Key", required = false) String key) {
        return ResponseEntity.ok(ApiResponse.success(merges.relocate(placeId, body, key)));
    }

    @GetMapping("/{placeId}/redirect")
    public ResponseEntity<ApiResponse<JsonNode>> redirect(@PathVariable String placeId) {
        return ResponseEntity.ok(ApiResponse.success(merges.redirect(placeId)));
    }
}
