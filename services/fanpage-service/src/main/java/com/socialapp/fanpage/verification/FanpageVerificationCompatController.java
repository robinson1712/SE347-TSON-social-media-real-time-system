package com.socialapp.fanpage.verification;

import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.dto.PageResponse;
import com.socialapp.common.exception.BadRequestException;
import com.socialapp.fanpage.verification.VerificationModel.EvidenceKind;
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
import java.util.ArrayList;
import java.util.List;

/**
 * Resource-style verification API used by the web app. Every rule stays in
 * {@link FanpageVerificationService}; this class only maps request shapes.
 * Evidence types the sector rules do not use (licence, lease, other) are not stored.
 */
@RestController
public class FanpageVerificationCompatController {
    private final FanpageVerificationService verifications;

    public FanpageVerificationCompatController(FanpageVerificationService verifications) {
        this.verifications = verifications;
    }

    public record EvidenceItem(String mediaId, String type) {}

    public record SubmitBody(String fanpageId, String placeId, List<EvidenceItem> evidence) {}

    public record DecisionBody(String action, String rejectionReason) {}

    @PostMapping("/api/fanpage-verifications")
    public ResponseEntity<ApiResponse<FanpageVerificationService.View>> submit(@RequestBody SubmitBody body) {
        if (body == null || body.fanpageId() == null || body.fanpageId().isBlank()) {
            throw new BadRequestException("fanpageId is required");
        }
        List<FanpageVerificationService.EvidenceInput> evidence = new ArrayList<>();
        if (body.evidence() != null) {
            for (EvidenceItem item : body.evidence()) {
                EvidenceKind kind = item == null ? null : kindOf(item.type());
                if (kind != null) evidence.add(new FanpageVerificationService.EvidenceInput(kind, item.mediaId()));
            }
        }
        var view = verifications.submit(body.fanpageId().trim(),
                new FanpageVerificationService.SubmitRequest(body.placeId(), evidence));
        return ResponseEntity.status(HttpStatus.CREATED).body(ApiResponse.success("Verification submitted", view));
    }

    @GetMapping("/api/fanpage-verifications/me")
    public ApiResponse<PageResponse<FanpageVerificationService.View>> mine(
            @RequestParam(defaultValue = "0") int page, @RequestParam(defaultValue = "20") int size) {
        return ApiResponse.success(PageResponse.from(verifications.listMine(paging(page, size))));
    }

    @GetMapping("/api/fanpage-verifications/{id}")
    public ApiResponse<FanpageVerificationService.View> get(@PathVariable String id) {
        return ApiResponse.success(verifications.get(id));
    }

    @GetMapping("/api/fanpage-verifications")
    public ApiResponse<PageResponse<FanpageVerificationService.View>> queue(
            @RequestParam(required = false) VerificationStatus status,
            @RequestParam(defaultValue = "0") int page, @RequestParam(defaultValue = "20") int size) {
        return ApiResponse.success(PageResponse.from(verifications.listByStatus(status, paging(page, size))));
    }

    /** Same outcomes as approve/reject: 409 with the stored request when the Place already has an Official Fanpage. */
    @PostMapping("/api/fanpage-verifications/{id}/decision")
    public ResponseEntity<ApiResponse<FanpageVerificationService.View>> decide(
            @PathVariable String id, @RequestBody DecisionBody body) {
        String action = body == null || body.action() == null ? "" : body.action().trim().toUpperCase();
        return switch (action) {
            case "APPROVE" -> {
                var view = verifications.approve(id);
                if (view.status() == VerificationStatus.CONFLICT) {
                    yield ResponseEntity.status(HttpStatus.CONFLICT)
                            .body(new ApiResponse<>(false, "Place already has an Official Fanpage", view, Instant.now()));
                }
                yield ResponseEntity.ok(ApiResponse.success("Verification approved", view));
            }
            case "REJECT" -> ResponseEntity.ok(ApiResponse.success("Verification rejected",
                    verifications.reject(id, body.rejectionReason())));
            default -> throw new BadRequestException("action must be APPROVE or REJECT");
        };
    }

    private static EvidenceKind kindOf(String type) {
        if (type == null) return null;
        try {
            return EvidenceKind.valueOf(type.trim().toUpperCase());
        } catch (IllegalArgumentException unsupported) {
            return null;
        }
    }

    private static PageRequest paging(int page, int size) {
        if (page < 0 || size < 1 || size > 100) throw new BadRequestException("Invalid pagination");
        return PageRequest.of(page, size);
    }
}
