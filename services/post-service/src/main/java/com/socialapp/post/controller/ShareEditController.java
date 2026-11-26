package com.socialapp.post.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.exception.UnauthorizedException;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.post.service.ShareEditService;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** PB-53: edit a published SHARE (content and/or media), at most two saves. */
@RestController
@RequestMapping("/api/shares")
public class ShareEditController {
    private final ShareEditService shares;

    public ShareEditController(ShareEditService shares) {
        this.shares = shares;
    }

    @PatchMapping("/{id}")
    public ResponseEntity<ApiResponse<JsonNode>> patch(@PathVariable String id, @RequestBody JsonNode body,
                                                       @RequestHeader(name = "Idempotency-Key", required = false) String key) {
        if (!CurrentUserContext.isAuthenticated()) throw new UnauthorizedException("Authentication required");
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(ApiResponse.success(shares.patch(id, body, key)));
    }
}
