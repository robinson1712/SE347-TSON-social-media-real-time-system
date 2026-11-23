package com.socialapp.auth.reset;

import com.socialapp.common.exception.ApiException;
import org.springframework.http.HttpStatus;
import java.nio.charset.StandardCharsets;

/** One password policy for both OTP reset and in-session change. BCrypt ignores bytes after 72. */
final class NewPasswordRule {
    private NewPasswordRule() {}

    static void require(String newPassword) {
        if (newPassword == null || newPassword.isBlank() || newPassword.length() < 8
                || newPassword.getBytes(StandardCharsets.UTF_8).length > 72)
            throw new ApiException(HttpStatus.BAD_REQUEST, "Mật khẩu cần ít nhất 8 ký tự và tối đa 72 byte UTF-8");
    }

    static ApiException sameAsCurrent() {
        return new ApiException(HttpStatus.BAD_REQUEST, "Mật khẩu mới phải khác mật khẩu hiện tại");
    }
}
