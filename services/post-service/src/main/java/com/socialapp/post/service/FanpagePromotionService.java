package com.socialapp.post.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.moderation.ProfanityFilter;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.post.client.FanpagePlaceAccessClient;
import com.socialapp.post.repository.FanpagePromotionRepository;
import com.socialapp.post.repository.PlaceLinkedPostRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.HexFormat;
import java.util.UUID;

/**
 * PB-48: promotional, offer and event posts of the Official Fanpage of a Place.
 *
 * <ul>
 *   <li>AC1: only the Official Fanpage of an ACTIVE Place can create one; an unverified Fanpage is refused.</li>
 *   <li>AC2: the post is typed PROMOTION, never REVIEW or SHARE, so it cannot change ratings or attributes.</li>
 *   <li>AC3: the Fanpage that created it can update content and window, or end it early (EXPIRED, history kept).</li>
 *   <li>AC4: a closed or relocated Place refuses new promotions with 409 PLACE_CLOSED.</li>
 *   <li>AC5: create and update require an Idempotency-Key; a retry with the same key returns the stored result.</li>
 * </ul>
 */
@Service
public class FanpagePromotionService {
    static final Set<String> KINDS = Set.of("PROMOTION", "OFFER", "EVENT");
    static final Set<String> CREATE_FIELDS = Set.of("placeId", "kind", "content", "startsAt", "endsAt");
    static final Set<String> UPDATE_FIELDS = Set.of("content", "startsAt", "endsAt", "expire");
    static final int MAX_CONTENT = 2000;

    private final FanpagePromotionRepository promotions;
    private final PlaceLinkedPostRepository posts;
    private final FanpagePlaceAccessClient fanpageAccess;
    private final ObjectMapper mapper;
    private final Clock clock;

    @Autowired
    public FanpagePromotionService(FanpagePromotionRepository promotions, PlaceLinkedPostRepository posts,
                                   FanpagePlaceAccessClient fanpageAccess, ObjectMapper mapper) {
        this(promotions, posts, fanpageAccess, mapper, Clock.systemUTC());
    }

    FanpagePromotionService(FanpagePromotionRepository promotions, PlaceLinkedPostRepository posts,
                            FanpagePlaceAccessClient fanpageAccess, ObjectMapper mapper, Clock clock) {
        this.promotions = promotions;
        this.posts = posts;
        this.fanpageAccess = fanpageAccess;
        this.mapper = mapper;
        this.clock = clock;
    }

    @Transactional
    public JsonNode create(JsonNode body, String key, String fanpageId) {
        String actor = requireActor();
        String fanpage = requireFanpage(fanpageId);
        requireKey(key);
        String placeId = validateCreate(body);
        String kind = body.get("kind").textValue();
        String content = body.get("content").textValue().strip();
        Instant startsAt = optionalInstant(body, "startsAt");
        Instant endsAt = optionalInstant(body, "endsAt");
        validateWindow(startsAt, endsAt);

        String hash = hash(fanpage + "\n" + canonical(body));
        posts.lock("create-promotion:" + actor + ":" + key);
        var replay = posts.replay(actor, "CREATE_PROMOTION", key);
        if (replay.isPresent()) {
            if (!hash.equals(replay.get().get("request_hash"))) {
                fail(409, "IDEMPOTENCY_KEY_REUSED", "Key already used with another payload");
            }
            return parse((String) replay.get().get("body"));
        }

        requireOfficialManager(fanpage, placeId, actor);
        var place = posts.place(placeId).orElseThrow(() -> new PostPayloadFailure(404, "PLACE_NOT_FOUND", "Place not found"));
        PlaceWriteGuard.require(place, PlaceWriteGuard.Write.CREATE_PROMOTION);

        String id = UUID.randomUUID().toString();
        Instant now = clock.instant();
        promotions.insert(id, actor, fanpage, placeId, content, kind, startsAt, endsAt, now);
        var result = view(id, fanpage, placeId, kind, content, startsAt, endsAt, null, "PUBLISHED", 1L, now);
        JsonNode json = mapper.valueToTree(result);
        posts.remember(actor, "CREATE_PROMOTION", key, hash, 201, json.toString());
        return json;
    }

