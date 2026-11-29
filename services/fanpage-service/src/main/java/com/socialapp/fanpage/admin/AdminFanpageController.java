package com.socialapp.fanpage.admin;

import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.dto.PageResponse;
import com.socialapp.fanpage.admin.FanpageAdminService.DisputeView;
import com.socialapp.fanpage.admin.FanpageAdminService.OpenDisputeRequest;
import com.socialapp.fanpage.admin.FanpageAdminService.OwnerTransferRequest;
import com.socialapp.fanpage.admin.FanpageAdminService.ResolveDisputeRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

/** PB-47: platform-admin routes for Fanpage ownership transfer and Official-Place disputes. ADMIN role required. */
@RestController
@RequestMapping("/api/admin")
@RequiredArgsConstructor
public class AdminFanpageController {
    private final FanpageAdminService admin;

    @PostMapping("/pages/{pageId}/owner-transfer")
    public ApiResponse<Map<String, Object>> transferOwner(@PathVariable String pageId, @RequestBody OwnerTransferRequest request) {
        return ApiResponse.success(admin.transferOwner(pageId, request));
    }

    @PostMapping("/fanpage-disputes")
    public ApiResponse<DisputeView> openDispute(@RequestBody OpenDisputeRequest request) {
        return ApiResponse.success(admin.openDispute(request));
    }

    @GetMapping("/fanpage-disputes")
    public ApiResponse<PageResponse<DisputeView>> openDisputes(@RequestParam(defaultValue = "0") int page,
                                                               @RequestParam(defaultValue = "20") int size) {
        int bounded = Math.min(Math.max(size, 1), 100);
        return ApiResponse.success(PageResponse.from(admin.listOpenDisputes(
                PageRequest.of(Math.max(page, 0), bounded, Sort.by("openedAt")))));
    }

    @PostMapping("/fanpage-disputes/{disputeId}/resolve")
    public ApiResponse<DisputeView> resolve(@PathVariable String disputeId, @RequestBody ResolveDisputeRequest request) {
        return ApiResponse.success(admin.resolveDispute(disputeId, request));
    }
}
