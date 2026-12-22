package com.socialapp.fanpage.dto;

import com.socialapp.fanpage.entity.FanpagePromotion;
import com.socialapp.fanpage.entity.PromotionAudience;
import com.socialapp.fanpage.entity.PromotionStatus;
import com.socialapp.fanpage.entity.PromotionType;

import java.time.Instant;
import java.util.List;

public record FanpagePromotionResponse(
        String id,
        String fanpageId,
        String fanpageName,
        String placeId,
        PromotionType type,
        String title,
        String summary,
        PromotionAudience audience,
        PromotionStatus status,
        List<FanpageProfileImageResponse> media,
        Instant startAt,
        Instant endAt,
        String ctaLabel,
        String ctaUrl,
        String discountLabel,
        String voucherCode,
        String offerTerms,
        Integer maxRedemptions,
        Instant eventStartAt,
        Instant eventEndAt,
        String eventLocationNote,
        Integer eventCapacity,
        String createdBy,
        String updatedBy,
        String moderationReason,
        Instant moderatedAt,
        Instant publishedAt,
        Instant createdAt,
        Instant updatedAt,
        Long version
) {

    public static FanpagePromotionResponse from(
            FanpagePromotion promo,
            String fanpageName,
            PromotionStatus effectiveStatus,
            List<FanpageProfileImageResponse> media,
            boolean includeAdminMetadata,
            boolean authenticated
    ) {
        List<FanpageProfileImageResponse> safeMedia = media == null ? List.of() : media.stream()
                .filter(item -> item != null && (authenticated
                        || (item.url() != null && !item.url().startsWith("/api/media/"))))
                .toList();

        return new FanpagePromotionResponse(
                promo.getId(),
                promo.getFanpageId(),
                fanpageName,
                promo.getPlaceId(),
                promo.getType(),
                promo.getTitle(),
                promo.getSummary(),
                promo.getAudience(),
                effectiveStatus != null ? effectiveStatus : promo.getStatus(),
                safeMedia,
                promo.getStartAt(),
                promo.getEndAt(),
                promo.getCtaLabel(),
                promo.getCtaUrl(),
                promo.getDiscountLabel(),
                promo.getVoucherCode(),
                promo.getOfferTerms(),
                promo.getMaxRedemptions(),
                promo.getEventStartAt(),
                promo.getEventEndAt(),
                promo.getEventLocationNote(),
                promo.getEventCapacity(),
                includeAdminMetadata ? promo.getCreatedBy() : null,
                includeAdminMetadata ? promo.getUpdatedBy() : null,
                includeAdminMetadata ? promo.getModerationReason() : null,
                includeAdminMetadata ? promo.getModeratedAt() : null,
                promo.getPublishedAt(),
                promo.getCreatedAt(),
                promo.getUpdatedAt(),
                includeAdminMetadata ? promo.getVersion() : null
        );
    }
}
