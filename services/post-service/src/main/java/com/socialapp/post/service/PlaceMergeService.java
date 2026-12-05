package com.socialapp.post.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.post.repository.PlaceLinkedPostRepository;
import com.socialapp.post.repository.PlaceMergeRepository;
import com.socialapp.post.repository.PlaceSummaryRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.Instant;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * PB-46: admin-only merge of confirmed duplicate Places and relocation of a Place to a new address.
 *
 * <ul>
 *   <li>AC1: a merge needs an explicit confirmation that both records are the same physical Place.</li>
 *   <li>AC2: valid Posts move to the target with author, privacy and history intact; the source ID redirects.</li>
 *   <li>AC3: the target's rating and attribute summaries are recalculated from the Posts it now holds,
 *       so every REVIEW is counted once; the source's own summary rows are removed.</li>
 *   <li>AC4: a relocation creates a new Place with its own ID and empty summaries; the old Place is marked
 *       RELOCATED, keeps its history and redirects to the new Place.</li>
 *   <li>AC5: non-admins are refused; every decision is audited; repeats with the same Idempotency-Key return
 *       the stored result; a failure anywhere rolls the whole decision back.</li>
 * </ul>
 */
@Service
public class PlaceMergeService {
    static final Set<String> MERGE_FIELDS = Set.of("targetId", "confirmedSamePhysicalPlace");
    static final Set<String> RELOCATE_FIELDS = Set.of("name", "address", "latitude", "longitude");

    private final PlaceMergeRepository merges;
    private final PlaceLinkedPostRepository idempotency;
    private final PlaceSummaryRepository summaries;
    private final PlaceQueryService places;
    private final ObjectMapper mapper;
    private final Clock clock;

    @Autowired
    public PlaceMergeService(PlaceMergeRepository merges, PlaceLinkedPostRepository idempotency,
                             PlaceSummaryRepository summaries, PlaceQueryService places, ObjectMapper mapper) {
        this(merges, idempotency, summaries, places, mapper, Clock.systemUTC());
    }

    PlaceMergeService(PlaceMergeRepository merges, PlaceLinkedPostRepository idempotency, PlaceSummaryRepository summaries,
                      PlaceQueryService places, ObjectMapper mapper, Clock clock) {
        this.merges = merges;
        this.idempotency = idempotency;
        this.summaries = summaries;
        this.places = places;
        this.mapper = mapper;
        this.clock = clock;
    }

    @Transactional
    public JsonNode merge(String sourceId, JsonNode body, String key) {
        places.requireAdmin();
        String actor = CurrentUserContext.getUserId();
        requireKey(key);
        String targetId = validateMerge(sourceId, body);

        String hash = hash("MERGE\n" + sourceId + "\n" + canonical(body));
        idempotency.lock("merge-place:" + actor + ":" + key);
        var replay = idempotency.replay(actor, "MERGE_PLACE", key);
        if (replay.isPresent()) {
            if (!hash.equals(replay.get().get("request_hash"))) fail(409, "IDEMPOTENCY_KEY_REUSED", "Key already used with another payload");
            return parse((String) replay.get().get("body"));
        }

        var locked = merges.lockPlaces(sourceId, targetId);
        Map<String, Object> source = find(locked, sourceId);
        Map<String, Object> target = find(locked, targetId);
        if (source == null || !"ACTIVE".equals(source.get("record_status"))) {
            if (source != null && "MERGED".equals(source.get("record_status"))) {
                fail(409, "PLACE_ALREADY_MERGED", "Place was already merged into another Place");
            }
            fail(404, "PLACE_NOT_FOUND", "Source Place not found");
        }
        if (target == null || !"ACTIVE".equals(target.get("record_status"))) fail(404, "PLACE_NOT_FOUND", "Target Place not found");
        if (!Set.of("ACTIVE", "TEMPORARILY_CLOSED").contains(target.get("business_status"))) {
            fail(409, "PLACE_CLOSED", "Target Place cannot receive merged content");
        }

        Instant now = clock.instant();
        long moved = merges.movePosts(sourceId, targetId, now);
        merges.movePromotions(sourceId, targetId, now);
        merges.moveReviewLedger(sourceId, targetId);
        merges.moveOfficialReplies(sourceId, targetId);
        merges.clearSummaries(sourceId);
        merges.markMerged(sourceId, now);
        merges.insertRedirect(sourceId, targetId, "MERGED", actor, now);
        merges.insertAction("MERGE", sourceId, targetId, actor, moved, now);
        summaries.recalculateRatingSummary(targetId);
        summaries.recalculateAttributeSummary(targetId);

        var result = new LinkedHashMap<String, Object>();
        result.put("sourceId", sourceId);
        result.put("targetId", targetId);
        result.put("status", "MERGED");
        result.put("movedPostCount", moved);
        JsonNode json = parse(toJson(result));
        idempotency.remember(actor, "MERGE_PLACE", key, hash, 200, json.toString());
        return json;
    }

