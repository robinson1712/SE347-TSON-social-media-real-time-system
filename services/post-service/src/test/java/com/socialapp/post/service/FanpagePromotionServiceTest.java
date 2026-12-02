package com.socialapp.post.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.post.client.FanpagePlaceAccessClient;
import com.socialapp.post.repository.FanpagePromotionRepository;
import com.socialapp.post.repository.PlaceLinkedPostRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** PB-48 rules that do not need PostgreSQL: status, Fanpage rights, closed Places and payload validation. */
class FanpagePromotionServiceTest {

    private static final Instant NOW = Instant.parse("2026-06-01T10:00:00Z");
    private final ObjectMapper mapper = new ObjectMapper();
    private final FanpagePromotionRepository promotions = mock(FanpagePromotionRepository.class);
    private final PlaceLinkedPostRepository posts = mock(PlaceLinkedPostRepository.class);
    private final FanpagePlaceAccessClient access = mock(FanpagePlaceAccessClient.class);
    private FanpagePromotionService service;

    @BeforeEach
    void setUp() {
        CurrentUserContext.setForTests("manager-1", List.of("USER"));
        service = new FanpagePromotionService(promotions, posts, access, mapper,
                Clock.fixed(NOW, ZoneOffset.UTC));
        when(posts.replay(anyString(), anyString(), anyString())).thenReturn(Optional.empty());
    }

    @AfterEach
    void tearDown() {
        CurrentUserContext.clearForTests();
    }

    @Test
    void statusFollowsTheWindowAndTheFanpageEndsEarly() {
        Instant before = NOW.minusSeconds(60);
        Instant after = NOW.plusSeconds(60);
        assertThat(FanpagePromotionService.status(NOW, null, null, null)).isEqualTo("ACTIVE");
        assertThat(FanpagePromotionService.status(NOW, after, null, null)).isEqualTo("SCHEDULED");
        assertThat(FanpagePromotionService.status(NOW, before, after, null)).isEqualTo("ACTIVE");
        // AC3: a passed end time is EXPIRED even though nothing was edited.
        assertThat(FanpagePromotionService.status(NOW, before, before, null)).isEqualTo("EXPIRED");
        // AC3: an early end by the Fanpage is EXPIRED regardless of the window.
        assertThat(FanpagePromotionService.status(NOW, before, after, before)).isEqualTo("EXPIRED");
    }

    @Test
    void createNeedsTheFanpageContext() {
        assertThatThrownBy(() -> service.create(validBody(), "key-1", null))
                .isInstanceOf(PostPayloadFailure.class).hasMessageContaining("X-Fanpage-Id");
        assertThatThrownBy(() -> service.create(validBody(), "key-1", "  "))
                .isInstanceOf(PostPayloadFailure.class);
        verify(promotions, never()).insert(anyString(), anyString(), anyString(), anyString(), anyString(), anyString(),
                any(), any(), any());
    }

    @Test
    void unverifiedOrNonOfficialFanpageCannotPublish() {
        when(posts.place("place-1")).thenReturn(Optional.of(activePlace("ACTIVE")));
        when(access.get("fanpage-1", "place-1", "manager-1")).thenReturn(new FanpagePlaceAccessClient.PlaceAccess(false, true));
        assertForbidden();

        when(access.get("fanpage-1", "place-1", "manager-1")).thenReturn(new FanpagePlaceAccessClient.PlaceAccess(true, false));
        assertForbidden();

        verify(promotions, never()).insert(anyString(), anyString(), anyString(), anyString(), anyString(), anyString(),
                any(), any(), any());
    }

    @Test
    void permanentlyClosedOrRelocatedPlacesRefuseNewPromotions() {
        when(access.get("fanpage-1", "place-1", "manager-1")).thenReturn(new FanpagePlaceAccessClient.PlaceAccess(true, true));
        for (String status : List.of("PERMANENTLY_CLOSED", "RELOCATED")) {
            when(posts.place("place-1")).thenReturn(Optional.of(activePlace(status)));
            assertThatThrownBy(() -> service.create(validBody(), "key-1", "fanpage-1"))
                    .isInstanceOf(PostPayloadFailure.class)
                    .satisfies(error -> assertThat(((PostPayloadFailure) error).code()).isEqualTo("PLACE_CLOSED"));
        }
        verify(promotions, never()).insert(anyString(), anyString(), anyString(), anyString(), anyString(), anyString(),
                any(), any(), any());
    }