    @Transactional
    public JsonNode update(String id, JsonNode body, String key, String fanpageId) {
        String actor = requireActor();
        String fanpage = requireFanpage(fanpageId);
        requireKey(key);
        validateUpdate(body);

        String hash = hash(id + "\n" + fanpage + "\n" + canonical(body));
        posts.lock("update-promotion:" + actor + ":" + key);
        var replay = posts.replay(actor, "UPDATE_PROMOTION", key);
        if (replay.isPresent()) {
            if (!hash.equals(replay.get().get("request_hash"))) {
                fail(409, "IDEMPOTENCY_KEY_REUSED", "Key already used with another payload");
            }
            return parse((String) replay.get().get("body"));
        }

        var row = promotions.findForUpdate(id)
                .orElseThrow(() -> new PostPayloadFailure(404, "RESOURCE_NOT_FOUND", "Promotion not found"));
        if (!fanpage.equals(row.get("fanpage_id"))) {
            fail(403, "PERMISSION_DENIED", "Only the Fanpage that created this promotion can change it");
        }
        requireOfficialManager(fanpage, (String) row.get("place_id"), actor);
        PlaceWriteGuard.require(row, PlaceWriteGuard.Write.EDIT);

        Instant now = clock.instant();
        Instant startsAt = row.get("starts_at") == null ? null : instant(row.get("starts_at"));
        Instant endsAt = row.get("ends_at") == null ? null : instant(row.get("ends_at"));
        Instant expiredAt = row.get("expired_at") == null ? null : instant(row.get("expired_at"));
        long version = ((Number) row.get("version")).longValue();
        String content = (String) row.get("content");

        if (body.has("content")) {
            content = requireContent(body.get("content"));
            version = promotions.updateContent(id, content, now);
        }
        if (body.has("startsAt") || body.has("endsAt")) {
            startsAt = body.has("startsAt") ? optionalInstant(body, "startsAt") : startsAt;
            endsAt = body.has("endsAt") ? optionalInstant(body, "endsAt") : endsAt;
            validateWindow(startsAt, endsAt);
            version = promotions.updateWindow(id, startsAt, endsAt, now);
        }
        if (body.path("expire").asBoolean(false) && expiredAt == null) {
            expiredAt = now;
            version = promotions.markExpired(id, now);
        }

        var result = view(id, fanpage, (String) row.get("place_id"), (String) row.get("kind"), content,
                startsAt, endsAt, expiredAt, (String) row.get("publish_status"), version, now);
        JsonNode json = mapper.valueToTree(result);
        posts.remember(actor, "UPDATE_PROMOTION", key, hash, 200, json.toString());
        return json;
    }

    /** Public read: only published promotions of an open Place. Counts as a read, never as rating data. */
    @Transactional(readOnly = true)
    public JsonNode read(String id) {
        var row = promotions.find(id).orElseThrow(() -> new PostPayloadFailure(404, "RESOURCE_NOT_FOUND", "Promotion not found"));
        if (!"PUBLIC".equals(row.get("privacy")) || !"PUBLISHED".equals(row.get("publish_status"))
                || !"ACTIVE".equals(row.get("record_status"))) {
            throw new PostPayloadFailure(404, "RESOURCE_NOT_FOUND", "Promotion not found");
        }
        Instant startsAt = row.get("starts_at") == null ? null : instant(row.get("starts_at"));
        Instant endsAt = row.get("ends_at") == null ? null : instant(row.get("ends_at"));
        Instant expiredAt = row.get("expired_at") == null ? null : instant(row.get("expired_at"));
        return mapper.valueToTree(view(id, (String) row.get("fanpage_id"), (String) row.get("place_id"),
                (String) row.get("kind"), (String) row.get("content"), startsAt, endsAt, expiredAt,
                (String) row.get("publish_status"), ((Number) row.get("version")).longValue(), clock.instant()));
    }

    /**
     * AC3: EXPIRED when the Fanpage ended it or the window has passed; SCHEDULED before it starts; otherwise ACTIVE.
     * An expired promotion is never shown as running.
     */
    static String status(Instant now, Instant startsAt, Instant endsAt, Instant expiredAt) {
        if (expiredAt != null) return "EXPIRED";
        if (endsAt != null && !now.isBefore(endsAt)) return "EXPIRED";
        if (startsAt != null && now.isBefore(startsAt)) return "SCHEDULED";
        return "ACTIVE";
    }

    private Map<String, Object> view(String id, String fanpageId, String placeId, String kind, String content,
                                     Instant startsAt, Instant endsAt, Instant expiredAt, String publishStatus,
                                     long version, Instant now) {
        var result = new LinkedHashMap<String, Object>();
        result.put("postId", id);
        result.put("postType", "PROMOTION");
        result.put("kind", kind);
        result.put("placeId", placeId);
        // The publisher is the Fanpage, never the personal account that acted for it (PB-32 AC5 rule).
        result.put("fanpageId", fanpageId);
        result.put("content", content);
        result.put("startsAt", startsAt == null ? null : startsAt.toString());
        result.put("endsAt", endsAt == null ? null : endsAt.toString());
        result.put("status", status(now, startsAt, endsAt, expiredAt));
        result.put("publishStatus", publishStatus);
        result.put("version", version);
        return result;
    }

