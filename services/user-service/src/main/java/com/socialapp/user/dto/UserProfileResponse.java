package com.socialapp.user.dto;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.socialapp.user.entity.Gender;
import com.socialapp.user.entity.UserProfile;

import java.time.Instant;
import java.time.LocalDate;

public record UserProfileResponse(
        String id,
        String fullName,
        String avatarUrl,
        String coverUrl,
        String bio,
        @JsonInclude(JsonInclude.Include.NON_NULL)
        LocalDate dob,
        Gender gender,
        String location,
        String workplace,
        @JsonInclude(JsonInclude.Include.NON_NULL)
        Boolean readReceiptsEnabled,
        Instant createdAt,
        Instant updatedAt
) {
    /** Full projection for the profile owner (includes owner-only fields: dob, readReceiptsEnabled). */
    public static UserProfileResponse fromOwner(UserProfile p) {
        return new UserProfileResponse(
                p.getId(), p.getFullName(), p.getAvatarUrl(), p.getCoverUrl(), p.getBio(),
                p.getDob(), p.getGender(), p.getLocation(), p.getWorkplace(), p.isReadReceiptsEnabled(),
                p.getCreatedAt(), p.getUpdatedAt());
    }

    /** Public projection for other viewers: omits owner-only fields (dob, readReceiptsEnabled). */
    public static UserProfileResponse fromPublic(UserProfile p) {
        return new UserProfileResponse(
                p.getId(), p.getFullName(), p.getAvatarUrl(), p.getCoverUrl(), p.getBio(),
                null, p.getGender(), p.getLocation(), p.getWorkplace(), null,
                p.getCreatedAt(), p.getUpdatedAt());
    }

    /** Defaults to the public projection so non-owner endpoints never leak private fields. */
    public static UserProfileResponse from(UserProfile p) {
        return fromPublic(p);
    }
}
