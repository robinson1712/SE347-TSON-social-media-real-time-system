package com.socialapp.fanpage.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.event.KafkaTopics;
import com.socialapp.common.event.PageEvent;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.fanpage.client.FanpageMediaClient;
import com.socialapp.fanpage.client.PlaceClient;
import com.socialapp.fanpage.dto.FanpagePromotionResponse;
import com.socialapp.fanpage.dto.PromotionStatusAction;
import com.socialapp.fanpage.dto.PromotionStatusActionRequest;
import com.socialapp.fanpage.entity.AdminRole;
import com.socialapp.fanpage.entity.Fanpage;
import com.socialapp.fanpage.entity.FanpagePromotion;
import com.socialapp.fanpage.entity.PageAdmin;
import com.socialapp.fanpage.entity.PromotionAudience;
import com.socialapp.fanpage.entity.PromotionStatus;
import com.socialapp.fanpage.entity.PromotionType;
import com.socialapp.fanpage.exception.FanpageProfileException;
import com.socialapp.fanpage.repository.FanpagePromotionRepository;
import com.socialapp.fanpage.repository.FanpageRepository;
import com.socialapp.fanpage.repository.PageAdminRepository;
import com.socialapp.fanpage.verification.OfficialPlaceFanpage;
import com.socialapp.fanpage.verification.OfficialPlaceFanpageRepository;
import com.socialapp.fanpage.repository.PageFollowerRepository;
import feign.Request;
import feign.FeignException;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.kafka.core.KafkaTemplate;

