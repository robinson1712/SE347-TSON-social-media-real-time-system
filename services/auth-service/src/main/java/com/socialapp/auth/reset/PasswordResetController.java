package com.socialapp.auth.reset;
import com.socialapp.common.dto.ApiResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
@RestController
@RequestMapping("/api/auth/password-reset")
@RequiredArgsConstructor
public class PasswordResetController {
    private final PasswordResetService service;
    public record EmailRequest(@NotBlank @Email @Size(max=254) String email) {
        @Override public String toString() { return "EmailRequest[REDACTED]"; }
    }
    public record ResetRequest(@NotBlank @Email @Size(max=254) String email,
            @NotBlank @Pattern(regexp="[0-9]{6}") String otp,
            @NotBlank @Size(min=8,max=72) String newPassword) {
        @Override public String toString() { return "ResetRequest[REDACTED]"; }
    }
    @PostMapping("/request") public ResponseEntity<ApiResponse<Void>> request(@Valid @RequestBody EmailRequest request) {
        service.request(request.email());
        return ResponseEntity.accepted().body(ApiResponse.success("Nếu tài khoản hợp lệ, email hướng dẫn đặt lại mật khẩu sẽ được gửi",null));
    }
    @PostMapping("/confirm") public ApiResponse<Void> confirm(@Valid @RequestBody ResetRequest request) {
        service.reset(request.email(),request.otp(),request.newPassword());
        return ApiResponse.success("Mật khẩu đã được cập nhật",null);
    }
}
