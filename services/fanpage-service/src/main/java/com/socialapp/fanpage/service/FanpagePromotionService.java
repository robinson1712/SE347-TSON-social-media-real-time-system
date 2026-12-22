package com.socialapp.fanpage.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.dto.PageResponse;
import com.socialapp.common.event.KafkaTopics;
import com.socialapp.common.event.PageEvent;
import com.socialapp.common.moderation.ProfanityFilter;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.fanpage.client.FanpageMediaClient;
import com.socialapp.fanpage.client.PlaceClient;
import com.socialapp.fanpage.dto.FanpageProfileImageResponse;
import com.socialapp.fanpage.dto.FanpagePromotionResponse;
import com.socialapp.fanpage.dto.PromotionStatusAction;
import com.socialapp.fanpage.dto.PromotionStatusActionRequest;
import com.socialapp.fanpage.entity.AdminRole;
import com.socialapp.fanpage.entity.Fanpage;
import com.socialapp.fanpage.entity.FanpagePromotion;
import com.socialapp.fanpage.entity.PromotionAudience;
import com.socialapp.fanpage.entity.PromotionStatus;
import com.socialapp.fanpage.entity.PromotionType;
import com.socialapp.fanpage.exception.FanpageProfileException;
import com.socialapp.fanpage.repository.FanpagePromotionRepository;
import com.socialapp.fanpage.repository.FanpageRepository;
import com.socialapp.fanpage.repository.PageAdminRepository;
import com.socialapp.fanpage.repository.PageFollowerRepository;
import com.socialapp.fanpage.verification.OfficialPlaceFanpage;
import com.socialapp.fanpage.verification.OfficialPlaceFanpageRepository;
import feign.FeignException;
import jakarta.persistence.OptimisticLockException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.http.HttpStatus;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;
import java.util.function.Supplier;
import java.util.regex.Pattern;

/**
 * Manages verified Official Fanpage promotions, offers, and events (BR-13)
 * with strict Place-scope, lifecycle, moderation, and non-contamination guards.
 */
@Service
public class FanpagePromotionService {

    private static final Logger log = LoggerFactory.getLogger(FanpagePromotionService.class);

    private static final int MAX_TITLE_CHARS = 160;
    private static final int MAX_SUMMARY_CHARS = 2000;
    private static final int MAX_CTA_LABEL_CHARS = 60;
    private static final int MAX_CTA_URL_CHARS = 500;
    private static final int MAX_OFFER_TERMS_CHARS = 1000;
    private static final int MAX_EVENT_LOCATION_CHARS = 255;
    private static final int MAX_IDEMPOTENCY_KEY_CHARS = 128;
    private static final int MAX_MEDIA_ITEMS = 5;
    private static final int MAX_REDEMPTIONS = 1_000_000;
    private static final int MAX_EVENT_CAPACITY = 100_000;

    private static final Pattern VOUCHER_PATTERN = Pattern.compile("^[A-Za-z0-9_-]{1,40}$");

    private static final Set<String> IMAGE_CONTENT_TYPES = Set.of(
            "image/jpeg", "image/png", "image/gif", "image/webp"
    );

    private static final Set<String> FORBIDDEN_FIELDS = Set.of(
            "postType", "authorScore", "communityRating", "rating", "nReview",
            "attributes", "placeAttributes", "reviews", "name", "placeName",
            "address", "location", "latitude", "longitude",
            "primaryCategoryId", "secondaryCategoryIds", "businessStatus", "recordStatus",
            "verified", "officialPlaceId", "officialVerified", "ownerId"
    );

    private static final Set<String> CREATE_ALLOWED_FIELDS = Set.of(
            "placeId", "type", "title", "summary", "audience", "mediaIds",
            "startAt", "endAt", "ctaLabel", "ctaUrl",
            "discountLabel", "voucherCode", "offerTerms", "maxRedemptions",
            "eventStartAt", "eventEndAt", "eventLocationNote", "eventCapacity",
            "publishNow"
    );

    private static final Set<String> UPDATE_ALLOWED_FIELDS = Set.of(
            "placeId", "type", "title", "summary", "audience", "mediaIds",
            "startAt", "endAt", "ctaLabel", "ctaUrl",
            "discountLabel", "voucherCode", "offerTerms", "maxRedemptions",
            "eventStartAt", "eventEndAt", "eventLocationNote", "eventCapacity"
    );

    private final FanpageRepository fanpageRepository;
    private final OfficialPlaceFanpageRepository officialPlaces;
    private final PageAdminRepository pageAdminRepository;
    private final PageFollowerRepository pageFollowerRepository;
    private final FanpagePromotionRepository promotionRepository;
    private final PlaceClient placeClient;
    private final FanpageMediaClient mediaClient;
    private final KafkaTemplate<String, Object> kafkaTemplate;
    private final PlatformTransactionManager transactionManager;
    private final ObjectMapper objectMapper;
    private final ObjectMapper canonicalMapper;
    private final Clock clock;

    public record CreateResult(FanpagePromotionResponse response, boolean replayed) {}

    @Autowired
    public FanpagePromotionService(
            FanpageRepository fanpageRepository,
            OfficialPlaceFanpageRepository officialPlaces,
            PageAdminRepository pageAdminRepository,
            PageFollowerRepository pageFollowerRepository,
            FanpagePromotionRepository promotionRepository,
            PlaceClient placeClient,
            FanpageMediaClient mediaClient,
            KafkaTemplate<String, Object> kafkaTemplate,
            PlatformTransactionManager transactionManager,
            ObjectMapper objectMapper) {
        this(fanpageRepository, officialPlaces, pageAdminRepository, pageFollowerRepository, promotionRepository,
                placeClient, mediaClient, kafkaTemplate, transactionManager, objectMapper, Clock.systemUTC());
    }

    public FanpagePromotionService(
            FanpageRepository fanpageRepository,
            OfficialPlaceFanpageRepository officialPlaces,
            PageAdminRepository pageAdminRepository,
            PageFollowerRepository pageFollowerRepository,
            FanpagePromotionRepository promotionRepository,
            PlaceClient placeClient,
            FanpageMediaClient mediaClient,
            KafkaTemplate<String, Object> kafkaTemplate,
            PlatformTransactionManager transactionManager,
            ObjectMapper objectMapper,
            Clock clock) {
        this.fanpageRepository = fanpageRepository;
        this.officialPlaces = officialPlaces;
        this.pageAdminRepository = pageAdminRepository;
        this.pageFollowerRepository = pageFollowerRepository;
        this.promotionRepository = promotionRepository;
        this.placeClient = placeClient;
        this.mediaClient = mediaClient;
        this.kafkaTemplate = kafkaTemplate;
        this.transactionManager = transactionManager;
        this.objectMapper = objectMapper;
        this.canonicalMapper = objectMapper.copy().configure(SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS, true);
        this.clock = clock;
    }

    public FanpagePromotionResponse createPromotion(String fanpageId, String rawBody, String idempotencyKey) {
        return createPromotionWithStatus(fanpageId, rawBody, idempotencyKey).response();
    }