    @Transactional
    public JsonNode relocate(String placeId, JsonNode body, String key) {
        places.requireAdmin();
        String actor = CurrentUserContext.getUserId();
        requireKey(key);
        validateRelocate(body);

        String hash = hash("RELOCATE\n" + placeId + "\n" + canonical(body));
        idempotency.lock("relocate-place:" + actor + ":" + key);
        var replay = idempotency.replay(actor, "RELOCATE_PLACE", key);
        if (replay.isPresent()) {
            if (!hash.equals(replay.get().get("request_hash"))) fail(409, "IDEMPOTENCY_KEY_REUSED", "Key already used with another payload");
            return parse((String) replay.get().get("body"));
        }

        var locked = merges.lockPlaces(placeId, placeId);
        Map<String, Object> source = find(locked, placeId);
        if (source == null || !"ACTIVE".equals(source.get("record_status"))) fail(404, "PLACE_NOT_FOUND", "Place not found");
        if (!Set.of("ACTIVE", "TEMPORARILY_CLOSED").contains(source.get("business_status"))) {
            fail(409, "PLACE_CLOSED", "Only an open Place can be relocated");
        }

        String newId = UUID.randomUUID().toString();
        String name = body.has("name") ? body.get("name").textValue().strip() : (String) source.get("name");
        Instant now = clock.instant();
        merges.insertPlace(newId, name, (String) source.get("primary_category_id"), body.get("address").textValue().strip(),
                body.has("latitude") ? body.get("latitude").doubleValue() : null,
                body.has("longitude") ? body.get("longitude").doubleValue() : null, now);
        merges.copySecondaryCategories(placeId, newId);
        merges.markRelocated(placeId, now);
        merges.insertRedirect(placeId, newId, "RELOCATED", actor, now);
        merges.insertAction("RELOCATE", placeId, newId, actor, 0, now);

        var result = new LinkedHashMap<String, Object>();
        result.put("sourceId", placeId);
        result.put("newPlaceId", newId);
        result.put("status", "RELOCATED");
        JsonNode json = parse(toJson(result));
        idempotency.remember(actor, "RELOCATE_PLACE", key, hash, 200, json.toString());
        return json;
    }

    /** Public: where an old Place ID now points, so links and bookmarks still resolve (AC2, AC4). */
    @Transactional(readOnly = true)
    public JsonNode redirect(String placeId) {
        var row = merges.redirectFrom(placeId)
                .orElseThrow(() -> new PostPayloadFailure(404, "RESOURCE_NOT_FOUND", "No redirect for this Place"));
        var result = new LinkedHashMap<String, Object>();
        result.put("sourceId", placeId);
        result.put("targetId", row.get("target_place_id"));
        result.put("kind", row.get("kind"));
        return parse(toJson(result));
    }

    /** Returns the target ID. Confirmation is mandatory: two branches are never merged by similarity alone (AC1). */
    static String validateMerge(String sourceId, JsonNode body) {
        if (body == null || !body.isObject()) fail(422, "INVALID_MERGE", "Merge payload is required");
        body.fieldNames().forEachRemaining(name -> {
            if (!MERGE_FIELDS.contains(name)) fail(422, "INVALID_MERGE", "Unsupported merge field: " + name);
        });
        JsonNode target = body.get("targetId");
        if (target == null || !target.isTextual() || target.textValue().isBlank() || target.textValue().length() > 255) {
            fail(422, "INVALID_MERGE", "targetId is required");
        }
        if (!body.path("confirmedSamePhysicalPlace").isBoolean() || !body.get("confirmedSamePhysicalPlace").booleanValue()) {
            fail(422, "MERGE_NOT_CONFIRMED", "Confirm that both records are the same physical Place");
        }
        if (sourceId.equals(target.textValue())) fail(422, "INVALID_MERGE", "A Place cannot be merged into itself");
        return target.textValue();
    }

    static void validateRelocate(JsonNode body) {
        if (body == null || !body.isObject()) fail(422, "INVALID_RELOCATION", "Relocation payload is required");
        body.fieldNames().forEachRemaining(name -> {
            if (!RELOCATE_FIELDS.contains(name)) fail(422, "INVALID_RELOCATION", "Unsupported relocation field: " + name);
        });
        JsonNode address = body.get("address");
        if (address == null || !address.isTextual() || address.textValue().isBlank() || address.textValue().strip().length() > 2000) {
            fail(422, "INVALID_RELOCATION", "A new address is required");
        }
        if (body.has("name") && (!body.get("name").isTextual() || body.get("name").textValue().isBlank()
                || body.get("name").textValue().strip().length() > 255)) {
            fail(422, "INVALID_RELOCATION", "Invalid name");
        }
        boolean hasLat = body.has("latitude");
        boolean hasLng = body.has("longitude");
        if (hasLat != hasLng) fail(422, "INVALID_RELOCATION", "Send latitude and longitude together");
        if (hasLat && (!body.get("latitude").isNumber() || !body.get("longitude").isNumber()
                || body.get("latitude").doubleValue() < -90 || body.get("latitude").doubleValue() > 90
                || body.get("longitude").doubleValue() < -180 || body.get("longitude").doubleValue() > 180)) {
            fail(422, "INVALID_COORDINATES", "Invalid coordinates");
        }
    }

    private static void requireKey(String key) {
        if (key == null || key.isBlank() || key.length() > 128) fail(400, "BAD_REQUEST", "Idempotency-Key is required (1–128 characters)");
    }

    private static Map<String, Object> find(List<Map<String, Object>> rows, String id) {
        return rows.stream().filter(row -> id.equals(row.get("id"))).findFirst().orElse(null);
    }

    private String canonical(JsonNode body) {
        try {
            return mapper.writeValueAsString(body);
        } catch (com.fasterxml.jackson.core.JsonProcessingException ex) {
            throw new IllegalStateException(ex);
        }
    }

    private String toJson(Object value) {
        try {
            return mapper.writeValueAsString(value);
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
