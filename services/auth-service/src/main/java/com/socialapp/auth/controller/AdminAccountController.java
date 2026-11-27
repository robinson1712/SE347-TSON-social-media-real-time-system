package com.socialapp.auth.controller;

import com.socialapp.auth.dto.AccountStatusChangeRequest;
import com.socialapp.auth.dto.AccountStatusResponse;
import com.socialapp.auth.service.AccountAdminService;
import com.socialapp.common.dto.ApiResponse;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Platform-admin account controls. Non-admins get 403 PERMISSION_DENIED and nothing changes. */
@RestController
@RequestMapping("/api/auth/admin/accounts")
@RequiredArgsConstructor
public class AdminAccountController {

    private final AccountAdminService accountAdminService;

    /** Bans the account: login/refresh stop working, refresh tokens are revoked, data is kept. */
    @PutMapping("/{accountId}/ban")
    public ResponseEntity<ApiResponse<AccountStatusResponse>> ban(
            @PathVariable String accountId, @Valid @RequestBody AccountStatusChangeRequest request) {
        return ResponseEntity.ok(ApiResponse.success("Account banned",
                accountAdminService.ban(accountId, request.reason())));
    }

    /** Lifts a ban; the user signs in again to get new tokens. */
    @PutMapping("/{accountId}/unban")
    public ResponseEntity<ApiResponse<AccountStatusResponse>> unban(
            @PathVariable String accountId, @Valid @RequestBody AccountStatusChangeRequest request) {
        return ResponseEntity.ok(ApiResponse.success("Account unbanned",
                accountAdminService.unban(accountId, request.reason())));
    }
}
