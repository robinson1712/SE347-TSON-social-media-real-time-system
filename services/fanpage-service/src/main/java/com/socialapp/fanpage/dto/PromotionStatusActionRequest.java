package com.socialapp.fanpage.dto;

import jakarta.validation.constraints.NotNull;

public record PromotionStatusActionRequest(
        @NotNull PromotionStatusAction action
) {
}