import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class FanpagePromotionServiceTest {

    private static final Instant NOW = Instant.parse("2026-12-02T10:00:00Z");

    private final ObjectMapper objectMapper = new ObjectMapper().findAndRegisterModules();
    private final Map<String, Fanpage> pages = new LinkedHashMap<>();
    private final Map<String, FanpagePromotion> promotions = new LinkedHashMap<>();

    private FanpageRepository fanpageRepo;
    private OfficialPlaceFanpageRepository officialRepo;
    private PageAdminRepository adminRepo;
    private PageFollowerRepository followerRepo;
    private FanpagePromotionRepository promoRepo;
    private PlaceClient placeClient;
    private FanpageMediaClient mediaClient;
    private KafkaTemplate<String, Object> kafkaTemplate;
    private FanpagePromotionService service;

    @SuppressWarnings("unchecked")
    @BeforeEach
    void setUp() {
        fanpageRepo = mock(FanpageRepository.class);
        adminRepo = mock(PageAdminRepository.class);
        officialRepo = mock(OfficialPlaceFanpageRepository.class);
        followerRepo = mock(PageFollowerRepository.class);
        promoRepo = mock(FanpagePromotionRepository.class);
        placeClient = mock(PlaceClient.class);
        mediaClient = mock(FanpageMediaClient.class);
        kafkaTemplate = mock(KafkaTemplate.class);

        when(fanpageRepo.findById(anyString())).thenAnswer(inv -> Optional.ofNullable(pages.get(inv.getArgument(0))));
        when(promoRepo.save(any(FanpagePromotion.class))).thenAnswer(inv -> {
            FanpagePromotion p = inv.getArgument(0);
            promotions.put(p.getId(), p);
            return p;
        });
        when(promoRepo.findById(anyString())).thenAnswer(inv -> Optional.ofNullable(promotions.get(inv.getArgument(0))));
        when(promoRepo.findByIdAndFanpageId(anyString(), anyString())).thenAnswer(inv -> {
            String id = inv.getArgument(0);
            String fpId = inv.getArgument(1);
            FanpagePromotion found = promotions.get(id);
            return found != null && fpId.equals(found.getFanpageId()) ? Optional.of(found) : Optional.empty();
        });
        when(promoRepo.findByFanpageIdAndIdempotencyKey(anyString(), anyString())).thenAnswer(inv -> {
            String fpId = inv.getArgument(0);
            String key = inv.getArgument(1);
            return promotions.values().stream()
                    .filter(p -> fpId.equals(p.getFanpageId()) && key.equals(p.getIdempotencyKey()))
                    .findFirst();
        });

        pages.put("fp-1", Fanpage.builder()
                .id("fp-1").name("Cafe Sai Gon").ownerId("owner-1").build());
        OfficialPlaceFanpage grant = OfficialPlaceFanpage.builder().placeId("place-1")
                .fanpageId("fp-1").verificationId("ver-1").grantedAt(NOW).build();
        when(officialRepo.findById("place-1")).thenReturn(Optional.of(grant));
        when(officialRepo.existsByFanpageId("fp-1")).thenReturn(true);
        when(officialRepo.findByFanpageId("fp-1")).thenReturn(List.of(grant));
        pages.put("fp-unverified", Fanpage.builder()
                .id("fp-unverified").name("Unverified Cafe").ownerId("owner-u").build());

        when(adminRepo.findByPageIdAndUserId("fp-1", "owner-1"))
                .thenReturn(Optional.of(PageAdmin.builder().pageId("fp-1").userId("owner-1").role(AdminRole.OWNER).build()));
        when(adminRepo.findByPageIdAndUserId("fp-1", "admin-1"))
                .thenReturn(Optional.of(PageAdmin.builder().pageId("fp-1").userId("admin-1").role(AdminRole.ADMIN).build()));
        when(adminRepo.findByPageIdAndUserId("fp-1", "editor-1"))
                .thenReturn(Optional.of(PageAdmin.builder().pageId("fp-1").userId("editor-1").role(AdminRole.EDITOR).build()));
        when(adminRepo.findByPageIdAndUserId("fp-unverified", "owner-u"))
                .thenReturn(Optional.of(PageAdmin.builder().pageId("fp-unverified").userId("owner-u").role(AdminRole.OWNER).build()));

        when(placeClient.getPlace("place-1")).thenReturn(
                ApiResponse.success(new PlaceClient.PlaceDto("place-1", "Cafe Sai Gon", "cat-cafe", "ACTIVE")));

        when(mediaClient.get("img-1")).thenReturn(
                ApiResponse.success(new FanpageMediaClient.Media("img-1", "owner-1", "/api/media/img-1/content/banner.jpg", "image/jpeg", "PAGE")));
        when(mediaClient.get("vid-1")).thenReturn(
                ApiResponse.success(new FanpageMediaClient.Media("vid-1", "owner-1", "/api/media/vid-1/content/clip.mp4", "video/mp4")));

        service = new FanpagePromotionService(
                fanpageRepo, officialRepo, adminRepo, followerRepo, promoRepo,
                placeClient, mediaClient, kafkaTemplate, null,
                objectMapper, Clock.fixed(NOW, ZoneOffset.UTC));
    }

    @AfterEach
    void tearDown() {
        CurrentUserContext.clearForTests();
    }

    @Test
    void createPromotion_rejectsUnverifiedFanpageAndPlaceMismatch() {
        String validBody = """
                {
                  "type": "PROMOTION",
                  "title": "Khai truong",
                  "summary": "Giam gia dac biet"
                }
                """;

        // Guest -> 401 UNAUTHENTICATED
        CurrentUserContext.clearForTests();
        assertThatThrownBy(() -> service.createPromotion("fp-1", validBody, null))
                .isInstanceOf(FanpageProfileException.class)
                .satisfies(ex -> {
                    FanpageProfileException fex = (FanpageProfileException) ex;
                    assertThat(fex.getStatus()).isEqualTo(HttpStatus.UNAUTHORIZED);
                    assertThat(fex.getCode()).isEqualTo("UNAUTHENTICATED");
                });

        // Non-manager -> 403 PERMISSION_DENIED
        CurrentUserContext.setForTests("stranger-1", List.of("USER"));
        assertThatThrownBy(() -> service.createPromotion("fp-1", validBody, null))
                .isInstanceOf(FanpageProfileException.class)
                .satisfies(ex -> {
                    FanpageProfileException fex = (FanpageProfileException) ex;
                    assertThat(fex.getStatus()).isEqualTo(HttpStatus.FORBIDDEN);
                    assertThat(fex.getCode()).isEqualTo("PERMISSION_DENIED");
                });

        // Unverified fanpage manager -> 403 FANPAGE_NOT_VERIFIED
        CurrentUserContext.setForTests("owner-u", List.of("USER"));
        assertThatThrownBy(() -> service.createPromotion("fp-unverified", validBody, null))
                .isInstanceOf(FanpageProfileException.class)
                .satisfies(ex -> {
                    FanpageProfileException fex = (FanpageProfileException) ex;
                    assertThat(fex.getStatus()).isEqualTo(HttpStatus.FORBIDDEN);
                    assertThat(fex.getCode()).isEqualTo("FANPAGE_NOT_VERIFIED");
                });

        // Place scope mismatch -> 403 PLACE_SCOPE_MISMATCH
        CurrentUserContext.setForTests("owner-1", List.of("USER"));
        String mismatchedBody = """
                {
                  "placeId": "place-2",
                  "type": "PROMOTION",
                  "title": "Khai truong",
                  "summary": "Giam gia"
                }
                """;
        assertThatThrownBy(() -> service.createPromotion("fp-1", mismatchedBody, null))
                .isInstanceOf(FanpageProfileException.class)
                .satisfies(ex -> {
                    FanpageProfileException fex = (FanpageProfileException) ex;
                    assertThat(fex.getStatus()).isEqualTo(HttpStatus.FORBIDDEN);
                    assertThat(fex.getCode()).isEqualTo("PLACE_SCOPE_MISMATCH");
                });
    }

    @Test
    void createPromotion_fanpageOfficialForSeveralPlaces_requiresPlaceIdAndScopesToIt() {
        OfficialPlaceFanpage first = OfficialPlaceFanpage.builder().placeId("place-1")
                .fanpageId("fp-1").verificationId("ver-1").grantedAt(NOW).build();
        OfficialPlaceFanpage second = OfficialPlaceFanpage.builder().placeId("place-2")
                .fanpageId("fp-1").verificationId("ver-2").grantedAt(NOW).build();
        when(officialRepo.findByFanpageId("fp-1")).thenReturn(List.of(first, second));
        when(officialRepo.findById("place-2")).thenReturn(Optional.of(second));
        when(placeClient.getPlace("place-2")).thenReturn(
                ApiResponse.success(new PlaceClient.PlaceDto("place-2", "Cafe Branch", "cat-cafe", "ACTIVE")));
        CurrentUserContext.setForTests("owner-1", List.of("USER"));

        String withoutPlace = """
                {"type": "PROMOTION", "title": "Khai truong", "summary": "Giam gia"}
                """;
        assertThatThrownBy(() -> service.createPromotion("fp-1", withoutPlace, null))
                .isInstanceOfSatisfying(FanpageProfileException.class, ex -> {
                    assertThat(ex.getStatus()).isEqualTo(HttpStatus.UNPROCESSABLE_ENTITY);
                    assertThat(ex.getCode()).isEqualTo("VALIDATION_ERROR");
                });

        String forSecond = """
                {"placeId": "place-2", "type": "PROMOTION", "title": "Khai truong", "summary": "Giam gia"}
                """;
        assertThat(service.createPromotion("fp-1", forSecond, null).placeId()).isEqualTo("place-2");
    }

    @Test
    void createPromotion_rejectsPlaceTheFanpageIsNoLongerOfficialFor() {
        when(officialRepo.findById("place-1")).thenReturn(Optional.empty());
        when(officialRepo.findByFanpageId("fp-1")).thenReturn(List.of());
        CurrentUserContext.setForTests("owner-1", List.of("USER"));
        String body = """
                {"placeId": "place-1", "type": "PROMOTION", "title": "Khai truong", "summary": "Giam gia"}
                """;
        assertThatThrownBy(() -> service.createPromotion("fp-1", body, null))
                .isInstanceOfSatisfying(FanpageProfileException.class,
                        ex -> assertThat(ex.getCode()).isEqualTo("PLACE_SCOPE_MISMATCH"));
    }

    @Test
    void createPromotion_rejectsForbiddenReviewAndCanonicalPlaceFields() {
        CurrentUserContext.setForTests("owner-1", List.of("USER"));

        String smuggledBody = """
                {
                  "type": "PROMOTION",
                  "title": "Fake review",
                  "summary": "Trying to pollute ratings",
                  "postType": "REVIEW",
                  "authorScore": 5,
                  "communityRating": 4.9,
                  "address": "123 Fake St",
                  "rating": 5.0,
                  "businessStatus": "ACTIVE"
                }
                """;

        assertThatThrownBy(() -> service.createPromotion("fp-1", smuggledBody, null))
                .isInstanceOf(FanpageProfileException.class)
                .satisfies(ex -> {
                    FanpageProfileException fex = (FanpageProfileException) ex;
                    assertThat(fex.getStatus()).isEqualTo(HttpStatus.FORBIDDEN);
                    assertThat(fex.getCode()).isEqualTo("CANONICAL_PLACE_FIELD_FORBIDDEN");
                    assertThat(fex.getDetails().get("forbiddenFields"))
                            .isEqualTo(List.of("address", "authorScore", "businessStatus", "communityRating", "postType", "rating"));
                });
    }

    @Test
    void createPromotion_enforcesTypeFieldsProfanityMediaAndIdempotency() {
        CurrentUserContext.setForTests("owner-1", List.of("USER"));

        // OFFER missing discountLabel -> 422 VALIDATION_ERROR
        assertThatThrownBy(() -> service.createPromotion("fp-1", """
                {"type":"OFFER","title":"Deal","summary":"Desc","publishNow":true,"endAt":"2026-12-10T10:00:00Z"}
                """, null))
                .isInstanceOf(FanpageProfileException.class)
                .satisfies(ex -> {
                    assertThat(((FanpageProfileException) ex).getStatus()).isEqualTo(HttpStatus.UNPROCESSABLE_ENTITY);
                    assertThat(((FanpageProfileException) ex).getCode()).isEqualTo("VALIDATION_ERROR");
                });

        // OFFER missing endAt when publishNow=true -> 422 VALIDATION_ERROR
        assertThatThrownBy(() -> service.createPromotion("fp-1", """
                {"type":"OFFER","title":"Deal","summary":"Desc","discountLabel":"Giam 20%","publishNow":true}
                """, null))
                .isInstanceOf(FanpageProfileException.class)
                .satisfies(ex -> {
                    assertThat(((FanpageProfileException) ex).getStatus()).isEqualTo(HttpStatus.UNPROCESSABLE_ENTITY);
                    assertThat(((FanpageProfileException) ex).getCode()).isEqualTo("VALIDATION_ERROR");
                });

        // PROMOTION with voucherCode or eventStartAt -> 422 VALIDATION_ERROR
        assertThatThrownBy(() -> service.createPromotion("fp-1", """
                {"type":"PROMOTION","title":"Promo","summary":"Desc","voucherCode":"SALE20"}
                """, null))
                .isInstanceOf(FanpageProfileException.class)
                .satisfies(ex -> {
                    assertThat(((FanpageProfileException) ex).getStatus()).isEqualTo(HttpStatus.UNPROCESSABLE_ENTITY);
                    assertThat(((FanpageProfileException) ex).getCode()).isEqualTo("VALIDATION_ERROR");
                });
        assertThatThrownBy(() -> service.createPromotion("fp-1", """
                {"type":"PROMOTION","title":"Promo","summary":"Desc","eventStartAt":"2026-12-03T10:00:00Z"}
                """, null))
                .isInstanceOf(FanpageProfileException.class)
                .satisfies(ex -> {
                    assertThat(((FanpageProfileException) ex).getStatus()).isEqualTo(HttpStatus.UNPROCESSABLE_ENTITY);
                    assertThat(((FanpageProfileException) ex).getCode()).isEqualTo("VALIDATION_ERROR");
                });

        // EVENT with eventEndAt <= eventStartAt, profanity, unsafe ctaUrl -> 422 VALIDATION_ERROR
        assertThatThrownBy(() -> service.createPromotion("fp-1", """
                {"type":"EVENT","title":"Workshop","summary":"Desc","eventStartAt":"2026-12-05T10:00:00Z","eventEndAt":"2026-12-05T09:00:00Z"}
                """, null))
                .isInstanceOf(FanpageProfileException.class)
                .satisfies(ex -> {
                    assertThat(((FanpageProfileException) ex).getStatus()).isEqualTo(HttpStatus.UNPROCESSABLE_ENTITY);
                    assertThat(((FanpageProfileException) ex).getCode()).isEqualTo("VALIDATION_ERROR");
                });
        assertThatThrownBy(() -> service.createPromotion("fp-1", """
                {"type":"PROMOTION","title":"fuck this","summary":"Desc"}
                """, null))
                .isInstanceOf(FanpageProfileException.class)
                .satisfies(ex -> {
                    assertThat(((FanpageProfileException) ex).getStatus()).isEqualTo(HttpStatus.UNPROCESSABLE_ENTITY);
                    assertThat(((FanpageProfileException) ex).getCode()).isEqualTo("VALIDATION_ERROR");
                });
        assertThatThrownBy(() -> service.createPromotion("fp-1", """
                {"type":"PROMOTION","title":"Clean","summary":"Desc","ctaUrl":"javascript:alert(1)"}
                """, null))
                .isInstanceOf(FanpageProfileException.class)
                .satisfies(ex -> {
                    assertThat(((FanpageProfileException) ex).getStatus()).isEqualTo(HttpStatus.UNPROCESSABLE_ENTITY);
                    assertThat(((FanpageProfileException) ex).getCode()).isEqualTo("VALIDATION_ERROR");
                });

        // Non-image media -> 422 INVALID_MEDIA
        assertThatThrownBy(() -> service.createPromotion("fp-1", """
                {"type":"PROMOTION","title":"Clean","summary":"Desc","mediaIds":["vid-1"]}
                """, null))
                .isInstanceOf(FanpageProfileException.class)
                .satisfies(ex -> {
                    assertThat(((FanpageProfileException) ex).getStatus()).isEqualTo(HttpStatus.UNPROCESSABLE_ENTITY);
                    assertThat(((FanpageProfileException) ex).getCode()).isEqualTo("INVALID_MEDIA");
                });

        // Idempotency replay & conflict
        String offerJson = """
                {
                  "type": "OFFER",
                  "title": "Happy Hour",
                  "summary": "Buy 1 get 1",
                  "discountLabel": "Mua 1 tang 1",
                  "voucherCode": "BOGO_1",
                  "mediaIds": ["img-1"],
                  "endAt": "2026-12-10T10:00:00Z",
                  "publishNow": false
                }
                """;
        FanpagePromotionResponse first = service.createPromotion("fp-1", offerJson, "idem-1");
        FanpagePromotionResponse replay = service.createPromotion("fp-1", offerJson, "idem-1");
        assertThat(replay.id()).isEqualTo(first.id());
        assertThat(first.status()).isEqualTo(PromotionStatus.DRAFT);
        assertThat(first.audience()).isEqualTo(PromotionAudience.PUBLIC);
        verify(promoRepo, times(1)).save(any(FanpagePromotion.class));

        String differentOfferJson = """
                {
                  "type": "OFFER",
                  "title": "Changed Title",
                  "summary": "Buy 1 get 1",
                  "discountLabel": "Mua 1 tang 1",
                  "endAt": "2026-12-10T10:00:00Z"
                }
                """;
        assertThatThrownBy(() -> service.createPromotion("fp-1", differentOfferJson, "idem-1"))
                .isInstanceOf(FanpageProfileException.class)
                .satisfies(ex -> {
                    assertThat(((FanpageProfileException) ex).getStatus()).isEqualTo(HttpStatus.CONFLICT);
                    assertThat(((FanpageProfileException) ex).getCode()).isEqualTo("IDEMPOTENCY_KEY_REUSED");
                });
    }

    @Test
    void updateAndTransition_blocksClosedPlaceAndModerationResurrection() {
        CurrentUserContext.setForTests("editor-1", List.of("USER"));

        // PERMANENTLY_CLOSED / RELOCATED -> 409 PLACE_CLOSED
        when(placeClient.getPlace("place-1")).thenReturn(
                ApiResponse.success(new PlaceClient.PlaceDto("place-1", "Cafe Sai Gon", "cat", "PERMANENTLY_CLOSED")));
        assertThatThrownBy(() -> service.createPromotion("fp-1", """
                {"type":"PROMOTION","title":"Reopen","summary":"Notice"}
                """, null))
                .isInstanceOf(FanpageProfileException.class)
                .satisfies(ex -> {
                    assertThat(((FanpageProfileException) ex).getStatus()).isEqualTo(HttpStatus.CONFLICT);
                    assertThat(((FanpageProfileException) ex).getCode()).isEqualTo("PLACE_CLOSED");
                });

        when(placeClient.getPlace("place-1")).thenReturn(
                ApiResponse.success(new PlaceClient.PlaceDto("place-1", "Cafe Sai Gon", "cat", "RELOCATED")));
        assertThatThrownBy(() -> service.createPromotion("fp-1", """
                {"type":"PROMOTION","title":"Relocated","summary":"Notice"}
                """, null))
                .isInstanceOf(FanpageProfileException.class)
                .satisfies(ex -> {
                    assertThat(((FanpageProfileException) ex).getStatus()).isEqualTo(HttpStatus.CONFLICT);
                    assertThat(((FanpageProfileException) ex).getCode()).isEqualTo("PLACE_CLOSED");
                });

        // Place service unavailable -> 503 SERVICE_UNAVAILABLE
        Request feignReq = Request.create(Request.HttpMethod.GET, "http://post/api/places/place-1", Map.of(), null, StandardCharsets.UTF_8, null);
        when(placeClient.getPlace("place-1")).thenThrow(
                new FeignException.InternalServerError("500", feignReq, null, null));
        assertThatThrownBy(() -> service.createPromotion("fp-1", """
                {"type":"PROMOTION","title":"Wait","summary":"Notice"}
                """, null))
                .isInstanceOf(FanpageProfileException.class)
                .satisfies(ex -> {
                    assertThat(((FanpageProfileException) ex).getStatus()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
                    assertThat(((FanpageProfileException) ex).getCode()).isEqualTo("SERVICE_UNAVAILABLE");
                });

        // TEMPORARILY_CLOSED -> allows PROMOTION and EVENT creation/publish
        doReturn(ApiResponse.success(new PlaceClient.PlaceDto("place-1", "Cafe Sai Gon", "cat", "TEMPORARILY_CLOSED")))
                .when(placeClient).getPlace("place-1");
        FanpagePromotionResponse tempNotice = service.createPromotion("fp-1", """
                {"type":"PROMOTION","title":"Renovation Notice","summary":"Reopening soon","publishNow":true}
                """, null);
        assertThat(tempNotice.status()).isEqualTo(PromotionStatus.ACTIVE);

        FanpagePromotionResponse futureEvent = service.createPromotion("fp-1", """
                {
                  "type": "EVENT",
                  "title": "Acoustic Night",
                  "summary": "Live music",
                  "startAt": "2026-12-04T10:00:00Z",
                  "eventStartAt": "2026-12-05T19:00:00Z",
                  "eventEndAt": "2026-12-05T22:00:00Z"
                }
                """, null);
        assertThat(futureEvent.status()).isEqualTo(PromotionStatus.DRAFT);

        // PUBLISH -> SCHEDULED when startAt > now
        FanpagePromotionResponse scheduled = service.transitionStatus("fp-1", futureEvent.id(),
                new PromotionStatusActionRequest(PromotionStatusAction.PUBLISH));
        assertThat(scheduled.status()).isEqualTo(PromotionStatus.SCHEDULED);
        assertThat(scheduled.endAt()).isEqualTo(Instant.parse("2026-12-05T22:00:00Z"));

        // PAUSE -> PAUSED
        FanpagePromotionResponse paused = service.transitionStatus("fp-1", scheduled.id(),
                new PromotionStatusActionRequest(PromotionStatusAction.PAUSE));
        assertThat(paused.status()).isEqualTo(PromotionStatus.PAUSED);

        // RESUME when endAt <= now -> 409 PROMOTION_EXPIRED
        FanpagePromotion expiredPaused = FanpagePromotion.builder()
                .id("promo-expired").fanpageId("fp-1").placeId("place-1")
                .type(PromotionType.OFFER).title("Old").summary("Expired")
                .status(PromotionStatus.PAUSED)
                .startAt(NOW.minusSeconds(7200)).endAt(NOW.minusSeconds(60))
                .discountLabel("10%")
                .createdBy("owner-1").updatedBy("owner-1")
                .createdAt(NOW.minusSeconds(7200)).updatedAt(NOW.minusSeconds(3600))
                .build();
        promotions.put("promo-expired", expiredPaused);
        assertThatThrownBy(() -> service.transitionStatus("fp-1", "promo-expired",
                new PromotionStatusActionRequest(PromotionStatusAction.RESUME)))
                .isInstanceOf(FanpageProfileException.class)
                .satisfies(ex -> {
                    assertThat(((FanpageProfileException) ex).getStatus()).isEqualTo(HttpStatus.CONFLICT);
                    assertThat(((FanpageProfileException) ex).getCode()).isEqualTo("PROMOTION_EXPIRED");
                });

        // deleteDraft deletes DRAFT and throws 409 INVALID_PROMOTION_STATE for ACTIVE
        FanpagePromotionResponse draftToDelete = service.createPromotion("fp-1", """
                {"type":"PROMOTION","title":"Draft","summary":"Temp"}
                """, null);
        service.deleteDraft("fp-1", draftToDelete.id());
        verify(promoRepo).delete(any(FanpagePromotion.class));

        assertThatThrownBy(() -> service.deleteDraft("fp-1", tempNotice.id()))
                .isInstanceOf(FanpageProfileException.class)
                .satisfies(ex -> {
                    assertThat(((FanpageProfileException) ex).getStatus()).isEqualTo(HttpStatus.CONFLICT);
                    assertThat(((FanpageProfileException) ex).getCode()).isEqualTo("INVALID_PROMOTION_STATE");
                });

        // END -> ENDED
        FanpagePromotionResponse ended = service.transitionStatus("fp-1", scheduled.id(),
                new PromotionStatusActionRequest(PromotionStatusAction.END));
        assertThat(ended.status()).isEqualTo(PromotionStatus.ENDED);

        // removeForModeration -> REMOVED; update & transition blocked with 409 PROMOTION_MODERATION_REMOVED
        service.removeForModeration(tempNotice.id(), "SPAM");
        verify(kafkaTemplate).send(eq(KafkaTopics.PAGE), argThat(ev ->
                ev instanceof PageEvent pe
                        && "fp-1".equals(pe.pageId())
                        && "SYSTEM_MODERATION".equals(pe.actorId())
                        && "PROMOTION_REMOVED".equals(pe.type())));
        assertThat(promotions.get(tempNotice.id()).getStatus()).isEqualTo(PromotionStatus.REMOVED);
        assertThat(promotions.get(tempNotice.id()).getModerationReason()).isEqualTo("SPAM");

        assertThatThrownBy(() -> service.updatePromotion("fp-1", tempNotice.id(), """
                {"title":"Trying to edit"}
                """))
                .isInstanceOf(FanpageProfileException.class)
                .satisfies(ex -> {
                    assertThat(((FanpageProfileException) ex).getStatus()).isEqualTo(HttpStatus.CONFLICT);
                    assertThat(((FanpageProfileException) ex).getCode()).isEqualTo("PROMOTION_MODERATION_REMOVED");
                });

        assertThatThrownBy(() -> service.transitionStatus("fp-1", tempNotice.id(),
                new PromotionStatusActionRequest(PromotionStatusAction.RESUME)))
                .isInstanceOf(FanpageProfileException.class)
                .satisfies(ex -> {
                    assertThat(((FanpageProfileException) ex).getStatus()).isEqualTo(HttpStatus.CONFLICT);
                    assertThat(((FanpageProfileException) ex).getCode()).isEqualTo("PROMOTION_MODERATION_REMOVED");
                });
    }

    @Test
    void createPromotion_rejectsMediaWithBlankOrForeignOwnerId() {
        CurrentUserContext.setForTests("owner-1", List.of("USER"));

        when(mediaClient.get("img-null-owner")).thenReturn(
                ApiResponse.success(new FanpageMediaClient.Media("img-null-owner", null, "/api/media/img-null-owner/content/a.jpg", "image/jpeg")));
        when(mediaClient.get("img-blank-owner")).thenReturn(
                ApiResponse.success(new FanpageMediaClient.Media("img-blank-owner", "   ", "/api/media/img-blank-owner/content/b.jpg", "image/jpeg")));
        when(mediaClient.get("img-foreign-owner")).thenReturn(
                ApiResponse.success(new FanpageMediaClient.Media("img-foreign-owner", "stranger-1", "/api/media/img-foreign-owner/content/c.jpg", "image/jpeg")));

        for (String badMediaId : List.of("img-null-owner", "img-blank-owner", "img-foreign-owner")) {
            assertThatThrownBy(() -> service.createPromotion("fp-1", """
                    {"type":"PROMOTION","title":"Banner","summary":"Desc","mediaIds":["%s"]}
                    """.formatted(badMediaId), null))
                    .isInstanceOf(FanpageProfileException.class)
                    .satisfies(ex -> {
                        FanpageProfileException fex = (FanpageProfileException) ex;
                        assertThat(fex.getStatus()).isEqualTo(HttpStatus.FORBIDDEN);
                        assertThat(fex.getCode()).isEqualTo("PERMISSION_DENIED");
                    });
        }
    }

    @Test
    void managePromotion_allowsFanpageAdminRoleWhileBlockingNonMember() {
        CurrentUserContext.setForTests("admin-1", List.of("USER"));

        FanpagePromotionResponse created = service.createPromotion("fp-1", """
                {
                  "type": "OFFER",
                  "title": "Admin Deal",
                  "summary": "Created by fanpage admin",
                  "discountLabel": "15% OFF",
                  "mediaIds": ["img-1"],
                  "publishNow": false
                }
                """, null);
        assertThat(created.status()).isEqualTo(PromotionStatus.DRAFT);
        assertThat(created.createdBy()).isEqualTo("admin-1");
        assertThat(created.media()).hasSize(1);

        FanpagePromotionResponse updated = service.updatePromotion("fp-1", created.id(), """
                {
                  "title": "Admin Deal Updated",
                  "endAt": "2026-12-12T10:00:00Z"
                }
                """);
        assertThat(updated.title()).isEqualTo("Admin Deal Updated");
        assertThat(updated.updatedBy()).isEqualTo("admin-1");

        FanpagePromotionResponse published = service.transitionStatus("fp-1", created.id(),
                new PromotionStatusActionRequest(PromotionStatusAction.PUBLISH));
        assertThat(published.status()).isEqualTo(PromotionStatus.ACTIVE);

        FanpagePromotionResponse adminDraft = service.createPromotion("fp-1", """
                {"type":"PROMOTION","title":"Admin Draft","summary":"Temp"}
                """, null);

        // Non-member cannot update, transition, or delete promotions
        CurrentUserContext.setForTests("stranger-1", List.of("USER"));
        assertThatThrownBy(() -> service.updatePromotion("fp-1", created.id(), """
                {"title":"Hijacked"}
                """))
                .isInstanceOf(FanpageProfileException.class)
                .satisfies(ex -> {
                    assertThat(((FanpageProfileException) ex).getStatus()).isEqualTo(HttpStatus.FORBIDDEN);
                    assertThat(((FanpageProfileException) ex).getCode()).isEqualTo("PERMISSION_DENIED");
                });
        assertThatThrownBy(() -> service.transitionStatus("fp-1", created.id(),
                new PromotionStatusActionRequest(PromotionStatusAction.PAUSE)))
                .isInstanceOf(FanpageProfileException.class)
                .satisfies(ex -> {
                    assertThat(((FanpageProfileException) ex).getStatus()).isEqualTo(HttpStatus.FORBIDDEN);
                    assertThat(((FanpageProfileException) ex).getCode()).isEqualTo("PERMISSION_DENIED");
                });
        assertThatThrownBy(() -> service.deleteDraft("fp-1", adminDraft.id()))
                .isInstanceOf(FanpageProfileException.class)
                .satisfies(ex -> {
                    assertThat(((FanpageProfileException) ex).getStatus()).isEqualTo(HttpStatus.FORBIDDEN);
                    assertThat(((FanpageProfileException) ex).getCode()).isEqualTo("PERMISSION_DENIED");
                });

        // ADMIN can delete DRAFT
        CurrentUserContext.setForTests("admin-1", List.of("USER"));
        service.deleteDraft("fp-1", adminDraft.id());
        verify(promoRepo).delete(adminDraft.id() != null
                ? argThat(p -> adminDraft.id().equals(p.getId()))
                : any(FanpagePromotion.class));
    }

    @Test
    void updatePromotion_eventEndAtPatch_syncsDefaultEndAtWhilePreservingCustomEndAt() {
        CurrentUserContext.setForTests("owner-1", List.of("USER"));

        FanpagePromotionResponse syncedEvent = service.createPromotion("fp-1", """
                {
                  "type": "EVENT",
                  "title": "Coffee Cupping",
                  "summary": "Auto-synced expiry window",
                  "eventStartAt": "2026-12-05T18:00:00Z",
                  "eventEndAt": "2026-12-05T20:00:00Z",
                  "publishNow": true
                }
                """, null);
        assertThat(syncedEvent.endAt()).isEqualTo(Instant.parse("2026-12-05T20:00:00Z"));

        FanpagePromotionResponse updatedSynced = service.updatePromotion("fp-1", syncedEvent.id(), """
                {"eventEndAt": "2026-12-06T21:00:00Z"}
                """);
        assertThat(updatedSynced.eventEndAt()).isEqualTo(Instant.parse("2026-12-06T21:00:00Z"));
        assertThat(updatedSynced.endAt()).isEqualTo(Instant.parse("2026-12-06T21:00:00Z"));

        FanpagePromotionResponse customEvent = service.createPromotion("fp-1", """
                {
                  "type": "EVENT",
                  "title": "Extended Showcase",
                  "summary": "Custom promo window",
                  "endAt": "2026-12-10T12:00:00Z",
                  "eventStartAt": "2026-12-05T18:00:00Z",
                  "eventEndAt": "2026-12-05T20:00:00Z",
                  "publishNow": true
                }
                """, null);
        FanpagePromotionResponse updatedCustom = service.updatePromotion("fp-1", customEvent.id(), """
                {"eventEndAt": "2026-12-05T22:00:00Z"}
                """);
        assertThat(updatedCustom.eventEndAt()).isEqualTo(Instant.parse("2026-12-05T22:00:00Z"));
        assertThat(updatedCustom.endAt()).isEqualTo(Instant.parse("2026-12-10T12:00:00Z"));
    }

    @Test
    void createPromotion_colleagueMediaRequiresPagePurpose_ownMediaAlwaysAllowed() {
        when(mediaClient.get("colleague-page-img")).thenReturn(ApiResponse.success(
                new FanpageMediaClient.Media("colleague-page-img", "admin-1", "/api/media/colleague-page-img/content/p.jpg", "image/jpeg", "PAGE")));
        when(mediaClient.get("colleague-chat-img")).thenReturn(ApiResponse.success(
                new FanpageMediaClient.Media("colleague-chat-img", "admin-1", "/api/media/colleague-chat-img/content/c.jpg", "image/jpeg", "CHAT")));
        when(mediaClient.get("colleague-null-purpose")).thenReturn(ApiResponse.success(
                new FanpageMediaClient.Media("colleague-null-purpose", "admin-1", "/api/media/colleague-null-purpose/content/n.jpg", "image/jpeg", null)));

        CurrentUserContext.setForTests("owner-1", List.of("USER"));

        // Colleague manager's CHAT media -> 403 FORBIDDEN
        assertThatThrownBy(() -> service.createPromotion("fp-1", """
                {
                  "type": "PROMOTION",
                  "title": "Leak Attempt",
                  "summary": "Trying to attach colleague CHAT photo",
                  "mediaIds": ["colleague-chat-img"]
                }
                """, null))
                .isInstanceOf(FanpageProfileException.class)
                .satisfies(ex -> assertThat(((FanpageProfileException) ex).getStatus()).isEqualTo(HttpStatus.FORBIDDEN));

        // Colleague manager's media with null/unknown purpose -> 403 FORBIDDEN
        assertThatThrownBy(() -> service.createPromotion("fp-1", """
                {
                  "type": "PROMOTION",
                  "title": "Null Purpose",
                  "summary": "Missing PAGE purpose",
                  "mediaIds": ["colleague-null-purpose"]
                }
                """, null))
                .isInstanceOf(FanpageProfileException.class)
                .satisfies(ex -> assertThat(((FanpageProfileException) ex).getStatus()).isEqualTo(HttpStatus.FORBIDDEN));

        // Colleague manager's PAGE-purposed media -> ALLOWED
        FanpagePromotionResponse ok = service.createPromotion("fp-1", """
                {
                  "type": "PROMOTION",
                  "title": "Shared Banner",
                  "summary": "Uploaded with PAGE purpose",
                  "mediaIds": ["colleague-page-img"]
                }
                """, null);
        assertThat(ok.media()).hasSize(1);
        assertThat(ok.media().get(0).mediaId()).isEqualTo("colleague-page-img");
    }
}