    public CreateResult createPromotionWithStatus(String fanpageId, String rawBody, String idempotencyKey) {
        String actor = requireAuthenticatedUserId();
        Fanpage fanpage = loadManagedVerifiedFanpage(fanpageId, actor);
        JsonNode body = parseJsonObject(rawBody);
        validateAllowedKeys(body, CREATE_ALLOWED_FIELDS);
        String placeId = resolveCreatePlaceId(fanpageId, body);

        String normalizedIdempotencyKey = normalizeIdempotencyKey(idempotencyKey);
        String requestHash = normalizedIdempotencyKey != null ? computeCanonicalHash(body) : null;
        Instant now = clock.instant();

        if (normalizedIdempotencyKey != null) {
            var existingOpt = promotionRepository.findByFanpageIdAndIdempotencyKey(fanpageId, normalizedIdempotencyKey);
            if (existingOpt.isPresent()) {
                FanpagePromotion existing = existingOpt.get();
                if (!Objects.equals(existing.getRequestHash(), requestHash)) {
                    throw new FanpageProfileException(
                            HttpStatus.CONFLICT, "IDEMPOTENCY_KEY_REUSED",
                            "Idempotency-Key was already used with a different request payload");
                }
                return new CreateResult(toResponse(existing, fanpage.getName(), now, true, true), true);
            }
        }

        requireOpenPlace(placeId);

        PromotionType type = parseEnum(body.get("type"), PromotionType.class, "type", true);
        String title = parseRequiredText(body.get("title"), "title", MAX_TITLE_CHARS);
        String summary = parseRequiredText(body.get("summary"), "summary", MAX_SUMMARY_CHARS);
        PromotionAudience audience = body.has("audience") && !body.get("audience").isNull()
                ? parseEnum(body.get("audience"), PromotionAudience.class, "audience", true)
                : PromotionAudience.PUBLIC;
        String ctaLabel = parseOptionalText(body.get("ctaLabel"), "ctaLabel", MAX_CTA_LABEL_CHARS);
        String ctaUrl = parseCtaUrl(body.get("ctaUrl"));
        Instant startAt = parseOptionalInstant(body.get("startAt"), "startAt");
        Instant endAt = parseOptionalInstant(body.get("endAt"), "endAt");
        boolean publishNow = parseBoolean(body.get("publishNow"), "publishNow", false);

        List<FanpageProfileImageResponse> media = body.has("mediaIds") && !body.get("mediaIds").isNull()
                ? parseAndVerifyMediaIds(body.get("mediaIds"), fanpageId, actor, Map.of())
                : List.of();

        FanpagePromotion promo = FanpagePromotion.builder()
                .id(UUID.randomUUID().toString())
                .fanpageId(fanpageId)
                .placeId(placeId)
                .type(type)
                .title(title)
                .summary(summary)
                .audience(audience)
                .status(PromotionStatus.DRAFT)
                .mediaItemsJson(toJson(media))
                .startAt(startAt)
                .endAt(endAt)
                .ctaLabel(ctaLabel)
                .ctaUrl(ctaUrl)
                .idempotencyKey(normalizedIdempotencyKey)
                .requestHash(requestHash)
                .createdBy(actor)
                .updatedBy(actor)
                .createdAt(now)
                .updatedAt(now)
                .build();

        applyTypeFieldsFromJson(promo, body, true);
        validateWindowAndTypeConsistency(promo, publishNow, now);

        if (publishNow) {
            applyPublishState(promo, now);
        }

        FanpagePromotion saved = executeInTransaction(() -> {
            loadManagedVerifiedFanpage(fanpageId, actor);
            requireOfficialOf(fanpageId, placeId);
            if (normalizedIdempotencyKey != null) {
                var race = promotionRepository.findByFanpageIdAndIdempotencyKey(fanpageId, normalizedIdempotencyKey);
                if (race.isPresent()) {
                    if (!Objects.equals(race.get().getRequestHash(), requestHash)) {
                        throw new FanpageProfileException(
                                HttpStatus.CONFLICT, "IDEMPOTENCY_KEY_REUSED",
                                "Idempotency-Key was already used with a different request payload");
                    }
                    return race.get();
                }
            }
            return promotionRepository.save(promo);
        });

        boolean replayed = normalizedIdempotencyKey != null && !saved.getId().equals(promo.getId());
        if (!replayed) {
            publishPageEvent(fanpageId, actor, publishNow ? "PROMOTION_PUBLISHED" : "PROMOTION_CREATED", now);
        }
        return new CreateResult(toResponse(saved, fanpage.getName(), now, true, true), replayed);
    }

    public FanpagePromotionResponse updatePromotion(String fanpageId, String promotionId, String rawBody) {
        String actor = requireAuthenticatedUserId();
        Fanpage fanpage = loadManagedVerifiedFanpage(fanpageId, actor);
        JsonNode body = parseJsonObject(rawBody);
        validateAllowedKeys(body, UPDATE_ALLOWED_FIELDS);

        Instant now = clock.instant();
        FanpagePromotion existing = loadOwnedPromotion(fanpageId, promotionId);
        validatePlaceScope(body, existing.getPlaceId());
        PromotionStatus effective = existing.effectiveStatus(now);
        rejectModerationRemoved(effective);
        if (effective == PromotionStatus.ENDED || effective == PromotionStatus.EXPIRED) {
            throw new FanpageProfileException(
                    HttpStatus.CONFLICT, "INVALID_PROMOTION_STATE",
                    "Cannot edit an ended or expired promotion");
        }

        if (body.has("type") && !body.get("type").isNull()) {
            PromotionType requestedType = parseEnum(body.get("type"), PromotionType.class, "type", true);
            if (requestedType != existing.getType()) {
                throw new FanpageProfileException(
                        HttpStatus.UNPROCESSABLE_ENTITY, "VALIDATION_ERROR",
                        "Promotion type cannot be changed after creation");
            }
        }

        requireOfficialOf(fanpageId, existing.getPlaceId());
        requireOpenPlace(existing.getPlaceId());

        if (body.has("title")) {
            existing.setTitle(parseRequiredText(body.get("title"), "title", MAX_TITLE_CHARS));
        }
        if (body.has("summary")) {
            existing.setSummary(parseRequiredText(body.get("summary"), "summary", MAX_SUMMARY_CHARS));
        }
        if (body.has("audience")) {
            existing.setAudience(parseEnum(body.get("audience"), PromotionAudience.class, "audience", true));
        }
        if (body.has("ctaLabel")) {
            existing.setCtaLabel(parseOptionalText(body.get("ctaLabel"), "ctaLabel", MAX_CTA_LABEL_CHARS));
        }
        if (body.has("ctaUrl")) {
            existing.setCtaUrl(parseCtaUrl(body.get("ctaUrl")));
        }
        Instant previousEventEndAt = existing.getEventEndAt();
        if (body.has("startAt")) {
            existing.setStartAt(parseOptionalInstant(body.get("startAt"), "startAt"));
        }
        if (body.has("endAt")) {
            existing.setEndAt(parseOptionalInstant(body.get("endAt"), "endAt"));
        }
        if (body.has("mediaIds")) {
            Map<String, String> cached = loadExistingMediaMap(existing);
            List<FanpageProfileImageResponse> media = body.get("mediaIds").isNull()
                    ? List.of()
                    : parseAndVerifyMediaIds(body.get("mediaIds"), fanpageId, actor, cached);
            existing.setMediaItemsJson(toJson(media));
        }

        applyTypeFieldsFromJson(existing, body, false);
        if (existing.getType() == PromotionType.EVENT
                && body.has("eventEndAt")
                && !body.has("endAt")
                && (existing.getEndAt() == null || existing.getEndAt().equals(previousEventEndAt))) {
            existing.setEndAt(existing.getEventEndAt());
        }

        boolean activeOrScheduled = effective == PromotionStatus.ACTIVE || effective == PromotionStatus.SCHEDULED;
        validateWindowAndTypeConsistency(existing, activeOrScheduled, now);
        if (activeOrScheduled) {
            applyPublishState(existing, now);
        }

        existing.setUpdatedBy(actor);
        existing.setUpdatedAt(now);

        FanpagePromotion saved = executeInTransaction(() -> promotionRepository.save(existing));
        publishPageEvent(fanpageId, actor, "PROMOTION_UPDATED", now);
        return toResponse(saved, fanpage.getName(), now, true, true);
    }

