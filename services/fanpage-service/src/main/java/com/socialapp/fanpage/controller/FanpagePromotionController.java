package com.socialapp.fanpage.controller;

import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.dto.PageResponse;
import com.socialapp.fanpage.dto.FanpagePromotionResponse;
import com.socialapp.fanpage.dto.PromotionStatusActionRequest;
import com.socialapp.fanpage.entity.PromotionStatus;
import com.socialapp.fanpage.entity.PromotionType;
import com.socialapp.fanpage.service.FanpagePromotionService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * REST endpoints for Official Fanpage promotions, offers, and events (BR-13).
 */
@RestController
@RequiredArgsConstructor
public class FanpagePromotionController {

    private final FanpagePromotionService promotionService;

    @PostMapping("/api/pages/{pageId}/promotions")
    public ResponseEntity<ApiResponse<FanpagePromotionResponse>> createPromotion(
            @PathVariable String pageId,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestBody(required = false) String rawBody) {
        FanpagePromotionService.CreateResult result =
                promotionService.createPromotionWithStatus(pageId, rawBody, idempotencyKey);
        HttpStatus status = result.replayed() ? HttpStatus.OK : HttpStatus.CREATED;
        String message = result.replayed() ? "Promotion replayed" : "Promotion created";
        return ResponseEntity.status(status).body(ApiResponse.success(message, result.response()));
    }

    @GetMapping("/api/pages/{pageId}/promotions")
    public ResponseEntity<ApiResponse<PageResponse<FanpagePromotionResponse>>> listByFanpage(
            @PathVariable String pageId,
            @RequestParam(required = false) PromotionType type,
            @RequestParam(required = false) PromotionStatus status,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size) {
        int safePage = Math.max(0, page);
        int safeSize = Math.min(100, Math.max(1, size));
        return ResponseEntity.ok(ApiResponse.success(
                promotionService.listByFanpage(pageId, type, status, PageRequest.of(safePage, safeSize))));
    }

    @GetMapping("/api/places/{placeId}/promotions")
    public ResponseEntity<ApiResponse<PageResponse<FanpagePromotionResponse>>> listByPlace(
            @PathVariable String placeId,
            @RequestParam(required = false) PromotionType type,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size) {
        int safePage = Math.max(0, page);
        int safeSize = Math.min(100, Math.max(1, size));
        return ResponseEntity.ok(ApiResponse.success(
                promotionService.listByPlace(placeId, type, PageRequest.of(safePage, safeSize))));
    }

    @GetMapping("/api/promotions/{promotionId}")
    public ResponseEntity<ApiResponse<FanpagePromotionResponse>> getPromotion(@PathVariable String promotionId) {
        return ResponseEntity.ok(ApiResponse.success(promotionService.getPromotion(promotionId)));
    }

    @PatchMapping("/api/pages/{pageId}/promotions/{promotionId}")
    public ResponseEntity<ApiResponse<FanpagePromotionResponse>> updatePromotion(
            @PathVariable String pageId,
            @PathVariable String promotionId,
            @RequestBody(required = false) String rawBody) {
        return ResponseEntity.ok(ApiResponse.success(
                "Promotion updated",
                promotionService.updatePromotion(pageId, promotionId, rawBody)));
    }

    @PostMapping("/api/pages/{pageId}/promotions/{promotionId}/status")
    public ResponseEntity<ApiResponse<FanpagePromotionResponse>> transitionStatus(
            @PathVariable String pageId,
            @PathVariable String promotionId,
            @Valid @RequestBody PromotionStatusActionRequest request) {
        return ResponseEntity.ok(ApiResponse.success(
                "Promotion status updated",
                promotionService.transitionStatus(pageId, promotionId, request)));
    }

    @DeleteMapping("/api/pages/{pageId}/promotions/{promotionId}")
    public ResponseEntity<ApiResponse<Void>> deleteDraft(
            @PathVariable String pageId,
            @PathVariable String promotionId) {
        promotionService.deleteDraft(pageId, promotionId);
        return ResponseEntity.ok(ApiResponse.success("Draft promotion deleted", null));
    }
}
