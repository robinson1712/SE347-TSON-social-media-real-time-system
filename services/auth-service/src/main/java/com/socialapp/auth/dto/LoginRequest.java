package com.socialapp.auth.dto;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;

public record LoginRequest(
        @NotBlank @Email String email,
        @NotBlank String password
) {
    /** Email có khoảng trắng đầu/cuối vẫn đăng nhập được; mật khẩu giữ nguyên từng ký tự. */
    public LoginRequest {
        email = email == null ? null : email.strip();
    }
}