    public FanpagePromotionResponse transitionStatus(
            String fanpageId,
            String promotionId,
            PromotionStatusActionRequest request) {
        String actor = requireAuthenticatedUserId();
        Fanpage fanpage = loadManagedVerifiedFanpage(fanpageId, actor);
        if (request == null || request.action() == null) {
            throw new FanpageProfileException(
                    HttpStatus.BAD_REQUEST, "INVALID_REQUEST", "Status transition action is required");
        }

        Instant now = clock.instant();
        FanpagePromotion promo = loadOwnedPromotion(fanpageId, promotionId);
        PromotionStatus effective = promo.effectiveStatus(now);
        rejectModerationRemoved(effective);

        PromotionStatusAction action = request.action();
        switch (action) {
            case PUBLISH -> {
                requireOfficialOf(fanpageId, promo.getPlaceId());
                requireOpenPlace(promo.getPlaceId());
                if (effective != PromotionStatus.DRAFT) {
                    throw new FanpageProfileException(
                            HttpStatus.CONFLICT, "INVALID_PROMOTION_STATE",
                            "Only DRAFT promotions can be published");
                }
                validateWindowAndTypeConsistency(promo, true, now);
                applyPublishState(promo, now);
            }
            case PAUSE -> {
                if (effective != PromotionStatus.ACTIVE && effective != PromotionStatus.SCHEDULED) {
                    throw new FanpageProfileException(
                            HttpStatus.CONFLICT, "INVALID_PROMOTION_STATE",
                            "Only ACTIVE or SCHEDULED promotions can be paused");
                }
                promo.setStatus(PromotionStatus.PAUSED);
            }
            case RESUME -> {
                requireOfficialOf(fanpageId, promo.getPlaceId());
                requireOpenPlace(promo.getPlaceId());
                if (effective != PromotionStatus.PAUSED) {
                    throw new FanpageProfileException(
                            HttpStatus.CONFLICT, "INVALID_PROMOTION_STATE",
                            "Only PAUSED promotions can be resumed");
                }
                if (promo.getEndAt() != null && !promo.getEndAt().isAfter(now)) {
                    throw new FanpageProfileException(
                            HttpStatus.CONFLICT, "PROMOTION_EXPIRED",
                            "Cannot resume an expired promotion; update endAt into the future first");
                }
                validateWindowAndTypeConsistency(promo, true, now);
                applyPublishState(promo, now);
            }
            case END -> {
                if (effective != PromotionStatus.DRAFT
                        && effective != PromotionStatus.SCHEDULED
                        && effective != PromotionStatus.ACTIVE
                        && effective != PromotionStatus.PAUSED) {
                    throw new FanpageProfileException(
                            HttpStatus.CONFLICT, "INVALID_PROMOTION_STATE",
                            "Promotion is already ended or expired");
                }
                promo.setStatus(PromotionStatus.ENDED);
            }
        }

        promo.setUpdatedBy(actor);
        promo.setUpdatedAt(now);
        FanpagePromotion saved = executeInTransaction(() -> promotionRepository.save(promo));
        publishPageEvent(fanpageId, actor, "PROMOTION_" + action.name(), now);
        return toResponse(saved, fanpage.getName(), now, true, true);
    }

    public void deleteDraft(String fanpageId, String promotionId) {
        String actor = requireAuthenticatedUserId();
        loadManagedVerifiedFanpage(fanpageId, actor);
        FanpagePromotion promo = loadOwnedPromotion(fanpageId, promotionId);
        PromotionStatus effective = promo.effectiveStatus(clock.instant());
        if (effective != PromotionStatus.DRAFT) {
            throw new FanpageProfileException(
                    HttpStatus.CONFLICT, "INVALID_PROMOTION_STATE",
                    "Only DRAFT promotions may be deleted; use END to close published promotions");
        }
        executeInTransaction(() -> {
            promotionRepository.delete(promo);
            return null;
        });
    }

    @Transactional
    public void removeForModeration(String promotionId, String reason) {
        if (blank(promotionId)) {
            return;
        }
        promotionRepository.findById(promotionId.trim()).ifPresent(promo -> {
            if (promo.getStatus() == PromotionStatus.REMOVED) {
                return;
            }
            Instant now = clock.instant();
            promo.setStatus(PromotionStatus.REMOVED);
            promo.setModerationReason(trimOrNull(reason));
            promo.setModeratedAt(now);
            promo.setUpdatedAt(now);
            promotionRepository.save(promo);
            publishPageEvent(promo.getFanpageId(), "SYSTEM_MODERATION", "PROMOTION_REMOVED", now);
        });
    }

    @Transactional
    public void removeAllByFanpage(String fanpageId) {
        if (blank(fanpageId)) {
            return;
        }
        promotionRepository.deleteByFanpageId(fanpageId.trim());
    }

    @Scheduled(fixedDelayString = "${fanpage.promotions.sweep-interval-ms:60000}")
    public int sweepClockTransitions() {
        Instant now = clock.instant();
        List<FanpagePromotion> candidates = promotionRepository.findByStatusIn(
                List.of(PromotionStatus.SCHEDULED, PromotionStatus.ACTIVE));
        int updated = 0;
        for (FanpagePromotion promo : candidates) {
            PromotionStatus effective = promo.effectiveStatus(now);
            if (effective != promo.getStatus()) {
                promo.setStatus(effective);
                promo.setUpdatedAt(now);
                try {
                    executeInTransaction(() -> promotionRepository.save(promo));
                    updated++;
                } catch (OptimisticLockingFailureException | OptimisticLockException ex) {
                    log.debug("Skipped concurrent promotion sweep transition for {}: {}", promo.getId(), ex.getMessage());
                }
            }
        }
        return updated;
    }

