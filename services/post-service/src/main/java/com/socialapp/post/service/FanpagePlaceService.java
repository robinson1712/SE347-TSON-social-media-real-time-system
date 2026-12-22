package com.socialapp.post.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.socialapp.common.moderation.ProfanityFilter;
import com.socialapp.post.client.FanpagePlaceAccessClient;
import com.socialapp.post.client.PostMediaClient;
import com.socialapp.post.repository.FanpagePlaceRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Pattern;

/**
 * PB-32: what the Official Fanpage of a Place may do as the Fanpage.
 *
 * <ul>
 *   <li>AC4: reply to a published REVIEW of its own Place (one reply per REVIEW, editable).
 *       Another Fanpage, or a manager acting without the Fanpage context, gets 403; a Place
 *       that no longer accepts interactions gives 409 PLACE_CLOSED. The reply carries the
 *       Fanpage identity, never the manager's personal account.</li>
 *   <li>AC6: declare opening hours, menu/catalog, photos and amenities. These are stored
 *       apart from the canonical Place (name, address, coordinates need an admin review) and
 *       never touch community ratings or attributes.</li>
 * </ul>
 * The REVIEW itself stays the author's: a Fanpage cannot edit, delete or rate it (PB-21/PB-22).
 */
@Service
public class FanpagePlaceService {
    static final int MAX_REPLY_LENGTH = 2000;
    static final int MAX_MEDIA = 20;
    static final int MAX_AMENITIES = 20;
    static final int MAX_OPENING_SLOTS = 21;
    static final Set<String> SELF_DECLARED_FIELDS = Set.of("openingHours", "menuMediaIds", "photoMediaIds", "amenityIds");
    /** Canonical Place data and community results: never writable by a Fanpage. */
    static final Set<String> PROTECTED_FIELDS = Set.of("name", "address", "latitude", "longitude", "location",
            "primaryCategoryId", "secondaryCategoryIds", "businessStatus", "recordStatus",
            "rating", "averageRating", "authorScore", "communityRating", "attributes");
    private static final Set<String> DAYS = Set.of("MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN");
    private static final Pattern TIME = Pattern.compile("([01]\\d|2[0-3]):[0-5]\\d");

    private final FanpagePlaceRepository repository;
    private final FanpagePlaceAccessClient fanpageAccess;
    private final PostMediaClient media;
    private final TransactionTemplate transactions;
    private final ObjectMapper mapper;
    private final Clock clock;

    @Autowired
    public FanpagePlaceService(FanpagePlaceRepository repository, FanpagePlaceAccessClient fanpageAccess,
                               PostMediaClient media, TransactionTemplate transactions, ObjectMapper mapper) {
        this(repository, fanpageAccess, media, transactions, mapper, Clock.systemUTC());
    }

    FanpagePlaceService(FanpagePlaceRepository repository, FanpagePlaceAccessClient fanpageAccess,
                        PostMediaClient media, TransactionTemplate transactions, ObjectMapper mapper, Clock clock) {
        this.repository = repository;
        this.fanpageAccess = fanpageAccess;
        this.media = media;
        this.transactions = transactions;
        this.mapper = mapper;
        this.clock = clock;
    }

    // ---------- AC4: official reply ----------

    public Map<String, Object> reply(String reviewId, String actor, String fanpageId, JsonNode body) {
        requireActor(actor);
        String fanpage = requireFanpageContext(fanpageId);
        String content = replyContent(body);
        String placeId = publishedReviewPlace(repository.review(reviewId).orElse(null));
        requireOfficialManager(fanpage, placeId, actor);
        return transactions.execute(status -> {
            PlaceWriteGuard.requireOpen(repository.placeForUpdate(placeId).orElse(null));
            String lockedPlace = publishedReviewPlace(repository.reviewForUpdate(reviewId).orElse(null));
            if (!placeId.equals(lockedPlace)) fail(409, "CONFLICT", "The REVIEW changed; please retry");
            repository.upsertReply(reviewId, placeId, fanpage, actor, content, clock.instant());
            return replyView(repository.reply(reviewId).orElseThrow());
        });
    }

