package com.socialapp.auth.error;

import com.fasterxml.jackson.annotation.JsonInclude;

import java.time.Instant;
import java.util.Map;

/**
 * Envelope lỗi của API auth: giữ {@code success}/{@code message} như ApiResponse và thêm {@code code}.
 * {@code errors} chỉ chứa tên trường và lý do, không lặp lại giá trị người dùng gửi lên.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record AuthErrorResponse(boolean success, String code, String message, Map<String, String> errors,
                                Instant timestamp) {
    public static AuthErrorResponse of(String code, String message) {
        return new AuthErrorResponse(false, code, message, null, Instant.now());
    }

    public static AuthErrorResponse of(String code, String message, Map<String, String> errors) {
        return new AuthErrorResponse(false, code, message, errors, Instant.now());
    }
}