    @Transactional(readOnly = true)
    public PageResponse<FanpagePromotionResponse> listByFanpage(
            String fanpageId,
            PromotionType type,
            PromotionStatus status,
            Pageable pageable) {
        Fanpage fanpage = fanpageRepository.findById(fanpageId)
                .orElseThrow(() -> new FanpageProfileException(
                        HttpStatus.NOT_FOUND, "FANPAGE_NOT_FOUND", "Fanpage not found: " + fanpageId));

        Pageable safePageable = normalizePageable(pageable);
        String actor = trimOrNull(CurrentUserContext.getUserId());
        boolean authenticated = actor != null;
        boolean platformAdmin = isPlatformAdmin();
        boolean manager = authenticated && isPageManager(fanpageId, actor);
        boolean privileged = manager || platformAdmin;

        if (!privileged && status != null && status != PromotionStatus.ACTIVE) {
            throw new FanpageProfileException(
                    HttpStatus.FORBIDDEN, "PERMISSION_DENIED",
                    "Only Fanpage managers or Platform Admins may filter non-active promotion statuses");
        }

        if (!officialPlaces.existsByFanpageId(fanpageId)) {
            if (manager) {
                throw new FanpageProfileException(
                        HttpStatus.FORBIDDEN, "FANPAGE_NOT_VERIFIED",
                        "Only verified Official Fanpages may view or manage promotions");
            }
            return emptyPage(safePageable);
        }

        boolean follower = authenticated && pageFollowerRepository.existsByPageIdAndUserId(fanpageId, actor);
        Instant now = clock.instant();
        Map<String, Boolean> publiclyVisiblePlace = new HashMap<>();

        List<FanpagePromotionResponse> filtered = promotionRepository
                .findByFanpageIdOrderByPublishedAtDescCreatedAtDesc(fanpageId)
                .stream()
                .filter(promo -> privileged || publiclyVisiblePlace.computeIfAbsent(promo.getPlaceId(),
                        id -> isOfficialOf(fanpageId, id) && !isOfficialPlaceHiddenForPublic(id)))
                .filter(promo -> type == null || promo.getType() == type)
                .sorted(promotionOrdering())
                .map(promo -> Map.entry(promo, promo.effectiveStatus(now)))
                .filter(entry -> {
                    PromotionStatus eff = entry.getValue();
                    FanpagePromotion promo = entry.getKey();
                    if (privileged) {
                        return status == null || eff == status;
                    }
                    if (eff != PromotionStatus.ACTIVE) {
                        return false;
                    }
                    return promo.getAudience() == PromotionAudience.PUBLIC || follower;
                })
                .map(entry -> FanpagePromotionResponse.from(
                        entry.getKey(),
                        fanpage.getName(),
                        entry.getValue(),
                        decodeMedia(entry.getKey().getMediaItemsJson()),
                        privileged,
                        authenticated))
                .toList();

        return paginate(filtered, safePageable);
    }

    @Transactional(readOnly = true)
    public PageResponse<FanpagePromotionResponse> listByPlace(
            String placeId,
            PromotionType type,
            Pageable pageable) {
        Pageable safePageable = normalizePageable(pageable);
        if (blank(placeId)) {
            throw new FanpageProfileException(
                    HttpStatus.NOT_FOUND, "PLACE_NOT_FOUND", "Place not found");
        }
        String normalizedPlaceId = placeId.trim();
        PlaceClient.PlaceDto place = fetchPlaceOrThrow(normalizedPlaceId);
        if (isClosedOrRelocated(place)) {
            return emptyPage(safePageable);
        }

        var officialOpt = officialPlaces.findById(normalizedPlaceId)
                .flatMap(o -> fanpageRepository.findById(o.getFanpageId()));
        if (officialOpt.isEmpty()) {
            return emptyPage(safePageable);
        }
        Fanpage fanpage = officialOpt.get();

        String actor = trimOrNull(CurrentUserContext.getUserId());
        boolean authenticated = actor != null;
        boolean platformAdmin = isPlatformAdmin();
        boolean manager = authenticated && isPageManager(fanpage.getId(), actor);
        boolean privileged = manager || platformAdmin;
        boolean follower = authenticated && pageFollowerRepository.existsByPageIdAndUserId(fanpage.getId(), actor);
        Instant now = clock.instant();

        List<FanpagePromotionResponse> filtered = promotionRepository
                .findByPlaceIdAndStatusInOrderByPublishedAtDescCreatedAtDesc(
                        normalizedPlaceId, List.of(PromotionStatus.ACTIVE, PromotionStatus.SCHEDULED))
                .stream()
                .filter(promo -> fanpage.getId().equals(promo.getFanpageId()))
                .filter(promo -> type == null || promo.getType() == type)
                .sorted(promotionOrdering())
                .map(promo -> Map.entry(promo, promo.effectiveStatus(now)))
                .filter(entry -> entry.getValue() == PromotionStatus.ACTIVE)
                .filter(entry -> privileged
                        || entry.getKey().getAudience() == PromotionAudience.PUBLIC
                        || follower)
                .map(entry -> FanpagePromotionResponse.from(
                        entry.getKey(),
                        fanpage.getName(),
                        entry.getValue(),
                        decodeMedia(entry.getKey().getMediaItemsJson()),
                        privileged,
                        authenticated))
                .toList();

        return paginate(filtered, safePageable);
    }

    @Transactional(readOnly = true)
    public FanpagePromotionResponse getPromotion(String promotionId) {
        if (blank(promotionId)) {
            throw new FanpageProfileException(
                    HttpStatus.NOT_FOUND, "PROMOTION_NOT_FOUND", "Promotion not found");
        }
        FanpagePromotion promo = promotionRepository.findById(promotionId.trim())
                .orElseThrow(() -> new FanpageProfileException(
                        HttpStatus.NOT_FOUND, "PROMOTION_NOT_FOUND", "Promotion not found"));
        Fanpage fanpage = fanpageRepository.findById(promo.getFanpageId())
                .orElseThrow(() -> new FanpageProfileException(
                        HttpStatus.NOT_FOUND, "PROMOTION_NOT_FOUND", "Promotion not found"));

        String actor = trimOrNull(CurrentUserContext.getUserId());
        boolean authenticated = actor != null;
        boolean platformAdmin = isPlatformAdmin();
        boolean manager = authenticated && isPageManager(fanpage.getId(), actor);
        boolean privileged = manager || platformAdmin;
        Instant now = clock.instant();
        PromotionStatus effective = promo.effectiveStatus(now);

        if (!privileged) {
            if (!isOfficialOf(fanpage.getId(), promo.getPlaceId())
                    || effective != PromotionStatus.ACTIVE) {
                throw new FanpageProfileException(
                        HttpStatus.NOT_FOUND, "PROMOTION_NOT_FOUND", "Promotion not found");
            }
            if (promo.getAudience() == PromotionAudience.FOLLOWERS_ONLY) {
                boolean follower = authenticated && pageFollowerRepository.existsByPageIdAndUserId(fanpage.getId(), actor);
                if (!follower) {
                    throw new FanpageProfileException(
                            HttpStatus.NOT_FOUND, "PROMOTION_NOT_FOUND", "Promotion not found");
                }
            }
            if (isOfficialPlaceHiddenForPublic(promo.getPlaceId())) {
                throw new FanpageProfileException(
                        HttpStatus.NOT_FOUND, "PROMOTION_NOT_FOUND", "Promotion not found");
            }
        }

        return FanpagePromotionResponse.from(
                promo,
                fanpage.getName(),
                effective,
                decodeMedia(promo.getMediaItemsJson()),
                privileged,
                authenticated);
    }

