package com.socialapp.fanpage.entity;

import com.socialapp.fanpage.dto.FanpageProfileImageResponse;
import com.socialapp.fanpage.dto.FanpagePromotionResponse;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class FanpagePromotionModelTest {

    @Test
    void effectiveStatusTransitionsScheduledAndActiveByClockWithoutMutatingTerminalStates() {
        Instant t0 = Instant.parse("2026-12-02T10:00:00Z");
        Instant t1 = Instant.parse("2026-12-02T12:00:00Z");
        Instant t2 = Instant.parse("2026-12-02T14:00:00Z");

        FanpagePromotion scheduled = FanpagePromotion.builder()
                .id("p1").fanpageId("fp1").placeId("pl1")
                .type(PromotionType.OFFER).title("Deal").summary("Save 20%")
                .audience(PromotionAudience.PUBLIC).status(PromotionStatus.SCHEDULED)
                .startAt(t1).endAt(t2).createdBy("u1").updatedBy("u1")
                .build();

        assertThat(scheduled.effectiveStatus(t0)).isEqualTo(PromotionStatus.SCHEDULED);
        assertThat(scheduled.effectiveStatus(t1)).isEqualTo(PromotionStatus.ACTIVE);
        assertThat(scheduled.effectiveStatus(t2)).isEqualTo(PromotionStatus.EXPIRED);

        scheduled.setStatus(PromotionStatus.PAUSED);
        assertThat(scheduled.effectiveStatus(t1)).isEqualTo(PromotionStatus.PAUSED);

        scheduled.setStatus(PromotionStatus.ENDED);
        assertThat(scheduled.effectiveStatus(t1)).isEqualTo(PromotionStatus.ENDED);

        scheduled.setStatus(PromotionStatus.REMOVED);
        assertThat(scheduled.effectiveStatus(t1)).isEqualTo(PromotionStatus.REMOVED);
    }

    @Test
    void responseHidesAdminMetadataForPublicAndStripsPrivateMediaUrlsForGuests() {
        Instant now = Instant.parse("2026-12-02T10:00:00Z");
        FanpagePromotion promo = FanpagePromotion.builder()
                .id("p1").fanpageId("fp1").placeId("pl1")
                .type(PromotionType.PROMOTION).title("Launch").summary("Grand opening")
                .audience(PromotionAudience.PUBLIC).status(PromotionStatus.ACTIVE)
                .createdBy("owner-1").updatedBy("editor-2")
                .moderationReason("spam").moderatedAt(now)
                .version(3L).createdAt(now).updatedAt(now)
                .build();
        List<FanpageProfileImageResponse> media = List.of(
                new FanpageProfileImageResponse("m1", "/api/media/m1/content/img.png"));

        FanpagePromotionResponse guestView = FanpagePromotionResponse.from(
                promo, "Cafe A", PromotionStatus.ACTIVE, media, false, false);
        assertThat(guestView.createdBy()).isNull();
        assertThat(guestView.updatedBy()).isNull();
        assertThat(guestView.moderationReason()).isNull();
        assertThat(guestView.moderatedAt()).isNull();
        assertThat(guestView.version()).isNull();
        assertThat(guestView.media()).isEmpty();

        FanpagePromotionResponse authPublicView = FanpagePromotionResponse.from(
                promo, "Cafe A", PromotionStatus.ACTIVE, media, false, true);
        assertThat(authPublicView.createdBy()).isNull();
        assertThat(authPublicView.version()).isNull();
        assertThat(authPublicView.media()).hasSize(1);

        FanpagePromotionResponse managerView = FanpagePromotionResponse.from(
                promo, "Cafe A", PromotionStatus.ACTIVE, media, true, true);
        assertThat(managerView.createdBy()).isEqualTo("owner-1");
        assertThat(managerView.updatedBy()).isEqualTo("editor-2");
        assertThat(managerView.moderationReason()).isEqualTo("spam");
        assertThat(managerView.moderatedAt()).isEqualTo(now);
        assertThat(managerView.version()).isEqualTo(3L);
        assertThat(managerView.media()).hasSize(1);
    }
}
