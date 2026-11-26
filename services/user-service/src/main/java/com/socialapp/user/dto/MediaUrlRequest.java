package com.socialapp.user.dto;

import jakarta.validation.constraints.Size;

public record MediaUrlRequest(
        @Size(max = 1024, message = "mediaUrl must be at most 1024 characters")
        String mediaUrl,
        @Size(max = 128, message = "mediaId must be at most 128 characters")
        String mediaId
) {
    public MediaUrlRequest(String mediaUrl) {
        this(mediaUrl, null);
    }
}