    private void applyTypeFieldsFromJson(FanpagePromotion promo, JsonNode body, boolean isCreate) {
        PromotionType type = promo.getType();
        if (type == PromotionType.PROMOTION) {
            rejectCrossTypeFields(body, Set.of(
                    "discountLabel", "voucherCode", "offerTerms", "maxRedemptions",
                    "eventStartAt", "eventEndAt", "eventLocationNote", "eventCapacity"), type);
            return;
        }

        if (type == PromotionType.OFFER) {
            rejectCrossTypeFields(body, Set.of(
                    "eventStartAt", "eventEndAt", "eventLocationNote", "eventCapacity"), type);
            if (isCreate || body.has("discountLabel")) {
                promo.setDiscountLabel(parseRequiredText(body.get("discountLabel"), "discountLabel", 80));
            }
            if (body.has("voucherCode")) {
                promo.setVoucherCode(parseVoucherCode(body.get("voucherCode")));
            }
            if (body.has("offerTerms")) {
                promo.setOfferTerms(parseOptionalText(body.get("offerTerms"), "offerTerms", MAX_OFFER_TERMS_CHARS));
            }
            if (body.has("maxRedemptions")) {
                promo.setMaxRedemptions(parseOptionalPositiveInt(body.get("maxRedemptions"), "maxRedemptions", MAX_REDEMPTIONS));
            }
            return;
        }

        if (type == PromotionType.EVENT) {
            rejectCrossTypeFields(body, Set.of(
                    "discountLabel", "voucherCode", "offerTerms", "maxRedemptions"), type);
            if (isCreate || body.has("eventStartAt")) {
                promo.setEventStartAt(parseRequiredInstant(body.get("eventStartAt"), "eventStartAt"));
            }
            if (isCreate || body.has("eventEndAt")) {
                promo.setEventEndAt(parseRequiredInstant(body.get("eventEndAt"), "eventEndAt"));
            }
            if (body.has("eventLocationNote")) {
                promo.setEventLocationNote(parseOptionalText(
                        body.get("eventLocationNote"), "eventLocationNote", MAX_EVENT_LOCATION_CHARS));
            }
            if (body.has("eventCapacity")) {
                promo.setEventCapacity(parseOptionalPositiveInt(
                        body.get("eventCapacity"), "eventCapacity", MAX_EVENT_CAPACITY));
            }
        }
    }

    private void rejectCrossTypeFields(JsonNode body, Set<String> disallowed, PromotionType type) {
        for (String field : disallowed) {
            if (body.has(field) && !body.get(field).isNull()) {
                throw new FanpageProfileException(
                        HttpStatus.UNPROCESSABLE_ENTITY, "VALIDATION_ERROR",
                        "Field '" + field + "' is not allowed for promotion type " + type);
            }
        }
    }

    private void validateWindowAndTypeConsistency(FanpagePromotion promo, boolean publishing, Instant now) {
        if (promo.getType() == PromotionType.OFFER) {
            if (blank(promo.getDiscountLabel())) {
                throw new FanpageProfileException(
                        HttpStatus.UNPROCESSABLE_ENTITY, "VALIDATION_ERROR",
                        "discountLabel is required for OFFER promotions");
            }
            if (publishing && promo.getEndAt() == null) {
                throw new FanpageProfileException(
                        HttpStatus.UNPROCESSABLE_ENTITY, "VALIDATION_ERROR",
                        "endAt is required when publishing an OFFER promotion");
            }
        } else if (promo.getType() == PromotionType.EVENT) {
            if (promo.getEventStartAt() == null || promo.getEventEndAt() == null) {
                throw new FanpageProfileException(
                        HttpStatus.UNPROCESSABLE_ENTITY, "VALIDATION_ERROR",
                        "eventStartAt and eventEndAt are required for EVENT promotions");
            }
            if (!promo.getEventEndAt().isAfter(promo.getEventStartAt())) {
                throw new FanpageProfileException(
                        HttpStatus.UNPROCESSABLE_ENTITY, "VALIDATION_ERROR",
                        "eventEndAt must be strictly after eventStartAt");
            }
            if (publishing && promo.getEndAt() == null) {
                promo.setEndAt(promo.getEventEndAt());
            }
        }

        if (publishing && promo.getStartAt() == null) {
            promo.setStartAt(now);
        }
        if (promo.getStartAt() != null && promo.getEndAt() != null && !promo.getEndAt().isAfter(promo.getStartAt())) {
            throw new FanpageProfileException(
                    HttpStatus.UNPROCESSABLE_ENTITY, "VALIDATION_ERROR",
                    "endAt must be strictly after startAt");
        }
        if (publishing && promo.getEndAt() != null && !promo.getEndAt().isAfter(now)) {
            throw new FanpageProfileException(
                    HttpStatus.UNPROCESSABLE_ENTITY, "VALIDATION_ERROR",
                    "endAt must be in the future when publishing");
        }
    }

    private void applyPublishState(FanpagePromotion promo, Instant now) {
        if (promo.getStartAt() == null) {
            promo.setStartAt(now);
        }
        if (promo.getPublishedAt() == null) {
            promo.setPublishedAt(now);
        }
        promo.setStatus(promo.getStartAt().isAfter(now) ? PromotionStatus.SCHEDULED : PromotionStatus.ACTIVE);
    }

    private Fanpage loadManagedVerifiedFanpage(String fanpageId, String actor) {
        Fanpage fanpage = fanpageRepository.findById(fanpageId)
                .orElseThrow(() -> new FanpageProfileException(
                        HttpStatus.NOT_FOUND, "FANPAGE_NOT_FOUND", "Fanpage not found: " + fanpageId));
        if (!isPageManager(fanpageId, actor)) {
            throw new FanpageProfileException(
                    HttpStatus.FORBIDDEN, "PERMISSION_DENIED",
                    "Only Fanpage managers (OWNER, ADMIN, EDITOR) may manage promotions");
        }
        if (!officialPlaces.existsByFanpageId(fanpageId)) {
            throw new FanpageProfileException(
                    HttpStatus.FORBIDDEN, "FANPAGE_NOT_VERIFIED",
                    "Only verified Official Fanpages for a Place branch may manage promotions");
        }
        return fanpage;
    }