    public void deleteReply(String reviewId, String actor, String fanpageId) {
        requireActor(actor);
        String fanpage = requireFanpageContext(fanpageId);
        String placeId = publishedReviewPlace(repository.review(reviewId).orElse(null));
        requireOfficialManager(fanpage, placeId, actor);
        transactions.executeWithoutResult(status -> {
            PlaceWriteGuard.requireOpen(repository.placeForUpdate(placeId).orElse(null));
            if (!repository.deleteReply(reviewId)) fail(404, "RESOURCE_NOT_FOUND", "Reply not found");
        });
    }

    /** Public projection of a stored reply: the Fanpage identity, never the manager account. */
    public static Map<String, Object> replyView(Map<String, Object> row) {
        Map<String, Object> view = new LinkedHashMap<>();
        view.put("reviewId", row.get("review_id"));
        view.put("placeId", row.get("place_id"));
        view.put("fanpageId", row.get("fanpage_id"));
        view.put("content", row.get("content"));
        view.put("createdAt", instant(row.get("created_at")));
        view.put("updatedAt", instant(row.get("updated_at")));
        return view;
    }

    /**
     * Web-app shape of a reply: a REVIEW has one official reply, so its id is the REVIEW id; the
     * Fanpage name is not known to this service.
     */
    public static Map<String, Object> webReplyView(Map<String, Object> row) {
        Map<String, Object> view = new LinkedHashMap<>();
        view.put("id", row.get("review_id"));
        view.put("reviewId", row.get("review_id"));
        view.put("placeId", row.get("place_id"));
        view.put("fanpageId", row.get("fanpage_id"));
        view.put("fanpageName", null);
        view.put("official", true);
        view.put("content", row.get("content"));
        view.put("createdAt", instant(row.get("created_at")));
        view.put("updatedAt", instant(row.get("updated_at")));
        return view;
    }

    /** The official reply of a REVIEW as a list (empty when there is none), in the web-app shape. */
    public List<Map<String, Object>> webRepliesOf(String reviewId) {
        return repository.reply(reviewId).map(row -> List.of(webReplyView(row))).orElse(List.of());
    }

    // ---------- AC6: self-declared information ----------

    public Map<String, Object> updateSelfDeclared(String placeId, String actor, String fanpageId, JsonNode body) {
        requireActor(actor);
        String fanpage = requireFanpageContext(fanpageId);
        SelfDeclared declared = selfDeclaredBody(body);
        requireOfficialManager(fanpage, placeId, actor);
        return transactions.execute(status -> {
            PlaceWriteGuard.requireOpen(repository.placeForUpdate(placeId).orElse(null));
            Set<String> known = repository.knownAmenities(declared.amenityIds());
            if (!known.containsAll(declared.amenityIds())) {
                Set<String> unknown = new TreeSet<>(declared.amenityIds());
                unknown.removeAll(known);
                fail(422, "UNKNOWN_AMENITY", "Unknown amenity", Map.of("amenityIds", List.copyOf(unknown)));
            }
            repository.upsertSelfDeclared(placeId, fanpage, json(declared.openingHours()), json(declared.menuMediaIds()),
                    json(declared.photoMediaIds()), actor, clock.instant());
            repository.replaceAmenities(placeId, declared.amenityIds());
            return selfDeclaredView(placeId);
        });
    }

    /** Public read; the caller has already checked that the Place is visible. */
    public Map<String, Object> selfDeclaredView(String placeId) {
        var row = repository.selfDeclared(placeId);
        Map<String, Object> view = new LinkedHashMap<>();
        view.put("placeId", placeId);
        view.put("source", "OFFICIAL_FANPAGE");
        view.put("declared", row.isPresent());
        view.put("fanpageId", row.map(r -> r.get("fanpage_id")).orElse(null));
        view.put("openingHours", row.map(r -> parse(r.get("opening_hours"))).orElse(mapper.createArrayNode()));
        view.put("menuMediaIds", row.map(r -> parse(r.get("menu_media_ids"))).orElse(mapper.createArrayNode()));
        view.put("photoMediaIds", row.map(r -> parse(r.get("photo_media_ids"))).orElse(mapper.createArrayNode()));
        view.put("amenities", repository.amenitiesOf(placeId));
        view.put("updatedAt", row.map(r -> instant(r.get("updated_at"))).orElse(null));
        return view;
    }

