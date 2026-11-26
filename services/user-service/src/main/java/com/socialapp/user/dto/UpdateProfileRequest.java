package com.socialapp.user.dto;

import com.socialapp.user.entity.Gender;
import jakarta.validation.constraints.Size;

import java.time.LocalDate;

public record UpdateProfileRequest(
        @Size(max = 100, message = "fullName must be at most 100 characters")
        String fullName,
        @Size(max = 500, message = "bio must be at most 500 characters")
        String bio,
        LocalDate dob,
        Gender gender,
        @Size(max = 120, message = "location must be at most 120 characters")
        String location,
        @Size(max = 150, message = "workplace must be at most 150 characters")
        String workplace,
        Boolean readReceiptsEnabled
) {
}
