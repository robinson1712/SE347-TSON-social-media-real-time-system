package com.socialapp.auth.dto;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Past;
import jakarta.validation.constraints.Pattern;

import java.time.LocalDate;
import java.util.Locale;

public record RegisterRequest(
        @NotBlank @Email String email,
        @NotBlank String password,
        @NotBlank String fullName,
        /** Required; digits with optional leading '+', spaces, dots or dashes (8-15 digits once normalized). */
        @NotBlank @Pattern(regexp = "^\\+?[0-9 .-]{8,20}$", message = "must be a valid phone number") String phone,
        /** "MALE" / "FEMALE" / "OTHER", optional — forwarded to user-service as-is. */
        String gender,
        @Past LocalDate dob
) {
    /** Bỏ khoảng trắng đầu/cuối của email/họ tên/số điện thoại và đưa email về chữ thường; mật khẩu giữ nguyên. */
    public RegisterRequest {
        email = email == null ? null : email.strip().toLowerCase(Locale.ROOT);
        fullName = fullName == null ? null : fullName.strip();
        phone = phone == null ? null : phone.strip();
    }
}