    public List<Map<String, Object>> amenityDefinitions() {
        return repository.amenityDefinitions();
    }

    // ---------- Web-app profile (opening hours as text, catalog, menu and catalog items) ----------

    static final Set<String> WEB_PROFILE_FIELDS = Set.of("openingHours", "galleryImageIds", "menuImageIds", "catalogImageIds",
            "menuItems", "catalogItems", "amenityIds");
    private static final List<String> HOUR_KEYS = List.of("mon", "tue", "wed", "thu", "fri", "sat", "sun");
    private static final Pattern HOURS_RANGE =
            Pattern.compile("^(([01]\\d|2[0-3]):[0-5]\\d)\\s*[-\u2013]\\s*(([01]\\d|2[0-3]):[0-5]\\d)$");
    static final int MAX_ITEMS = 100;

    /** The Place a Fanpage page edits: the requested one, or its only Official Place. */
    public String officialPlaceOf(String fanpageId, String requestedPlaceId) {
        List<String> places = null;
        try {
            places = fanpageAccess.officialPlaces(fanpageId);
        } catch (RuntimeException unavailable) {
            fail(503, "SERVICE_UNAVAILABLE", "Cannot verify the Fanpage right now; please retry");
        }
        if (places == null || places.isEmpty()) fail(404, "RESOURCE_NOT_FOUND", "This Fanpage is not official for any Place");
        if (requestedPlaceId != null && !requestedPlaceId.isBlank()) {
            if (!places.contains(requestedPlaceId.strip())) {
                fail(403, "PERMISSION_DENIED", "This Fanpage is not the Official Fanpage of the Place");
            }
            return requestedPlaceId.strip();
        }
        if (places.size() > 1) fail(400, "PLACE_REQUIRED", "This Fanpage is official for several Places; send placeId");
        return places.get(0);
    }

    /** Web-app view of the self-declared information; null when nothing was declared for the Place. */
    public Map<String, Object> webProfileView(String placeId, boolean emptyIfNone, String fanpageIdWhenNone) {
        var row = repository.selfDeclared(placeId);
        if (row.isEmpty() && !emptyIfNone) return null;
        JsonNode extras = row.map(r -> parse(r.get("profile_extras"))).orElse(mapper.createObjectNode());
        Map<String, Object> view = new LinkedHashMap<>();
        view.put("fanpageId", row.map(r -> r.get("fanpage_id")).orElse(fanpageIdWhenNone));
        view.put("fanpageName", null);
        view.put("placeId", placeId);
        view.put("officialVerified", true);
        view.put("dataSource", "FANPAGE_SELF_DECLARED");
        view.put("openingHours", extras.has("openingHours") && extras.get("openingHours").isObject()
                ? extras.get("openingHours") : mapper.createObjectNode());
        view.put("galleryImages", images(row.map(r -> parse(r.get("photo_media_ids"))).orElse(mapper.createArrayNode())));
        view.put("menuImages", images(row.map(r -> parse(r.get("menu_media_ids"))).orElse(mapper.createArrayNode())));
        view.put("catalogImages", images(extras.path("catalogImageIds")));
        view.put("menuItems", items(extras.path("menuItems")));
        view.put("catalogItems", items(extras.path("catalogItems")));
        var amenities = repository.amenitiesOf(placeId);
        view.put("amenities", amenities);
        view.put("amenityIds", amenities.stream().map(a -> a.get("id")).toList());
        view.put("updatedAt", row.map(r -> instant(r.get("updated_at"))).orElse(null));
        return view;
    }

