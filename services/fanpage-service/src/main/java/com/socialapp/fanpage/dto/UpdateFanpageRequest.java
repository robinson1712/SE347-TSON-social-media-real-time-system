package com.socialapp.fanpage.dto;

import jakarta.validation.constraints.Size;

public record UpdateFanpageRequest(
        @Size(max = 120) String name,
        @Size(max = 2000) String description,
        @Size(max = 100) String category,
        @Size(max = 1024) String avatarUrl,
        @Size(max = 1024) String coverUrl
) {
}