    /** A Fanpage may be official for several Places: use the requested one, or the only one. */
    private String resolveCreatePlaceId(String fanpageId, JsonNode body) {
        List<String> places = officialPlaces.findByFanpageId(fanpageId).stream()
                .map(OfficialPlaceFanpage::getPlaceId).toList();
        if (body.has("placeId") && !body.get("placeId").isNull()) {
            JsonNode node = body.get("placeId");
            String requested = node.isTextual() ? node.asText().trim() : null;
            if (requested == null || !places.contains(requested)) {
                throw new FanpageProfileException(
                        HttpStatus.FORBIDDEN, "PLACE_SCOPE_MISMATCH",
                        "Promotion must stay strictly scoped to a Place the Fanpage is official for");
            }
            return requested;
        }
        if (places.size() == 1) {
            return places.get(0);
        }
        throw new FanpageProfileException(
                HttpStatus.UNPROCESSABLE_ENTITY, "VALIDATION_ERROR",
                "placeId is required when the Fanpage is official for more than one Place");
    }

    private boolean isOfficialOf(String fanpageId, String placeId) {
        return !blank(placeId) && officialPlaces.findById(placeId)
                .map(o -> fanpageId.equals(o.getFanpageId())).orElse(false);
    }

    private void requireOfficialOf(String fanpageId, String placeId) {
        if (!isOfficialOf(fanpageId, placeId)) {
            throw new FanpageProfileException(
                    HttpStatus.FORBIDDEN, "FANPAGE_NOT_VERIFIED",
                    "The Fanpage is no longer the Official Fanpage of this Place");
        }
    }

    private FanpagePromotion loadOwnedPromotion(String fanpageId, String promotionId) {
        return promotionRepository.findByIdAndFanpageId(promotionId, fanpageId)
                .orElseThrow(() -> new FanpageProfileException(
                        HttpStatus.NOT_FOUND, "PROMOTION_NOT_FOUND", "Promotion not found"));
    }

    private void rejectModerationRemoved(PromotionStatus effective) {
        if (effective == PromotionStatus.REMOVED) {
            throw new FanpageProfileException(
                    HttpStatus.CONFLICT, "PROMOTION_MODERATION_REMOVED",
                    "This promotion was removed by moderation and cannot be modified or resumed");
        }
    }

    private void requireOpenPlace(String placeId) {
        PlaceClient.PlaceDto place = fetchPlaceOrThrow(placeId);
        if (isClosedOrRelocated(place)) {
            String status = place.businessStatus().trim().toUpperCase(Locale.ROOT);
            throw new FanpageProfileException(
                    HttpStatus.CONFLICT, "PLACE_CLOSED",
                    "Cannot manage promotions for a closed or relocated Place",
                    Map.of("businessStatus", status));
        }
    }

    private PlaceClient.PlaceDto fetchPlaceOrThrow(String placeId) {
        PlaceClient.PlaceDto place;
        try {
            ApiResponse<PlaceClient.PlaceDto> response = placeClient.getPlace(placeId);
            place = response != null && response.success() ? response.data() : null;
        } catch (FeignException.NotFound ex) {
            throw new FanpageProfileException(
                    HttpStatus.NOT_FOUND, "PLACE_NOT_FOUND", "Place not found: " + placeId);
        } catch (RuntimeException ex) {
            if (hasFeignStatus(ex, 404)) {
                throw new FanpageProfileException(
                        HttpStatus.NOT_FOUND, "PLACE_NOT_FOUND", "Place not found: " + placeId);
            }
            throw new FanpageProfileException(
                    HttpStatus.SERVICE_UNAVAILABLE, "SERVICE_UNAVAILABLE",
                    "Place verification service is unavailable; please retry later");
        }
        if (place == null) {
            throw new FanpageProfileException(
                    HttpStatus.NOT_FOUND, "PLACE_NOT_FOUND", "Place not found: " + placeId);
        }
        return place;
    }

    private boolean isOfficialPlaceHiddenForPublic(String placeId) {
        if (blank(placeId)) {
            return true;
        }
        try {
            return isClosedOrRelocated(fetchPlaceOrThrow(placeId.trim()));
        } catch (FanpageProfileException ex) {
            if (ex.getStatus() == HttpStatus.NOT_FOUND) {
                return true;
            }
            throw ex;
        }
    }

    private static boolean isClosedOrRelocated(PlaceClient.PlaceDto place) {
        String status = place.businessStatus() == null ? "" : place.businessStatus().trim().toUpperCase(Locale.ROOT);
        return "PERMANENTLY_CLOSED".equals(status) || "RELOCATED".equals(status);
    }

    private JsonNode parseJsonObject(String rawBody) {
        if (blank(rawBody)) {
            throw new FanpageProfileException(
                    HttpStatus.BAD_REQUEST, "INVALID_REQUEST", "Request JSON body is required");
        }
        try {
            JsonNode node = objectMapper.readTree(rawBody);
            if (node == null || !node.isObject()) {
                throw new FanpageProfileException(
                        HttpStatus.BAD_REQUEST, "INVALID_REQUEST", "Request body must be a JSON object");
            }
            return node;
        } catch (JsonProcessingException ex) {
            throw new FanpageProfileException(
                    HttpStatus.BAD_REQUEST, "INVALID_REQUEST", "Invalid JSON body");
        }
    }

    private void validateAllowedKeys(JsonNode body, Set<String> allowed) {
        List<String> forbidden = new ArrayList<>();
        List<String> unknown = new ArrayList<>();
        body.fieldNames().forEachRemaining(field -> {
            if (FORBIDDEN_FIELDS.contains(field)) {
                forbidden.add(field);
            } else if (!allowed.contains(field)) {
                unknown.add(field);
            }
        });
        if (!forbidden.isEmpty()) {
            Collections.sort(forbidden);
            throw new FanpageProfileException(
                    HttpStatus.FORBIDDEN,
                    "CANONICAL_PLACE_FIELD_FORBIDDEN",
                    "Cannot include canonical Place, verification, or review/rating fields in Fanpage promotions",
                    Map.of("forbiddenFields", forbidden));
        }
        if (!unknown.isEmpty()) {
            Collections.sort(unknown);
            throw new FanpageProfileException(
                    HttpStatus.BAD_REQUEST,
                    "INVALID_REQUEST",
                    "Unsupported field in promotion payload: " + String.join(", ", unknown));
        }
    }

    private void validatePlaceScope(JsonNode body, String officialPlaceId) {
        if (!body.has("placeId") || body.get("placeId").isNull()) {
            return;
        }
        JsonNode node = body.get("placeId");
        if (!node.isTextual() || !officialPlaceId.equals(node.asText().trim())) {
            throw new FanpageProfileException(
                    HttpStatus.FORBIDDEN, "PLACE_SCOPE_MISMATCH",
                    "Promotion must stay strictly scoped to the Fanpage's verified official Place");
        }
    }

    private String normalizeIdempotencyKey(String key) {
        if (blank(key)) {
            return null;
        }
        String trimmed = key.trim();
        if (trimmed.length() > MAX_IDEMPOTENCY_KEY_CHARS) {
            throw new FanpageProfileException(
                    HttpStatus.BAD_REQUEST, "INVALID_REQUEST",
                    "Idempotency-Key must not exceed " + MAX_IDEMPOTENCY_KEY_CHARS + " characters");
        }
        return trimmed;
    }

