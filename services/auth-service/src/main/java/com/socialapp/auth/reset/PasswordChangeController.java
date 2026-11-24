package com.socialapp.auth.reset;

import com.socialapp.auth.dto.AuthResponse;
import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.security.CurrentUserContext;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

/** Requires an access token: the gateway forwards the caller as X-User-Id. */
@RestController
@RequestMapping("/api/auth/password")
@RequiredArgsConstructor
public class PasswordChangeController {
    private final PasswordChangeService service;

    public record ChangeRequest(@NotBlank @Size(max=72) String currentPassword,
            @NotBlank @Size(min=8,max=72) String newPassword) {
        @Override public String toString() { return "ChangeRequest[REDACTED]"; }
    }

    @PostMapping("/change")
    public ApiResponse<AuthResponse> change(@Valid @RequestBody ChangeRequest request) {
        var session = service.change(CurrentUserContext.getUserId(), request.currentPassword(), request.newPassword());
        return ApiResponse.success("Mật khẩu đã được cập nhật", session);
    }
}