    public Map<String, Object> updateWebProfile(String placeId, String actor, String fanpageId, JsonNode body) {
        requireActor(actor);
        String fanpage = requireFanpageContext(fanpageId);
        if (body == null || !body.isObject()) fail(400, "BAD_REQUEST", "Body must be a JSON object");
        List<String> protectedFields = new ArrayList<>();
        List<String> unsupported = new ArrayList<>();
        body.fieldNames().forEachRemaining(field -> {
            if (PROTECTED_FIELDS.contains(field)) protectedFields.add(field);
            else if (!WEB_PROFILE_FIELDS.contains(field)) unsupported.add(field);
        });
        if (!protectedFields.isEmpty()) {
            fail(403, "CANONICAL_FIELD_REQUIRES_ADMIN_REVIEW",
                    "A Fanpage cannot change canonical Place data or community ratings; propose the change for admin review",
                    Map.of("fields", protectedFields));
        }
        if (!unsupported.isEmpty()) fail(400, "BAD_REQUEST", "Unsupported field", Map.of("fields", unsupported));

        ObjectNode hours = mapper.createObjectNode();
        ArrayNode slots = mapper.createArrayNode();
        JsonNode hoursNode = body.get("openingHours");
        if (hoursNode != null && !hoursNode.isNull()) {
            if (!hoursNode.isObject()) invalid("openingHours");
            hoursNode.fieldNames().forEachRemaining(key -> {
                if (!HOUR_KEYS.contains(key) && !key.equals("note")) invalid("openingHours");
                String value = text(hoursNode.get(key));
                if (value == null || value.length() > 200) invalid("openingHours");
                if (!value.isBlank()) hours.put(key, value.strip());
            });
            for (String day : HOUR_KEYS) {
                var match = hours.has(day) ? HOURS_RANGE.matcher(hours.get(day).textValue()) : null;
                // Free text is kept as entered; only a plain "HH:mm-HH:mm" also becomes a structured slot.
                if (match != null && match.matches() && !match.group(1).equals(match.group(3))) {
                    slots.addObject().put("day", day.toUpperCase()).put("open", match.group(1)).put("close", match.group(3));
                }
            }
        }
        List<String> gallery = ids(body.get("galleryImageIds"), "galleryImageIds", MAX_MEDIA);
        List<String> menuImages = ids(body.get("menuImageIds"), "menuImageIds", MAX_MEDIA);
        List<String> catalogImages = ids(body.get("catalogImageIds"), "catalogImageIds", MAX_MEDIA);
        Set<String> amenityIds = new LinkedHashSet<>(ids(body.get("amenityIds"), "amenityIds", MAX_AMENITIES));
        ArrayNode menuItems = itemsBody(body.get("menuItems"), "menuItems");
        ArrayNode catalogItems = itemsBody(body.get("catalogItems"), "catalogItems");
        ObjectNode extras = mapper.createObjectNode();
        extras.set("openingHours", hours);
        extras.set("catalogImageIds", mapper.valueToTree(catalogImages));
        extras.set("menuItems", menuItems);
        extras.set("catalogItems", catalogItems);

        requireOfficialManager(fanpage, placeId, actor);
        return transactions.execute(status -> {
            PlaceWriteGuard.requireOpen(repository.placeForUpdate(placeId).orElse(null));
            Set<String> known = repository.knownAmenities(amenityIds);
            if (!known.containsAll(amenityIds)) {
                Set<String> unknown = new TreeSet<>(amenityIds);
                unknown.removeAll(known);
                fail(422, "UNKNOWN_AMENITY", "Unknown amenity", Map.of("amenityIds", List.copyOf(unknown)));
            }
            repository.upsertSelfDeclared(placeId, fanpage, json(slots), json(menuImages), json(gallery), actor, clock.instant());
            repository.setProfileExtras(placeId, json(extras));
            repository.replaceAmenities(placeId, amenityIds);
            return webProfileView(placeId, true, fanpage);
        });
    }

    private ArrayNode itemsBody(JsonNode node, String field) {
        ArrayNode items = mapper.createArrayNode();
        if (node == null || node.isNull()) return items;
        if (!node.isArray() || node.size() > MAX_ITEMS) invalid(field);
        for (JsonNode item : node) {
            if (!item.isObject()) invalid(field);
            String name = text(item.get("name"));
            if (name == null || name.isBlank() || name.length() > 255) invalid(field);
            ObjectNode clean = items.addObject().put("name", name.strip());
            JsonNode price = item.get("price");
            if (price != null && !price.isNull()) {
                if (!price.isNumber() || price.doubleValue() < 0 || !Double.isFinite(price.doubleValue())) invalid(field);
                clean.put("price", price.decimalValue());
            }
            for (String optional : List.of("currency", "description", "mediaId")) {
                JsonNode value = item.get(optional);
                if (value == null || value.isNull()) continue;
                String stringValue = text(value);
                if (stringValue == null || stringValue.length() > (optional.equals("description") ? 1000 : 255)) invalid(field);
                if (!stringValue.isBlank()) clean.put(optional, stringValue.strip());
            }
        }
        return items;
    }