    private String computeCanonicalHash(JsonNode node) {
        try {
            Object normalized = normalizeForHash(objectMapper.treeToValue(node, Object.class));
            String canonical = canonicalMapper.writeValueAsString(normalized);
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] hash = digest.digest(canonical.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(hash);
        } catch (JsonProcessingException | NoSuchAlgorithmException ex) {
            throw new IllegalStateException("Cannot hash promotion payload", ex);
        }
    }

    @SuppressWarnings("unchecked")
    private Object normalizeForHash(Object value) {
        if (value instanceof Map<?, ?> map) {
            Map<String, Object> sorted = new TreeMap<>();
            for (var entry : map.entrySet()) {
                sorted.put(String.valueOf(entry.getKey()), normalizeForHash(entry.getValue()));
            }
            return sorted;
        }
        if (value instanceof List<?> list) {
            return list.stream().map(this::normalizeForHash).toList();
        }
        return value;
    }

    private <E extends Enum<E>> E parseEnum(JsonNode node, Class<E> enumType, String field, boolean required) {
        if (node == null || node.isNull()) {
            if (required) {
                throw validationError(field + " is required");
            }
            return null;
        }
        if (!node.isTextual() || node.asText().isBlank()) {
            throw validationError(field + " must be a valid string value");
        }
        String normalized = node.asText().trim().toUpperCase(Locale.ROOT);
        try {
            return Enum.valueOf(enumType, normalized);
        } catch (IllegalArgumentException ex) {
            throw validationError("Invalid " + field + ": " + node.asText());
        }
    }

    private String parseRequiredText(JsonNode node, String field, int maxChars) {
        if (node == null || node.isNull() || !node.isTextual()) {
            throw validationError(field + " is required");
        }
        String trimmed = node.asText().trim();
        if (trimmed.isEmpty() || trimmed.length() > maxChars) {
            throw validationError(field + " must be between 1 and " + maxChars + " characters");
        }
        if (ProfanityFilter.containsProfanity(trimmed)) {
            throw validationError(field + " violates community guidelines");
        }
        return trimmed;
    }

    private String parseOptionalText(JsonNode node, String field, int maxChars) {
        if (node == null || node.isNull()) {
            return null;
        }
        if (!node.isTextual()) {
            throw validationError(field + " must be a string");
        }
        String trimmed = node.asText().trim();
        if (trimmed.isEmpty()) {
            return null;
        }
        if (trimmed.length() > maxChars) {
            throw validationError(field + " must not exceed " + maxChars + " characters");
        }
        if (ProfanityFilter.containsProfanity(trimmed)) {
            throw validationError(field + " violates community guidelines");
        }
        return trimmed;
    }

    private String parseVoucherCode(JsonNode node) {
        if (node == null || node.isNull()) {
            return null;
        }
        if (!node.isTextual()) {
            throw validationError("voucherCode must be a string");
        }
        String trimmed = node.asText().trim();
        if (trimmed.isEmpty()) {
            return null;
        }
        if (!VOUCHER_PATTERN.matcher(trimmed).matches() || ProfanityFilter.containsProfanity(trimmed)) {
            throw validationError("voucherCode must match ^[A-Za-z0-9_-]{1,40}$ and pass moderation");
        }
        return trimmed;
    }

    private String parseCtaUrl(JsonNode node) {
        if (node == null || node.isNull()) {
            return null;
        }
        if (!node.isTextual()) {
            throw validationError("ctaUrl must be a string");
        }
        String trimmed = node.asText().trim();
        if (trimmed.isEmpty()) {
            return null;
        }
        if (trimmed.length() > MAX_CTA_URL_CHARS) {
            throw validationError("ctaUrl must not exceed " + MAX_CTA_URL_CHARS + " characters");
        }
        try {
            URI uri = URI.create(trimmed);
            String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
            if ((!"http".equals(scheme) && !"https".equals(scheme)) || blank(uri.getHost())) {
                throw validationError("ctaUrl must be a valid http:// or https:// URL");
            }
            return trimmed;
        } catch (IllegalArgumentException ex) {
            throw validationError("ctaUrl must be a valid http:// or https:// URL");
        }
    }

    private Instant parseRequiredInstant(JsonNode node, String field) {
        Instant parsed = parseOptionalInstant(node, field);
        if (parsed == null) {
            throw validationError(field + " is required");
        }
        return parsed;
    }

    private Instant parseOptionalInstant(JsonNode node, String field) {
        if (node == null || node.isNull()) {
            return null;
        }
        if (!node.isTextual() || node.asText().isBlank()) {
            throw validationError(field + " must be an ISO-8601 timestamp");
        }
        String raw = node.asText().trim();
        try {
            return Instant.parse(raw);
        } catch (DateTimeParseException ex) {
            try {
                return OffsetDateTime.parse(raw).toInstant();
            } catch (DateTimeParseException ex2) {
                throw validationError(field + " must be a valid ISO-8601 timestamp");
            }
        }
    }

    private Integer parseOptionalPositiveInt(JsonNode node, String field, int max) {
        if (node == null || node.isNull()) {
            return null;
        }
        if (!node.isIntegralNumber()) {
            throw validationError(field + " must be an integer between 1 and " + max);
        }
        long value = node.longValue();
        if (value < 1 || value > max) {
            throw validationError(field + " must be between 1 and " + max);
        }
        return (int) value;
    }

    private boolean parseBoolean(JsonNode node, String field, boolean defaultValue) {
        if (node == null || node.isNull()) {
            return defaultValue;
        }
        if (!node.isBoolean()) {
            throw validationError(field + " must be a boolean");
        }
        return node.booleanValue();
    }

    private List<FanpageProfileImageResponse> parseAndVerifyMediaIds(
            JsonNode node,
            String fanpageId,
            String actor,
            Map<String, String> existingVerifiedMedia) {
        if (!node.isArray()) {
            throw validationError("mediaIds must be an array of media IDs");
        }
        LinkedHashSet<String> ids = new LinkedHashSet<>();
        for (JsonNode item : node) {
            if (!item.isTextual() || item.asText().isBlank()) {
                throw new FanpageProfileException(
                        HttpStatus.UNPROCESSABLE_ENTITY, "INVALID_MEDIA", "Media ID must not be blank");
            }
            ids.add(item.asText().trim());
        }
        if (ids.size() > MAX_MEDIA_ITEMS) {
            throw new FanpageProfileException(
                    HttpStatus.UNPROCESSABLE_ENTITY, "INVALID_MEDIA",
                    "Promotions may attach at most " + MAX_MEDIA_ITEMS + " images");
        }
        List<FanpageProfileImageResponse> resolved = new ArrayList<>(ids.size());
        for (String mediaId : ids) {
            if (existingVerifiedMedia.containsKey(mediaId)) {
                resolved.add(new FanpageProfileImageResponse(mediaId, existingVerifiedMedia.get(mediaId)));
                continue;
            }
            resolved.add(resolveVerifiedImage(mediaId, fanpageId, actor));
        }
        return resolved;
    }

