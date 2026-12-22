package com.socialapp.fanpage.verification;

import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.dto.PageResponse;
import com.socialapp.fanpage.verification.VerificationModel.VerificationStatus;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.time.Instant;

/** PB-31: Fanpage verification by branch. Admin routes require the ADMIN role. */
@RestController
public class FanpageVerificationController {
    private final FanpageVerificationService verifications;

    public FanpageVerificationController(FanpageVerificationService verifications) {
        this.verifications = verifications;
    }

    public record RejectRequest(String reason) {}

    @PostMapping("/api/pages/{pageId}/verifications")
    public ResponseEntity<ApiResponse<FanpageVerificationService.View>> submit(
            @PathVariable String pageId, @RequestBody FanpageVerificationService.SubmitRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(ApiResponse.success("Verification submitted", verifications.submit(pageId, request)));
    }

    @GetMapping("/api/pages/{pageId}/verifications")
    public ApiResponse<PageResponse<FanpageVerificationService.View>> forFanpage(
            @PathVariable String pageId, @RequestParam(defaultValue = "0") int page, @RequestParam(defaultValue = "20") int size) {
        return ApiResponse.success(PageResponse.from(verifications.listForFanpage(pageId, paging(page, size))));
    }

    @GetMapping("/api/pages/verifications")
    public ApiResponse<PageResponse<FanpageVerificationService.View>> queue(
            @RequestParam(required = false) VerificationStatus status,
            @RequestParam(defaultValue = "0") int page, @RequestParam(defaultValue = "20") int size) {
        return ApiResponse.success(PageResponse.from(verifications.listByStatus(status, paging(page, size))));
    }

    /** 200 when approved; 409 with the stored request when it was marked CONFLICT (AC4). */
    @PostMapping("/api/pages/verifications/{id}/approve")
    public ResponseEntity<ApiResponse<FanpageVerificationService.View>> approve(@PathVariable String id) {
        var view = verifications.approve(id);
        if (view.status() == VerificationStatus.CONFLICT) {
            return ResponseEntity.status(HttpStatus.CONFLICT)
                    .body(new ApiResponse<>(false, "Place already has an Official Fanpage", view, Instant.now()));
        }
        return ResponseEntity.ok(ApiResponse.success("Verification approved", view));
    }

    @PostMapping("/api/pages/verifications/{id}/reject")
    public ApiResponse<FanpageVerificationService.View> reject(@PathVariable String id, @RequestBody RejectRequest request) {
        return ApiResponse.success("Verification rejected", verifications.reject(id, request == null ? null : request.reason()));
    }

    /** Private network only (no /internal route at the gateway); used by PB-27 AC3 and PB-21 AC6. */
    @GetMapping("/internal/fanpages/{fanpageId}/official-places")
    public java.util.List<String> officialPlaces(@PathVariable String fanpageId) {
        return verifications.officialPlaces(fanpageId);
    }

    @GetMapping("/internal/fanpages/{fanpageId}/place-access")
    public FanpageVerificationService.PlaceAccess placeAccess(@PathVariable String fanpageId,
                                                             @RequestParam String placeId, @RequestParam String userId) {
        return verifications.placeAccess(fanpageId, placeId, userId);
    }

    /** Private network only; chat-service checks it before a Fanpage chat request is created or accepted (PB-34). */
    @GetMapping("/internal/fanpages/{fanpageId}/chat-access")
    public FanpageVerificationService.ChatAccess chatAccess(@PathVariable String fanpageId, @RequestParam String userId) {
        return verifications.chatAccess(fanpageId, userId);
    }

    /** Private network only; chat-service delivers new Fanpage messages to these users (PB-34). */
    @GetMapping("/internal/fanpages/{fanpageId}/chat-managers")
    public java.util.List<String> chatManagers(@PathVariable String fanpageId) {
        return verifications.chatManagers(fanpageId);
    }

    private static PageRequest paging(int page, int size) {
        if (page < 0 || size < 1 || size > 100) throw new com.socialapp.common.exception.BadRequestException("Invalid pagination");
        return PageRequest.of(page, size);
    }
}
