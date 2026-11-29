package com.socialapp.post.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.socialapp.common.dto.ApiResponse;
import com.socialapp.post.service.FanpagePromotionService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** PB-48: Fanpage promotions, offers and events. Reviews and shares keep using {@link PostController}. */
@RestController
@RequestMapping("/api/posts/promotions")
@RequiredArgsConstructor
public class FanpagePromotionController {
    private final FanpagePromotionService promotions;

    @PostMapping
    public ResponseEntity<ApiResponse<JsonNode>> create(@RequestBody JsonNode body,
                                                        @RequestHeader(name = "Idempotency-Key", required = false) String key,
                                                        @RequestHeader(name = "X-Fanpage-Id", required = false) String fanpageId) {
        return ResponseEntity.status(HttpStatus.CREATED).body(ApiResponse.success(promotions.create(body, key, fanpageId)));
    }

    @PutMapping("/{id}")
    public ResponseEntity<ApiResponse<JsonNode>> update(@PathVariable String id, @RequestBody JsonNode body,
                                                        @RequestHeader(name = "Idempotency-Key", required = false) String key,
                                                        @RequestHeader(name = "X-Fanpage-Id", required = false) String fanpageId) {
        return ResponseEntity.ok(ApiResponse.success(promotions.update(id, body, key, fanpageId)));
    }

    @GetMapping("/{id}")
    public ResponseEntity<ApiResponse<JsonNode>> read(@PathVariable String id) {
        return ResponseEntity.ok(ApiResponse.success(promotions.read(id)));
    }
}