    @Test
    void temporarilyClosedPlaceStillAcceptsPromotionsPerTheBaselineRule() {
        when(posts.place("place-1")).thenReturn(Optional.of(activePlace("TEMPORARILY_CLOSED")));
        when(access.get("fanpage-1", "place-1", "manager-1")).thenReturn(new FanpagePlaceAccessClient.PlaceAccess(true, true));

        JsonNode result = service.create(validBody(), "key-1", "fanpage-1");

        assertThat(result.path("postType").asText()).isEqualTo("PROMOTION");
    }

    @Test
    void officialFanpageOfAnActivePlacePublishesAPromotionAsTheFanpage() {
        when(posts.place("place-1")).thenReturn(Optional.of(activePlace("ACTIVE")));
        when(access.get("fanpage-1", "place-1", "manager-1")).thenReturn(new FanpagePlaceAccessClient.PlaceAccess(true, true));

        JsonNode result = service.create(validBody(), "key-1", "fanpage-1");

        assertThat(result.path("postType").asText()).isEqualTo("PROMOTION");
        assertThat(result.path("fanpageId").asText()).isEqualTo("fanpage-1");
        assertThat(result.path("status").asText()).isEqualTo("ACTIVE");
        verify(promotions).insert(anyString(), eq("manager-1"), eq("fanpage-1"), eq("place-1"),
                eq("Giảm 20% cho nhóm"), eq("OFFER"), any(), any(), eq(NOW));
    }

    @Test
    void invalidPayloadsAreRefusedBeforeAnyWrite() {
        for (String body : List.of(
                "{\"placeId\":\"place-1\",\"kind\":\"SALE\",\"content\":\"x\"}",
                "{\"placeId\":\"place-1\",\"kind\":\"OFFER\",\"content\":\"   \"}",
                "{\"placeId\":\"place-1\",\"kind\":\"OFFER\"}",
                "{\"placeId\":\"place-1\",\"kind\":\"OFFER\",\"content\":\"x\",\"visibility\":\"FRIENDS\"}",
                "{\"placeId\":\"place-1\",\"kind\":\"EVENT\",\"content\":\"x\",\"startsAt\":\"2026-06-05T00:00:00Z\","
                        + "\"endsAt\":\"2026-06-04T00:00:00Z\"}",
                "{\"placeId\":\"place-1\",\"kind\":\"EVENT\",\"content\":\"x\",\"startsAt\":\"not-a-time\"}")) {
            assertThatThrownBy(() -> service.create(read(body), "key-1", "fanpage-1"))
                    .isInstanceOf(PostPayloadFailure.class)
                    .satisfies(error -> assertThat(((PostPayloadFailure) error).status()).isEqualTo(422));
        }
        verify(promotions, never()).insert(anyString(), anyString(), anyString(), anyString(), anyString(), anyString(),
                any(), any(), any());
    }

    @Test
    void updateOnlyAcceptsFieldsThePromotionOwnsAndRefusesOtherFanpages() {
        assertThatThrownBy(() -> FanpagePromotionService.validateUpdate(read("{\"postType\":\"REVIEW\"}")))
                .isInstanceOf(PostPayloadFailure.class);
        assertThatThrownBy(() -> FanpagePromotionService.validateUpdate(read("{\"expire\":\"yes\"}")))
                .isInstanceOf(PostPayloadFailure.class);
        when(promotions.findForUpdate("promo-1")).thenReturn(Optional.of(Map.of(
                "fanpage_id", "fanpage-1", "place_id", "place-1", "kind", "OFFER", "content", "old",
                "record_status", "ACTIVE", "business_status", "ACTIVE", "publish_status", "PUBLISHED",
                "version", 1L)));
        assertThatThrownBy(() -> service.update("promo-1", read("{\"expire\":true}"), "key-2", "fanpage-2"))
                .isInstanceOf(PostPayloadFailure.class)
                .satisfies(error -> assertThat(((PostPayloadFailure) error).status()).isEqualTo(403));
    }

    private void assertForbidden() {
        assertThatThrownBy(() -> service.create(validBody(), "key-1", "fanpage-1"))
                .isInstanceOf(PostPayloadFailure.class)
                .satisfies(error -> assertThat(((PostPayloadFailure) error).status()).isEqualTo(403));
    }

    private JsonNode validBody() {
        return read("{\"placeId\":\"place-1\",\"kind\":\"OFFER\",\"content\":\"Giảm 20% cho nhóm\"}");
    }

    private JsonNode read(String json) {
        try {
            return mapper.readTree(json);
        } catch (Exception ex) {
            throw new IllegalStateException(ex);
        }
    }

    private static Map<String, Object> activePlace(String businessStatus) {
        return Map.of("id", "place-1", "record_status", "ACTIVE", "business_status", businessStatus);
    }
}