    private List<Map<String, Object>> images(JsonNode ids) {
        List<Map<String, Object>> images = new ArrayList<>();
        if (ids != null && ids.isArray()) {
            for (JsonNode id : ids) {
                String url = mediaUrl(id.asText());
                if (url != null) images.add(Map.of("mediaId", id.asText(), "url", url));
            }
        }
        return images;
    }

    private List<Map<String, Object>> items(JsonNode items) {
        List<Map<String, Object>> result = new ArrayList<>();
        if (items == null || !items.isArray()) return result;
        for (JsonNode item : items) {
            Map<String, Object> view = new LinkedHashMap<>();
            view.put("name", item.path("name").asText());
            view.put("price", item.hasNonNull("price") ? item.get("price").decimalValue() : null);
            view.put("currency", item.hasNonNull("currency") ? item.get("currency").asText() : null);
            view.put("description", item.hasNonNull("description") ? item.get("description").asText() : null);
            String mediaId = item.hasNonNull("mediaId") ? item.get("mediaId").asText() : null;
            view.put("mediaId", mediaId);
            view.put("imageUrl", mediaId == null ? null : mediaUrl(mediaId));
            result.add(view);
        }
        return result;
    }

    /** The public URL media-service stores for the upload; null when it cannot be resolved (the image is then left out). */
    private String mediaUrl(String mediaId) {
        try {
            var response = media.get(mediaId);
            return response != null && response.success() && response.data() != null ? response.data().url() : null;
        } catch (RuntimeException unavailable) {
            return null;
        }
    }

    // ---------- validation & authorization ----------

    record SelfDeclared(ArrayNode openingHours, List<String> menuMediaIds, List<String> photoMediaIds,
                        Set<String> amenityIds) {}

    SelfDeclared selfDeclaredBody(JsonNode body) {
        if (body == null || !body.isObject()) fail(400, "BAD_REQUEST", "Body must be a JSON object");
        List<String> protectedFields = new ArrayList<>();
        List<String> unsupported = new ArrayList<>();
        body.fieldNames().forEachRemaining(field -> {
            if (PROTECTED_FIELDS.contains(field)) protectedFields.add(field);
            else if (!SELF_DECLARED_FIELDS.contains(field)) unsupported.add(field);
        });
        if (!protectedFields.isEmpty()) {
            fail(403, "CANONICAL_FIELD_REQUIRES_ADMIN_REVIEW",
                    "A Fanpage cannot change canonical Place data or community ratings; propose the change for admin review",
                    Map.of("fields", protectedFields));
        }
        if (!unsupported.isEmpty()) fail(400, "BAD_REQUEST", "Unsupported field", Map.of("fields", unsupported));
        return new SelfDeclared(openingHours(body.get("openingHours")),
                ids(body.get("menuMediaIds"), "menuMediaIds", MAX_MEDIA),
                ids(body.get("photoMediaIds"), "photoMediaIds", MAX_MEDIA),
                new LinkedHashSet<>(ids(body.get("amenityIds"), "amenityIds", MAX_AMENITIES)));
    }

    private ArrayNode openingHours(JsonNode node) {
        ArrayNode slots = mapper.createArrayNode();
        if (node == null || node.isNull()) return slots;
        if (!node.isArray() || node.size() > MAX_OPENING_SLOTS) invalid("openingHours");
        Set<String> seen = new HashSet<>();
        for (JsonNode slot : node) {
            if (!slot.isObject() || slot.size() != 3) invalid("openingHours");
            String day = text(slot.get("day"));
            String open = text(slot.get("open"));
            String close = text(slot.get("close"));
            if (day == null || !DAYS.contains(day) || open == null || !TIME.matcher(open).matches()
                    || close == null || !TIME.matcher(close).matches() || open.equals(close)) {
                invalid("openingHours");
            }
            if (!seen.add(day + open)) invalid("openingHours");
            slots.addObject().put("day", day).put("open", open).put("close", close);
        }
        return slots;
    }

