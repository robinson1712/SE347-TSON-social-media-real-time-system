package com.socialapp.post.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.post.client.FanpagePlaceAccessClient;
import com.socialapp.post.client.FanpagePlaceAccessClient.PlaceAccess;
import com.socialapp.post.repository.FanpagePlaceRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** PB-32 AC3–AC6 on the post-service side, with the Fanpage authority mocked. */
class FanpagePlaceServiceTest {
    private static final Instant NOW = Instant.parse("2026-11-26T00:00:00Z");
    private final ObjectMapper mapper = new ObjectMapper();
    private final FanpagePlaceRepository repository = mock(FanpagePlaceRepository.class);
    private final FanpagePlaceAccessClient access = mock(FanpagePlaceAccessClient.class);
    private FanpagePlaceService service;

    @BeforeEach
    void setUp() {
        service = new FanpagePlaceService(repository, access, new TransactionTemplate(mock(PlatformTransactionManager.class)),
                mapper, Clock.fixed(NOW, ZoneOffset.UTC));
        Map<String, Object> review = Map.of("id", "review-x", "post_type", "REVIEW", "publish_status", "PUBLISHED", "place_id", "place-x");
        when(repository.review("review-x")).thenReturn(Optional.of(review));
        when(repository.reviewForUpdate("review-x")).thenReturn(Optional.of(review));
        when(repository.placeForUpdate("place-x"))
                .thenReturn(Optional.of(Map.of("id", "place-x", "record_status", "ACTIVE", "business_status", "ACTIVE")));
        when(access.get("page-a", "place-x", "manager-a")).thenReturn(new PlaceAccess(true, true));
        when(access.get("page-b", "place-x", "manager-b")).thenReturn(new PlaceAccess(false, true));
        when(access.get("page-a", "place-x", "stranger")).thenReturn(new PlaceAccess(true, false));
        when(repository.reply("review-x")).thenReturn(Optional.of(Map.of("review_id", "review-x", "place_id", "place-x",
                "fanpage_id", "page-a", "content", "Cảm ơn bạn!", "created_at", Timestamp.from(NOW), "updated_at", Timestamp.from(NOW))));
    }

    private JsonNode json(String raw) throws Exception {
        return mapper.readTree(raw);
    }

    private static void assertFailure(Throwable thrown, int status, String code) {
        assertThat(thrown).isInstanceOf(PostPayloadFailure.class);
        PostPayloadFailure failure = (PostPayloadFailure) thrown;
        assertThat(failure.status()).isEqualTo(status);
        assertThat(failure.code()).isEqualTo(code);
    }

    @Test
    void ac4OfficialFanpageRepliesAsTheFanpageWithoutExposingTheManager() throws Exception {
        var view = service.reply("review-x", "manager-a", "page-a", json("{\"content\":\"  Cảm ơn bạn!  \"}"));

        verify(repository).upsertReply("review-x", "place-x", "page-a", "manager-a", "Cảm ơn bạn!", NOW);
        assertThat(view).containsEntry("fanpageId", "page-a").containsEntry("content", "Cảm ơn bạn!")
                .doesNotContainKeys("repliedBy", "replied_by", "authorId");
    }

    @Test
    void ac4FanpageOfAnotherPlaceCannotReply() throws Exception {
        assertFailure(catchThrowable(() -> service.reply("review-x", "manager-b", "page-b", json("{\"content\":\"Hi\"}"))),
                403, "PERMISSION_DENIED");
        verify(repository, never()).upsertReply(any(), any(), any(), any(), any(), any());
    }

    @Test
    void ac4NonManagerCannotUseTheOfficialFanpage() throws Exception {
        assertFailure(catchThrowable(() -> service.reply("review-x", "stranger", "page-a", json("{\"content\":\"Hi\"}"))),
                403, "PERMISSION_DENIED");
    }

    @Test
    void ac5PersonalAccountCannotReplyAsFanpage() throws Exception {
        assertFailure(catchThrowable(() -> service.reply("review-x", "manager-a", null, json("{\"content\":\"Hi\"}"))),
                400, "FANPAGE_CONTEXT_REQUIRED");
        verify(access, never()).get(anyString(), anyString(), anyString());
    }

    @Test
    void ac4PermanentlyClosedPlaceRejectsReply() throws Exception {
        when(repository.placeForUpdate("place-x"))
                .thenReturn(Optional.of(Map.of("id", "place-x", "record_status", "ACTIVE", "business_status", "PERMANENTLY_CLOSED")));

        assertFailure(catchThrowable(() -> service.reply("review-x", "manager-a", "page-a", json("{\"content\":\"Hi\"}"))),
                409, "PLACE_CLOSED");
        verify(repository, never()).upsertReply(any(), any(), any(), any(), any(), any());
    }

    @Test
    void ac4OnlyPublishedReviewsCanBeAnswered() throws Exception {
        when(repository.review("share-x")).thenReturn(Optional.of(
                Map.of("id", "share-x", "post_type", "SHARE", "publish_status", "PUBLISHED", "place_id", "place-x")));
        when(repository.review("missing")).thenReturn(Optional.empty());

        assertFailure(catchThrowable(() -> service.reply("share-x", "manager-a", "page-a", json("{\"content\":\"Hi\"}"))),
                404, "RESOURCE_NOT_FOUND");
        assertFailure(catchThrowable(() -> service.reply("missing", "manager-a", "page-a", json("{\"content\":\"Hi\"}"))),
                404, "RESOURCE_NOT_FOUND");
    }

