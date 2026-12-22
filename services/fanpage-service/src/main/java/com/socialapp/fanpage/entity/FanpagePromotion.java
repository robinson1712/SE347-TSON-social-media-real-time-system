package com.socialapp.fanpage.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Index;
import jakarta.persistence.PrePersist;
import jakarta.persistence.Table;
import jakarta.persistence.UniqueConstraint;
import jakarta.persistence.Version;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

import java.time.Instant;
import java.util.UUID;

/**
 * Isolated aggregate for verified Official Fanpage promotions, offers, and events.
 */
@Entity
@Table(
        name = "fanpage_promotions",
        uniqueConstraints = @UniqueConstraint(
                name = "uq_fanpage_promotions_idempotency",
                columnNames = {"fanpage_id", "idempotency_key"}
        ),
        indexes = {
                @Index(name = "idx_fanpage_promotions_page_status_pub", columnList = "fanpage_id, status, published_at"),
                @Index(name = "idx_fanpage_promotions_place_status_pub", columnList = "place_id, status, published_at")
        }
)
@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class FanpagePromotion {

    @Id
    @Builder.Default
    @Column(name = "id", nullable = false)
    private String id = UUID.randomUUID().toString();

    @Column(name = "fanpage_id", nullable = false)
    private String fanpageId;

    @Column(name = "place_id", nullable = false)
    private String placeId;

    @Enumerated(EnumType.STRING)
    @Column(name = "type", nullable = false, length = 24)
    private PromotionType type;

    @Column(name = "title", nullable = false, length = 160)
    private String title;

    @Column(name = "summary", nullable = false, columnDefinition = "TEXT")
    private String summary;

    @Builder.Default
    @Enumerated(EnumType.STRING)
    @Column(name = "audience", nullable = false, length = 24)
    private PromotionAudience audience = PromotionAudience.PUBLIC;

    @Builder.Default
    @Enumerated(EnumType.STRING)
    @Column(name = "status", nullable = false, length = 24)
    private PromotionStatus status = PromotionStatus.DRAFT;

    @Builder.Default
    @Column(name = "media_items", nullable = false, columnDefinition = "TEXT")
    private String mediaItemsJson = "[]";

    @Column(name = "start_at")
    private Instant startAt;

    @Column(name = "end_at")
    private Instant endAt;

    @Column(name = "cta_label", length = 60)
    private String ctaLabel;

    @Column(name = "cta_url", length = 500)
    private String ctaUrl;

    @Column(name = "discount_label", length = 80)
    private String discountLabel;

    @Column(name = "voucher_code", length = 40)
    private String voucherCode;

    @Column(name = "offer_terms", length = 1000)
    private String offerTerms;

    @Column(name = "max_redemptions")
    private Integer maxRedemptions;

    @Column(name = "event_start_at")
    private Instant eventStartAt;

    @Column(name = "event_end_at")
    private Instant eventEndAt;

    @Column(name = "event_location_note", length = 255)
    private String eventLocationNote;

    @Column(name = "event_capacity")
    private Integer eventCapacity;

    @Column(name = "idempotency_key", length = 128)
    private String idempotencyKey;

    @Column(name = "request_hash", length = 128)
    private String requestHash;

    @Column(name = "created_by", nullable = false)
    private String createdBy;

    @Column(name = "updated_by", nullable = false)
    private String updatedBy;

    @Column(name = "moderation_reason", length = 500)
    private String moderationReason;

    @Column(name = "moderated_at")
    private Instant moderatedAt;

    @Column(name = "published_at")
    private Instant publishedAt;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    @Version
    @Column(name = "version", nullable = false)
    private Long version;

    /**
     * Evaluates the caller-visible lifecycle status at {@code now} so scheduled/expired windows
     * take effect immediately without waiting for background normalization.
     */
    public PromotionStatus effectiveStatus(Instant now) {
        Instant evalNow = now != null ? now : Instant.now();
        PromotionStatus current = status != null ? status : PromotionStatus.DRAFT;
        if (current == PromotionStatus.SCHEDULED) {
            if (startAt != null && !evalNow.isBefore(startAt)) {
                return (endAt != null && !evalNow.isBefore(endAt))
                        ? PromotionStatus.EXPIRED
                        : PromotionStatus.ACTIVE;
            }
            return PromotionStatus.SCHEDULED;
        }
        if (current == PromotionStatus.ACTIVE) {
            if (endAt != null && !evalNow.isBefore(endAt)) {
                return PromotionStatus.EXPIRED;
            }
            return PromotionStatus.ACTIVE;
        }
        return current;
    }

    @PrePersist
    protected void onCreate() {
        Instant now = Instant.now();
        if (this.id == null || this.id.isBlank()) {
            this.id = UUID.randomUUID().toString();
        }
        if (this.audience == null) {
            this.audience = PromotionAudience.PUBLIC;
        }
        if (this.status == null) {
            this.status = PromotionStatus.DRAFT;
        }
        if (this.mediaItemsJson == null) {
            this.mediaItemsJson = "[]";
        }
        if (this.createdAt == null) {
            this.createdAt = now;
        }
        if (this.updatedAt == null) {
            this.updatedAt = this.createdAt;
        }
    }
}