    private static List<String> ids(JsonNode node, String field, int max) {
        List<String> ids = new ArrayList<>();
        if (node == null || node.isNull()) return ids;
        if (!node.isArray() || node.size() > max) invalid(field);
        Set<String> seen = new HashSet<>();
        for (JsonNode item : node) {
            String id = text(item);
            if (id == null || id.isBlank() || id.length() > 255 || !seen.add(id)) invalid(field);
            ids.add(id);
        }
        return ids;
    }

    private static String replyContent(JsonNode body) {
        if (body == null || !body.isObject() || body.size() != 1 || !body.has("content") || !body.get("content").isTextual()) {
            fail(400, "BAD_REQUEST", "Body must be {\"content\": \"...\"}");
        }
        String content = body.get("content").textValue().strip();
        if (content.isEmpty() || content.length() > MAX_REPLY_LENGTH) {
            fail(422, "INVALID_REPLY", "Reply must be 1–" + MAX_REPLY_LENGTH + " characters");
        }
        if (ProfanityFilter.containsProfanity(content)) {
            fail(422, "CONTENT_POLICY_VIOLATION", "Reply violates community guidelines");
        }
        return content;
    }

    /** 404 unless the row is a published REVIEW; returns its Place. */
    private static String publishedReviewPlace(Map<String, Object> row) {
        if (row == null || !"REVIEW".equals(row.get("post_type")) || !"PUBLISHED".equals(row.get("publish_status"))
                || row.get("place_id") == null) {
            fail(404, "RESOURCE_NOT_FOUND", "REVIEW not found");
        }
        return (String) row.get("place_id");
    }

    public void requireOfficialManager(String fanpageId, String placeId, String actor) {
        FanpagePlaceAccessClient.PlaceAccess access;
        try {
            access = fanpageAccess.get(fanpageId, placeId, actor);
        } catch (RuntimeException unavailable) {
            access = null;
            fail(503, "SERVICE_UNAVAILABLE", "Cannot verify the Fanpage right now; please retry");
        }
        if (access == null || !access.manager()) fail(403, "PERMISSION_DENIED", "You do not manage this Fanpage");
        if (!access.officialForPlace()) {
            fail(403, "PERMISSION_DENIED", "This Fanpage is not the Official Fanpage of the Place");
        }
    }

    private static void requireActor(String actor) {
        if (actor == null || actor.isBlank()) fail(401, "UNAUTHENTICATED", "Authentication required");
    }

    /** AC5: Fanpage actions need the Fanpage identity; a personal account cannot reply as the Fanpage. */
    private static String requireFanpageContext(String fanpageId) {
        if (fanpageId == null || fanpageId.isBlank()) {
            fail(400, "FANPAGE_CONTEXT_REQUIRED", "Send X-Fanpage-Id to act as the Official Fanpage");
        }
        return fanpageId.strip();
    }

    private String json(Object value) {
        try {
            return mapper.writeValueAsString(value);
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException(ex);
        }
    }

    private JsonNode parse(Object json) {
        try {
            return json == null ? mapper.createArrayNode() : mapper.readTree(json.toString());
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException(ex);
        }
    }

    private static String instant(Object value) {
        if (value instanceof Timestamp timestamp) return timestamp.toInstant().toString();
        if (value instanceof Instant at) return at.toString();
        if (value instanceof java.time.OffsetDateTime at) return at.toInstant().toString();
        return value == null ? null : value.toString();
    }

    private static String text(JsonNode node) {
        return node != null && node.isTextual() ? node.textValue() : null;
    }

    private static void invalid(String field) {
        fail(400, "BAD_REQUEST", "Invalid " + field);
    }

    private static void fail(int status, String code, String message) {
        throw new PostPayloadFailure(status, code, message);
    }

    private static void fail(int status, String code, String message, Map<String, Object> details) {
        throw new PostPayloadFailure(status, code, message, details);
    }
}