    private void requireOfficialManager(String fanpageId, String placeId, String actor) {
        FanpagePlaceAccessClient.PlaceAccess access;
        try {
            access = fanpageAccess.get(fanpageId, placeId, actor);
        } catch (RuntimeException unavailable) {
            fail(503, "SERVICE_UNAVAILABLE", "Cannot verify the Fanpage right now; please retry");
            return;
        }
        if (access == null || !access.manager()) fail(403, "PERMISSION_DENIED", "You do not manage this Fanpage");
        if (!access.officialForPlace()) {
            fail(403, "PERMISSION_DENIED", "Only the Official Fanpage of the Place can publish promotions");
        }
    }

    private static String requireActor() {
        String actor = CurrentUserContext.getUserId();
        if (actor == null || actor.isBlank()) fail(401, "UNAUTHENTICATED", "Authentication required");
        return actor;
    }

    private static String requireFanpage(String fanpageId) {
        if (fanpageId == null || fanpageId.isBlank()) {
            fail(400, "FANPAGE_CONTEXT_REQUIRED", "Send X-Fanpage-Id to act as the Official Fanpage");
        }
        return fanpageId.strip();
    }

    private static void requireKey(String key) {
        if (key == null || key.isBlank() || key.length() > 128) {
            fail(400, "BAD_REQUEST", "Idempotency-Key is required (1–128 characters)");
        }
    }

    /** Returns the placeId after checking every field; unknown fields are refused, never ignored. */
    static String validateCreate(JsonNode body) {
        if (body == null || !body.isObject()) fail(422, "INVALID_POST_PAYLOAD", "Invalid promotion payload");
        body.fieldNames().forEachRemaining(name -> {
            if (!CREATE_FIELDS.contains(name)) fail(422, "INVALID_POST_PAYLOAD", "Unsupported promotion field: " + name);
        });
        JsonNode place = body.get("placeId");
        if (place == null || !place.isTextual() || place.textValue().isBlank() || place.textValue().length() > 255) {
            fail(422, "INVALID_POST_PAYLOAD", "placeId is required");
        }
        JsonNode kind = body.get("kind");
        if (kind == null || !kind.isTextual() || !KINDS.contains(kind.textValue())) {
            fail(422, "INVALID_POST_PAYLOAD", "kind must be PROMOTION, OFFER or EVENT");
        }
        requireContent(body.get("content"));
        return place.textValue();
    }

    static void validateUpdate(JsonNode body) {
        if (body == null || !body.isObject() || body.isEmpty()) fail(422, "INVALID_POST_PAYLOAD", "Invalid promotion update");
        body.fieldNames().forEachRemaining(name -> {
            if (!UPDATE_FIELDS.contains(name)) fail(422, "INVALID_POST_PAYLOAD", "Unsupported promotion field: " + name);
        });
        if (body.has("expire") && !body.get("expire").isBoolean()) fail(422, "INVALID_POST_PAYLOAD", "expire must be boolean");
    }

    static String requireContent(JsonNode content) {
        if (content == null || !content.isTextual()) fail(422, "INVALID_POST_PAYLOAD", "content is required");
        String text = content.textValue().strip();
        if (text.isEmpty() || text.codePointCount(0, text.length()) > MAX_CONTENT) {
            fail(422, "INVALID_POST_PAYLOAD", "content must be 1–2000 characters");
        }
        if (ProfanityFilter.containsProfanity(text)) fail(422, "INVALID_POST_PAYLOAD", "Content violates community guidelines");
        return text;
    }

    private static Instant optionalInstant(JsonNode body, String field) {
        JsonNode value = body.get(field);
        if (value == null || value.isNull()) return null;
        if (!value.isTextual()) fail(422, "INVALID_POST_PAYLOAD", field + " must be an ISO-8601 instant");
        try {
            return Instant.parse(value.textValue());
        } catch (DateTimeParseException ex) {
            fail(422, "INVALID_POST_PAYLOAD", field + " must be an ISO-8601 instant");
            return null;
        }
    }

    static void validateWindow(Instant startsAt, Instant endsAt) {
        if (startsAt != null && endsAt != null && !endsAt.isAfter(startsAt)) {
            fail(422, "INVALID_POST_PAYLOAD", "endsAt must be after startsAt");
        }
    }

    private static Instant instant(Object value) {
        if (value instanceof java.sql.Timestamp timestamp) return timestamp.toInstant();
        return (Instant) value;
    }

    private String canonical(JsonNode body) {
        try {
            return mapper.writeValueAsString(body);
        } catch (com.fasterxml.jackson.core.JsonProcessingException ex) {
            throw new IllegalStateException(ex);
        }
    }

    private JsonNode parse(String json) {
        try {
            return mapper.readTree(json);
        } catch (com.fasterxml.jackson.core.JsonProcessingException ex) {
            throw new IllegalStateException(ex);
        }
    }

    private static String hash(String value) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException(ex);
        }
    }

    private static void fail(int status, String code, String message) {
        throw new PostPayloadFailure(status, code, message);
    }
}
