package com.socialapp.auth.dto;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Past;
import jakarta.validation.constraints.Pattern;

import java.time.LocalDate;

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
}
