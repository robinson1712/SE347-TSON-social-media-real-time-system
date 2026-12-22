package com.socialapp.fanpage.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.exception.GlobalExceptionHandler;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.fanpage.client.FanpageMediaClient;
import com.socialapp.fanpage.client.PlaceClient;
import com.socialapp.fanpage.controller.FanpageProfileExceptionHandler;
import com.socialapp.fanpage.controller.FanpagePromotionController;
import com.socialapp.fanpage.entity.AdminRole;
import com.socialapp.fanpage.entity.Fanpage;
import com.socialapp.fanpage.entity.FanpagePromotion;
import com.socialapp.fanpage.entity.PageAdmin;
import com.socialapp.fanpage.entity.PromotionAudience;
import com.socialapp.fanpage.entity.PromotionStatus;
import com.socialapp.fanpage.entity.PromotionType;
import com.socialapp.fanpage.repository.FanpagePromotionRepository;
import com.socialapp.fanpage.repository.FanpageRepository;
import com.socialapp.fanpage.repository.PageAdminRepository;
import com.socialapp.fanpage.verification.OfficialPlaceFanpage;
import com.socialapp.fanpage.verification.OfficialPlaceFanpageRepository;
import com.socialapp.fanpage.repository.PageFollowerRepository;
import feign.FeignException;
import feign.Request;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.orm.ObjectOptimisticLockingFailureException;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Collection;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class FanpagePromotionVisibilityAndControllerTest {

    private static final Instant NOW = Instant.parse("2026-12-02T12:00:00Z");

    private final ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
    private final Map<String, Fanpage> pages = new LinkedHashMap<>();
    private final Map<String, FanpagePromotion> promotions = new LinkedHashMap<>();

    private FanpageRepository fanpageRepo;
    private OfficialPlaceFanpageRepository officialRepo;
    private final java.util.Map<String, OfficialPlaceFanpage> grants = new java.util.LinkedHashMap<>();
    private PageAdminRepository adminRepo;
    private PageFollowerRepository followerRepo;
    private FanpagePromotionRepository promoRepo;
    private PlaceClient placeClient;
    private FanpageMediaClient mediaClient;
    private FanpagePromotionService promotionService;
    private MockMvc mvc;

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
        KafkaTemplate<String, Object> kafkaTemplate = mock(KafkaTemplate.class);

        when(fanpageRepo.findById(anyString())).thenAnswer(inv -> Optional.ofNullable(pages.get(inv.getArgument(0))));
        when(officialRepo.findById(anyString())).thenAnswer(inv -> Optional.ofNullable(grants.get(inv.<String>getArgument(0))));
        when(officialRepo.existsByFanpageId(anyString())).thenAnswer(inv -> grants.values().stream()
                .anyMatch(g -> g.getFanpageId().equals(inv.getArgument(0))));
        when(officialRepo.findByFanpageId(anyString())).thenAnswer(inv -> grants.values().stream()
                .filter(g -> g.getFanpageId().equals(inv.getArgument(0))).toList());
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
        when(promoRepo.findByFanpageIdOrderByPublishedAtDescCreatedAtDesc(anyString())).thenAnswer(inv -> {
            String fpId = inv.getArgument(0);
            return promotions.values().stream()
                    .filter(p -> fpId.equals(p.getFanpageId()))
                    .sorted(Comparator.comparing(FanpagePromotion::getPublishedAt, Comparator.nullsLast(Comparator.reverseOrder()))
                            .thenComparing(FanpagePromotion::getCreatedAt, Comparator.nullsLast(Comparator.reverseOrder())))
                    .toList();
        });
        when(promoRepo.findByPlaceIdAndStatusInOrderByPublishedAtDescCreatedAtDesc(anyString(), anyCollection()))
                .thenAnswer(inv -> {
                    String pid = inv.getArgument(0);
                    Collection<PromotionStatus> statuses = inv.getArgument(1);
                    return promotions.values().stream()
                            .filter(p -> pid.equals(p.getPlaceId()) && statuses.contains(p.getStatus()))
                            .sorted(Comparator.comparing(FanpagePromotion::getPublishedAt, Comparator.nullsLast(Comparator.reverseOrder()))
                                    .thenComparing(FanpagePromotion::getCreatedAt, Comparator.nullsLast(Comparator.reverseOrder())))
                            .toList();
                });

        pages.put("fp-1", Fanpage.builder().id("fp-1").name("Cafe Official").ownerId("mgr-1").build());
        grants.put("place-1", OfficialPlaceFanpage.builder().placeId("place-1")
                .fanpageId("fp-1").verificationId("ver-1").grantedAt(NOW).build());
        pages.put("fp-unverified", Fanpage.builder().id("fp-unverified").name("Draft Page").ownerId("mgr-u").build());

        when(adminRepo.findByPageIdAndUserId("fp-1", "mgr-1"))
                .thenReturn(Optional.of(PageAdmin.builder().pageId("fp-1").userId("mgr-1").role(AdminRole.OWNER).build()));
        when(adminRepo.findByPageIdAndUserId("fp-unverified", "mgr-u"))
                .thenReturn(Optional.of(PageAdmin.builder().pageId("fp-unverified").userId("mgr-u").role(AdminRole.OWNER).build()));
        when(followerRepo.existsByPageIdAndUserId("fp-1", "follower-1")).thenReturn(true);

        when(placeClient.getPlace("place-1")).thenReturn(
                ApiResponse.success(new PlaceClient.PlaceDto("place-1", "Cafe Official", "cat-cafe", "ACTIVE")));
        when(mediaClient.get("img-1")).thenReturn(
                ApiResponse.success(new FanpageMediaClient.Media("img-1", "mgr-1", "/api/media/img-1/content/img.png", "image/png")));

        promotionService = new FanpagePromotionService(
                fanpageRepo, officialRepo, adminRepo, followerRepo, promoRepo,
                placeClient, mediaClient, kafkaTemplate, null,
                mapper, Clock.fixed(NOW, ZoneOffset.UTC));

        mvc = MockMvcBuilders.standaloneSetup(new FanpagePromotionController(promotionService))
                .setControllerAdvice(new FanpageProfileExceptionHandler(), new GlobalExceptionHandler())
                .build();

        seedPromotions();
    }

    @AfterEach
    void tearDown() {
        CurrentUserContext.clearForTests();
    }

    private void seedPromotions() {
        promotions.put("pub-active", FanpagePromotion.builder()
                .id("pub-active").fanpageId("fp-1").placeId("place-1")
                .type(PromotionType.PROMOTION).title("Public Active").summary("Visible to all")
                .audience(PromotionAudience.PUBLIC).status(PromotionStatus.ACTIVE)
                .mediaItemsJson("[{\"mediaId\":\"img-1\",\"url\":\"/api/media/img-1/content/img.png\"}]")
                .startAt(NOW.minusSeconds(3600)).endAt(NOW.plusSeconds(3600))
                .publishedAt(NOW.minusSeconds(1800)).createdAt(NOW.minusSeconds(3600)).updatedAt(NOW.minusSeconds(1800))
                .createdBy("mgr-1").updatedBy("mgr-1").version(1L)
                .build());

        promotions.put("fol-active", FanpagePromotion.builder()
                .id("fol-active").fanpageId("fp-1").placeId("place-1")
                .type(PromotionType.OFFER).title("Followers VIP").summary("VIP discount")
                .discountLabel("Giam 30%").voucherCode("VIP30")
                .audience(PromotionAudience.FOLLOWERS_ONLY).status(PromotionStatus.ACTIVE)
                .startAt(NOW.minusSeconds(3600)).endAt(NOW.plusSeconds(3600))
                .publishedAt(NOW.minusSeconds(900)).createdAt(NOW.minusSeconds(3000)).updatedAt(NOW.minusSeconds(900))
                .createdBy("mgr-1").updatedBy("mgr-1").version(1L)
                .build());

        promotions.put("sched-future", FanpagePromotion.builder()
                .id("sched-future").fanpageId("fp-1").placeId("place-1")
                .type(PromotionType.EVENT).title("Future Event").summary("Tomorrow")
                .audience(PromotionAudience.PUBLIC).status(PromotionStatus.SCHEDULED)
                .startAt(NOW.plusSeconds(3600)).endAt(NOW.plusSeconds(7200))
                .eventStartAt(NOW.plusSeconds(3600)).eventEndAt(NOW.plusSeconds(7200))
                .publishedAt(NOW.minusSeconds(600)).createdAt(NOW.minusSeconds(1200)).updatedAt(NOW.minusSeconds(600))
                .createdBy("mgr-1").updatedBy("mgr-1").version(1L)
                .build());

        promotions.put("sched-started", FanpagePromotion.builder()
                .id("sched-started").fanpageId("fp-1").placeId("place-1")
                .type(PromotionType.PROMOTION).title("Just Started").summary("Clock passed startAt")
                .audience(PromotionAudience.PUBLIC).status(PromotionStatus.SCHEDULED)
                .startAt(NOW.minusSeconds(60)).endAt(NOW.plusSeconds(3600))
                .publishedAt(NOW.minusSeconds(500)).createdAt(NOW.minusSeconds(1000)).updatedAt(NOW.minusSeconds(500))
                .createdBy("mgr-1").updatedBy("mgr-1").version(1L)
                .build());

        promotions.put("active-expired", FanpagePromotion.builder()
                .id("active-expired").fanpageId("fp-1").placeId("place-1")
                .type(PromotionType.OFFER).title("Ended Now").summary("Clock reached endAt")
                .discountLabel("10%")
                .audience(PromotionAudience.PUBLIC).status(PromotionStatus.ACTIVE)
                .startAt(NOW.minusSeconds(7200)).endAt(NOW)
                .publishedAt(NOW.minusSeconds(7200)).createdAt(NOW.minusSeconds(7200)).updatedAt(NOW.minusSeconds(7200))
                .createdBy("mgr-1").updatedBy("mgr-1").version(1L)
                .build());

        promotions.put("draft-1", FanpagePromotion.builder()
                .id("draft-1").fanpageId("fp-1").placeId("place-1")
                .type(PromotionType.PROMOTION).title("Draft Item").summary("Unpublished")
                .audience(PromotionAudience.PUBLIC).status(PromotionStatus.DRAFT)
                .createdAt(NOW.minusSeconds(200)).updatedAt(NOW.minusSeconds(200))
                .createdBy("mgr-1").updatedBy("mgr-1").version(0L)
                .build());

        promotions.put("removed-1", FanpagePromotion.builder()
                .id("removed-1").fanpageId("fp-1").placeId("place-1")
                .type(PromotionType.PROMOTION).title("Removed Item").summary("Moderated out")
                .audience(PromotionAudience.PUBLIC).status(PromotionStatus.REMOVED)
                .moderationReason("SPAM").moderatedAt(NOW.minusSeconds(100))
                .createdAt(NOW.minusSeconds(400)).updatedAt(NOW.minusSeconds(100))
                .createdBy("mgr-1").updatedBy("mgr-1").version(2L)
                .build());
    }

    @Test
    void listByFanpage_filtersByAudienceAndRejectsNonManagerPrivateStatusFilter() throws Exception {
        // Guest gets ONLY effective ACTIVE + PUBLIC, and media /api/media/* stripped + null createdBy
        CurrentUserContext.clearForTests();
        mvc.perform(get("/api/pages/fp-1/promotions"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalElements").value(2))
                .andExpect(jsonPath("$.data.content[0].id").value("sched-started"))
                .andExpect(jsonPath("$.data.content[1].id").value("pub-active"))
                .andExpect(jsonPath("$.data.content[1].createdBy").doesNotExist())
                .andExpect(jsonPath("$.data.content[1].media").isEmpty());

        // Follower gets ACTIVE + (PUBLIC & FOLLOWERS_ONLY) and keeps /api/media/*
        CurrentUserContext.setForTests("follower-1", List.of("USER"));
        mvc.perform(get("/api/pages/fp-1/promotions"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalElements").value(3))
                .andExpect(jsonPath("$.data.content[0].id").value("sched-started"))
                .andExpect(jsonPath("$.data.content[1].id").value("fol-active"))
                .andExpect(jsonPath("$.data.content[2].id").value("pub-active"))
                .andExpect(jsonPath("$.data.content[2].media[0].mediaId").value("img-1"))
                .andExpect(jsonPath("$.data.content[2].createdBy").doesNotExist());

        // Non-manager passing ?status=DRAFT / PAUSED / REMOVED -> 403 PERMISSION_DENIED
        CurrentUserContext.setForTests("stranger-1", List.of("USER"));
        mvc.perform(get("/api/pages/fp-1/promotions").param("status", "DRAFT"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));
        mvc.perform(get("/api/pages/fp-1/promotions").param("status", "REMOVED"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));

        // Unverified fanpage: guest gets empty, ?status=DRAFT returns 403
        CurrentUserContext.clearForTests();
        mvc.perform(get("/api/pages/fp-unverified/promotions"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalElements").value(0));
        CurrentUserContext.setForTests("mgr-u", List.of("USER"));
        mvc.perform(get("/api/pages/fp-unverified/promotions").param("status", "DRAFT"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("FANPAGE_NOT_VERIFIED"));

        // Manager & Platform Admin see all statuses including DRAFT/REMOVED/EXPIRED with metadata
        CurrentUserContext.setForTests("mgr-1", List.of("USER"));
        mvc.perform(get("/api/pages/fp-1/promotions"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalElements").value(7));
        mvc.perform(get("/api/pages/fp-1/promotions").param("status", "EXPIRED"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalElements").value(1))
                .andExpect(jsonPath("$.data.content[0].id").value("active-expired"))
                .andExpect(jsonPath("$.data.content[0].createdBy").value("mgr-1"));

        CurrentUserContext.setForTests("admin-1", List.of("ADMIN"));
        mvc.perform(get("/api/pages/fp-1/promotions").param("status", "REMOVED"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalElements").value(1))
                .andExpect(jsonPath("$.data.content[0].moderationReason").value("SPAM"));
    }

    @Test
    void listPlacePromotions_excludesNotStartedAndAutoExpiresAtEndAt() throws Exception {
        // Excludes sched-future (now < startAt) and active-expired (now >= endAt), includes sched-started
        CurrentUserContext.setForTests("stranger-1", List.of("USER"));
        mvc.perform(get("/api/places/place-1/promotions"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalElements").value(2))
                .andExpect(jsonPath("$.data.content[0].id").value("sched-started"))
                .andExpect(jsonPath("$.data.content[1].id").value("pub-active"));

        // Closed / relocated place -> empty PageResponse
        when(placeClient.getPlace("place-1")).thenReturn(
                ApiResponse.success(new PlaceClient.PlaceDto("place-1", "Cafe Official", "cat-cafe", "PERMANENTLY_CLOSED")));
        mvc.perform(get("/api/places/place-1/promotions"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalElements").value(0));

        // Missing Place -> 404 PLACE_NOT_FOUND
        Request req = Request.create(Request.HttpMethod.GET, "http://post/api/places/missing", Map.of(), null, StandardCharsets.UTF_8, null);
        when(placeClient.getPlace("missing")).thenThrow(new FeignException.NotFound("404", req, null, null));
        mvc.perform(get("/api/places/missing/promotions"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("PLACE_NOT_FOUND"));
    }

    @Test
    void listPlacePromotions_hidesRevokedOrUnverifiedFanpagePromotions() throws Exception {
        grants.remove("place-1");
        CurrentUserContext.setForTests("follower-1", List.of("USER"));
        mvc.perform(get("/api/places/place-1/promotions"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalElements").value(0));
    }

    @Test
    void getPromotion_deniesExistenceWith404ForUnauthorizedAudienceOrPrivateStatus() throws Exception {
        CurrentUserContext.clearForTests();
        for (String privateOrRestrictedId : List.of("fol-active", "sched-future", "active-expired", "draft-1", "removed-1")) {
            mvc.perform(get("/api/promotions/" + privateOrRestrictedId))
                    .andExpect(status().isNotFound())
                    .andExpect(jsonPath("$.code").value("PROMOTION_NOT_FOUND"));
        }

        // Stranger still gets 404 on FOLLOWERS_ONLY
        CurrentUserContext.setForTests("stranger-1", List.of("USER"));
        mvc.perform(get("/api/promotions/fol-active"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("PROMOTION_NOT_FOUND"));

        // Follower gets 200 on ACTIVE FOLLOWERS_ONLY
        CurrentUserContext.setForTests("follower-1", List.of("USER"));
        mvc.perform(get("/api/promotions/fol-active"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.voucherCode").value("VIP30"));

        // Manager & Admin get 200 on DRAFT/REMOVED
        CurrentUserContext.setForTests("mgr-1", List.of("USER"));
        mvc.perform(get("/api/promotions/draft-1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("DRAFT"));

        CurrentUserContext.setForTests("admin-1", List.of("ROLE_ADMIN"));
        mvc.perform(get("/api/promotions/removed-1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.moderationReason").value("SPAM"));
    }

    @Test
    void closedOrRelocatedPlace_hidesPromotionsFromPublicOnFanpageAndDetailWhileManagersKeepAccess() throws Exception {
        for (String closedStatus : List.of("PERMANENTLY_CLOSED", "RELOCATED")) {
            when(placeClient.getPlace("place-1")).thenReturn(
                    ApiResponse.success(new PlaceClient.PlaceDto("place-1", "Cafe Official", "cat-cafe", closedStatus)));

            // Guest & follower see empty page on listByFanpage and 404 on getPromotion
            CurrentUserContext.clearForTests();
            mvc.perform(get("/api/pages/fp-1/promotions"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.totalElements").value(0));
            mvc.perform(get("/api/promotions/pub-active"))
                    .andExpect(status().isNotFound())
                    .andExpect(jsonPath("$.code").value("PROMOTION_NOT_FOUND"));

            CurrentUserContext.setForTests("follower-1", List.of("USER"));
            mvc.perform(get("/api/pages/fp-1/promotions"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.totalElements").value(0));
            mvc.perform(get("/api/promotions/fol-active"))
                    .andExpect(status().isNotFound())
                    .andExpect(jsonPath("$.code").value("PROMOTION_NOT_FOUND"));

            // Fanpage manager & Platform Admin retain read access to historical promotions
            CurrentUserContext.setForTests("mgr-1", List.of("USER"));
            mvc.perform(get("/api/pages/fp-1/promotions"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.totalElements").value(7));
            mvc.perform(get("/api/promotions/pub-active"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.id").value("pub-active"));

            CurrentUserContext.setForTests("admin-1", List.of("ADMIN"));
            mvc.perform(get("/api/pages/fp-1/promotions"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.totalElements").value(7));
            mvc.perform(get("/api/promotions/pub-active"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.id").value("pub-active"));
        }
    }

    @Test
    void controllerCreateReplayPatchStatusAndDeleteLifecycle() throws Exception {
        CurrentUserContext.setForTests("mgr-1", List.of("USER"));

        String payload = """
                {
                  "type": "PROMOTION",
                  "title": "New Year Promo",
                  "summary": "Special launch"
                }
                """;
        mvc.perform(post("/api/pages/fp-1/promotions")
                        .header("Idempotency-Key", "ctrl-idem-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(payload))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.data.status").value("DRAFT"));

        // Idempotent replay returns 200 OK
        mvc.perform(post("/api/pages/fp-1/promotions")
                        .header("Idempotency-Key", "ctrl-idem-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(payload))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.title").value("New Year Promo"));

        // Patch, publish, and fail delete on published item
        mvc.perform(patch("/api/pages/fp-1/promotions/draft-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"title\":\"Updated Draft\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.title").value("Updated Draft"));

        mvc.perform(post("/api/pages/fp-1/promotions/draft-1/status")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"action\":\"PUBLISH\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("ACTIVE"));

        mvc.perform(delete("/api/pages/fp-1/promotions/draft-1"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("INVALID_PROMOTION_STATE"));
    }

    @Test
    void optimisticLockFailure_mapsTo409AndSweepContinuesOnConcurrentUpdate() throws Exception {
        CurrentUserContext.setForTests("mgr-1", List.of("USER"));
        when(promoRepo.save(any(FanpagePromotion.class)))
                .thenThrow(new ObjectOptimisticLockingFailureException(FanpagePromotion.class, "draft-1"));

        mvc.perform(patch("/api/pages/fp-1/promotions/draft-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"title\":\"Concurrent Edit\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.success").value(false))
                .andExpect(jsonPath("$.code").value("PROMOTION_CONCURRENT_MODIFICATION"));

        // Sweep isolates optimistic lock failures per promotion and finishes remaining items
        when(promoRepo.findByStatusIn(anyCollection())).thenReturn(List.of(
                promotions.get("sched-started"),
                promotions.get("active-expired")));
        when(promoRepo.save(any(FanpagePromotion.class)))
                .thenThrow(new ObjectOptimisticLockingFailureException(FanpagePromotion.class, "sched-started"))
                .thenAnswer(inv -> inv.getArgument(0));

        int updated = promotionService.sweepClockTransitions();
        org.assertj.core.api.Assertions.assertThat(updated).isEqualTo(1);
        org.assertj.core.api.Assertions.assertThat(promotions.get("active-expired").getStatus())
                .isEqualTo(PromotionStatus.EXPIRED);
    }
}