    @Test
    void ac4ReplyBodyIsValidated() throws Exception {
        assertFailure(catchThrowable(() -> service.reply("review-x", "manager-a", "page-a", json("{\"content\":\"   \"}"))),
                422, "INVALID_REPLY");
        assertFailure(catchThrowable(() -> service.reply("review-x", "manager-a", "page-a",
                json("{\"content\":\"" + "a".repeat(2001) + "\"}"))), 422, "INVALID_REPLY");
        assertFailure(catchThrowable(() -> service.reply("review-x", "manager-a", "page-a",
                json("{\"content\":\"Hi\",\"authorScore\":1}"))), 400, "BAD_REQUEST");
    }

    @Test
    void fanpageServiceOutageIsServiceUnavailableNotPermission() throws Exception {
        when(access.get("page-z", "place-x", "manager-a")).thenThrow(new RuntimeException("down"));

        assertFailure(catchThrowable(() -> service.reply("review-x", "manager-a", "page-z", json("{\"content\":\"Hi\"}"))),
                503, "SERVICE_UNAVAILABLE");
    }

    @Test
    void ac4DeleteRequiresTheOfficialFanpage() {
        when(repository.deleteReply("review-x")).thenReturn(true);

        service.deleteReply("review-x", "manager-a", "page-a");
        verify(repository).deleteReply("review-x");

        assertFailure(catchThrowable(() -> service.deleteReply("review-x", "manager-b", "page-b")), 403, "PERMISSION_DENIED");
    }

    @Test
    void ac6SelfDeclaredInfoIsStoredSeparately() throws Exception {
        when(repository.knownAmenities(any())).thenReturn(Set.of("wifi", "parking"));
        when(repository.selfDeclared("place-x")).thenReturn(Optional.of(Map.of("place_id", "place-x", "fanpage_id", "page-a",
                "opening_hours", "[{\"day\":\"MON\",\"open\":\"07:00\",\"close\":\"22:00\"}]",
                "menu_media_ids", "[\"menu-1\"]", "photo_media_ids", "[]", "updated_at", Timestamp.from(NOW))));
        when(repository.amenitiesOf("place-x")).thenReturn(List.of(Map.of("id", "wifi", "name", "Wi-Fi")));

        var view = service.updateSelfDeclared("place-x", "manager-a", "page-a", json("""
                {"openingHours":[{"day":"MON","open":"07:00","close":"22:00"}],
                 "menuMediaIds":["menu-1"],"amenityIds":["wifi","parking"]}"""));

        verify(repository).upsertSelfDeclared("place-x", "page-a",
                "[{\"day\":\"MON\",\"open\":\"07:00\",\"close\":\"22:00\"}]", "[\"menu-1\"]", "[]", "manager-a", NOW);
        verify(repository).replaceAmenities("place-x", new java.util.LinkedHashSet<>(List.of("wifi", "parking")));
        assertThat(view).containsEntry("source", "OFFICIAL_FANPAGE").containsEntry("declared", true)
                .doesNotContainKeys("updatedBy", "updated_by");
    }

    @Test
    void ac6CanonicalFieldsAndRatingsAreRefused() throws Exception {
        for (String field : List.of("\"name\":\"New\"", "\"address\":\"X\"", "\"latitude\":1",
                "\"location\":{\"address\":\"X\",\"latitude\":1,\"longitude\":2}", "\"attributes\":[]")) {
            Throwable thrown = catchThrowable(() -> service.updateSelfDeclared("place-x", "manager-a", "page-a",
                    json("{\"amenityIds\":[\"wifi\"]," + field + "}")));
            assertFailure(thrown, 403, "CANONICAL_FIELD_REQUIRES_ADMIN_REVIEW");
        }
        verify(repository, never()).upsertSelfDeclared(any(), any(), any(), any(), any(), any(), any());
        verify(access, never()).get(anyString(), anyString(), anyString());
    }

    @Test
    void ac6UnknownAmenityAndInvalidHoursAreRejected() throws Exception {
        when(repository.knownAmenities(any())).thenReturn(Set.of("wifi"));

        assertFailure(catchThrowable(() -> service.updateSelfDeclared("place-x", "manager-a", "page-a",
                json("{\"amenityIds\":[\"wifi\",\"helipad\"]}"))), 422, "UNKNOWN_AMENITY");
        assertFailure(catchThrowable(() -> service.updateSelfDeclared("place-x", "manager-a", "page-a",
                json("{\"openingHours\":[{\"day\":\"FUN\",\"open\":\"07:00\",\"close\":\"22:00\"}]}"))), 400, "BAD_REQUEST");
        assertFailure(catchThrowable(() -> service.updateSelfDeclared("place-x", "manager-a", "page-a",
                json("{\"openingHours\":[{\"day\":\"MON\",\"open\":\"25:00\",\"close\":\"22:00\"}]}"))), 400, "BAD_REQUEST");
        verify(repository, never()).replaceAmenities(any(), any());
    }

    @Test
    void ac6OnlyTheOfficialFanpageOfThisPlaceMayDeclare() throws Exception {
        assertFailure(catchThrowable(() -> service.updateSelfDeclared("place-x", "manager-b", "page-b",
                json("{\"amenityIds\":[\"wifi\"]}"))), 403, "PERMISSION_DENIED");
        verify(repository, never()).upsertSelfDeclared(any(), any(), any(), any(), any(), any(), any());
    }

    private static Throwable catchThrowable(org.assertj.core.api.ThrowableAssert.ThrowingCallable call) {
        return org.assertj.core.api.Assertions.catchThrowable(call);
    }
}
