package com.socialapp.fanpage.admin;

import com.socialapp.common.dto.ApiResponse;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

/** Page-scoped owner transfer; same rules and audit as {@code /api/admin/pages/{id}/owner-transfer}. */
@RestController
public class PageOwnerTransferController {
    private final FanpageAdminService admin;

    public PageOwnerTransferController(FanpageAdminService admin) {
        this.admin = admin;
    }

    @PostMapping("/api/pages/{pageId}/owner-transfer")
    public ApiResponse<Map<String, Object>> transfer(@PathVariable String pageId,
                                                     @RequestBody FanpageAdminService.OwnerTransferCommand command) {
        return ApiResponse.success(admin.transferOwner(pageId, command));
    }
}