    private FanpageProfileImageResponse resolveVerifiedImage(String mediaId, String fanpageId, String actor) {
        FanpageMediaClient.Media media;
        try {
            ApiResponse<FanpageMediaClient.Media> response = mediaClient.get(mediaId);
            media = response != null && response.success() ? response.data() : null;
        } catch (FeignException.NotFound ex) {
            throw new FanpageProfileException(
                    HttpStatus.UNPROCESSABLE_ENTITY, "INVALID_MEDIA", "Media not found: " + mediaId);
        } catch (RuntimeException ex) {
            if (hasFeignStatus(ex, 404)) {
                throw new FanpageProfileException(
                        HttpStatus.UNPROCESSABLE_ENTITY, "INVALID_MEDIA", "Media not found: " + mediaId);
            }
            throw new FanpageProfileException(
                    HttpStatus.SERVICE_UNAVAILABLE, "SERVICE_UNAVAILABLE",
                    "Media verification service is unavailable; please retry later");
        }
        if (media == null || !mediaId.equals(media.id())
                || !IMAGE_CONTENT_TYPES.contains(Objects.toString(media.contentType(), ""))) {
            throw new FanpageProfileException(
                    HttpStatus.UNPROCESSABLE_ENTITY, "INVALID_MEDIA",
                    "Only valid JPEG, PNG, GIF, or WebP images are accepted");
        }
        boolean isOwnMedia = !blank(media.ownerId()) && actor.equals(media.ownerId());
        boolean isPagePurposedColleagueMedia = !blank(media.ownerId())
                && !isOwnMedia
                && isPageManager(fanpageId, media.ownerId())
                && "PAGE".equalsIgnoreCase(trimOrNull(media.purpose()));
        if (!isOwnMedia && !isPagePurposedColleagueMedia) {
            throw new FanpageProfileException(
                    HttpStatus.FORBIDDEN, "PERMISSION_DENIED",
                    "Cannot attach media belonging to another account");
        }
        return new FanpageProfileImageResponse(media.id(), media.url());
    }

    private Map<String, String> loadExistingMediaMap(FanpagePromotion promo) {
        List<FanpageProfileImageResponse> media = decodeMedia(promo.getMediaItemsJson());
        Map<String, String> map = new LinkedHashMap<>();
        for (var item : media) {
            if (item.mediaId() != null && item.url() != null) {
                map.put(item.mediaId(), item.url());
            }
        }
        return map;
    }

    private List<FanpageProfileImageResponse> decodeMedia(String json) {
        if (blank(json)) {
            return List.of();
        }
        try {
            List<FanpageProfileImageResponse> parsed = objectMapper.readValue(json, new TypeReference<>() {});
            return parsed != null ? parsed : List.of();
        } catch (JsonProcessingException ex) {
            return List.of();
        }
    }

    private FanpagePromotionResponse toResponse(
            FanpagePromotion promo,
            String fanpageName,
            Instant now,
            boolean includeAdminMetadata,
            boolean authenticated) {
        return FanpagePromotionResponse.from(
                promo,
                fanpageName,
                promo.effectiveStatus(now),
                decodeMedia(promo.getMediaItemsJson()),
                includeAdminMetadata,
                authenticated
        );
    }

    private boolean isPlatformAdmin() {
        List<String> roles = CurrentUserContext.getRoles();
        if (roles == null || roles.isEmpty()) {
            return false;
        }
        return roles.stream().anyMatch(role ->
                "ADMIN".equalsIgnoreCase(role) || "ROLE_ADMIN".equalsIgnoreCase(role));
    }

    private static Pageable normalizePageable(Pageable pageable) {
        if (pageable == null || pageable.isUnpaged()) {
            return PageRequest.of(0, 20);
        }
        int page = Math.max(0, pageable.getPageNumber());
        int size = Math.min(100, Math.max(1, pageable.getPageSize()));
        return PageRequest.of(page, size);
    }

    private static PageResponse<FanpagePromotionResponse> emptyPage(Pageable pageable) {
        return PageResponse.from(new PageImpl<>(List.of(), pageable, 0));
    }

    private static PageResponse<FanpagePromotionResponse> paginate(
            List<FanpagePromotionResponse> items,
            Pageable pageable) {
        int start = Math.toIntExact(Math.min(pageable.getOffset(), items.size()));
        int end = Math.min(start + pageable.getPageSize(), items.size());
        return PageResponse.from(new PageImpl<>(items.subList(start, end), pageable, items.size()));
    }

    private static Comparator<FanpagePromotion> promotionOrdering() {
        return Comparator.comparing(FanpagePromotion::getPublishedAt, Comparator.nullsLast(Comparator.reverseOrder()))
                .thenComparing(FanpagePromotion::getCreatedAt, Comparator.nullsLast(Comparator.reverseOrder()));
    }

    private boolean isPageManager(String fanpageId, String userId) {
        if (blank(userId)) {
            return false;
        }
        return pageAdminRepository.findByPageIdAndUserId(fanpageId, userId)
                .map(admin -> admin.getRole() == AdminRole.OWNER
                        || admin.getRole() == AdminRole.ADMIN
                        || admin.getRole() == AdminRole.EDITOR)
                .orElse(false);
    }

    private String requireAuthenticatedUserId() {
        String userId = CurrentUserContext.getUserId();
        if (blank(userId)) {
            throw new FanpageProfileException(
                    HttpStatus.UNAUTHORIZED, "UNAUTHENTICATED", "Authentication required");
        }
        return userId.trim();
    }

    private void publishPageEvent(String fanpageId, String actorId, String eventType, Instant now) {
        if (kafkaTemplate == null) {
            return;
        }
        try {
            var future = kafkaTemplate.send(KafkaTopics.PAGE, new PageEvent(fanpageId, actorId, eventType, now));
            if (future != null) {
                future.whenComplete((res, ex) -> {
                    if (ex != null) {
                        log.warn("Failed to publish {} event for fanpage {}", eventType, fanpageId, ex);
                    }
                });
            }
        } catch (RuntimeException ex) {
            log.warn("Failed to publish {} event for fanpage {}", eventType, fanpageId, ex);
        }
    }

    private <T> T executeInTransaction(Supplier<T> action) {
        if (transactionManager == null) {
            return action.get();
        }
        return new TransactionTemplate(transactionManager).execute(status -> action.get());
    }

    private String toJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException("Cannot serialize promotion media", ex);
        }
    }

    private static FanpageProfileException validationError(String message) {
        return new FanpageProfileException(HttpStatus.UNPROCESSABLE_ENTITY, "VALIDATION_ERROR", message);
    }

    private static boolean hasFeignStatus(Throwable ex, int status) {
        for (Throwable cur = ex; cur != null; cur = cur.getCause()) {
            if (cur instanceof FeignException fe && fe.status() == status) {
                return true;
            }
        }
        return false;
    }

    private static String trimOrNull(String value) {
        if (blank(value)) {
            return null;
        }
        return value.trim();
    }

    private static boolean blank(String value) {
        return value == null || value.isBlank();
    }
}
