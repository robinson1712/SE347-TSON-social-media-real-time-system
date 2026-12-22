package com.socialapp.post.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.event.PostCreatedEvent;
import com.socialapp.common.moderation.ProfanityFilter;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.post.client.PostAccountClient;
import com.socialapp.post.client.PostAuthorDisplayNameClient;
import com.socialapp.post.client.PostMediaClient;
import com.socialapp.post.client.PostRelationshipClient;
import com.socialapp.post.dto.PlaceLinkedPostPayload;
import com.socialapp.post.repository.PlaceLinkedPostRepository;
import com.socialapp.post.repository.PlaceSummaryRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

@Service
public class PlaceLinkedPostService {
    private final PlaceLinkedPostRepository posts;
    private final PostMediaClient media;
    private final PostAccountClient accounts;
    private final PostRelationshipClient relationships;
    private final ObjectMapper mapper;
    private final Clock clock;
    private final PlaceSummaryRepository summaries;
    private PostAuthorDisplayNameClient authorDisplayNames;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    void setAuthorDisplayNames(PostAuthorDisplayNameClient authorDisplayNames) {
        this.authorDisplayNames = authorDisplayNames;
    }

    private String resolveDisplayName(String authorId) {
        if (authorDisplayNames == null || authorId == null || authorId.isBlank()) {
            return null;
        }
        try {
            Map<String, String> fetched = authorDisplayNames.getDisplayNames(authorId.trim());
            if (fetched == null) return null;
            String name = fetched.get(authorId.trim());
            return (name != null && !name.isBlank()) ? name.trim() : null;
        } catch (RuntimeException ex) {
            return null;
        }
    }

    @org.springframework.beans.factory.annotation.Autowired
    public PlaceLinkedPostService(PlaceLinkedPostRepository posts, PostMediaClient media, PostAccountClient accounts,
                                  PostRelationshipClient relationships, ObjectMapper mapper,
                                  PlaceSummaryRepository summaries) {
        this(posts, media, accounts, relationships, mapper, Clock.systemUTC(), summaries);
    }

    PlaceLinkedPostService(PlaceLinkedPostRepository posts, PostMediaClient media, PostAccountClient accounts,
                           PostRelationshipClient relationships, ObjectMapper mapper, Clock clock) {
        this(posts, media, accounts, relationships, mapper, clock, null);
    }

    PlaceLinkedPostService(PlaceLinkedPostRepository posts, PostMediaClient media, PostAccountClient accounts,
                           PostRelationshipClient relationships, ObjectMapper mapper, Clock clock,
                           PlaceSummaryRepository summaries) {
        this.summaries = summaries;
        this.posts = posts;
        this.media = media;
        this.accounts = accounts;
        this.relationships = relationships;
        this.mapper = mapper;
        this.clock = clock;
    }

    @Transactional
    public JsonNode create(JsonNode body, String key) {
        String actor = CurrentUserContext.getUserId();
        if (actor == null || actor.isBlank()) fail(401, "UNAUTHENTICATED", "Authentication required");
        PlaceLinkedPostPayload.validationError(body).ifPresent(code -> fail(422, code, "Invalid place-linked Post payload"));
        if (key == null || key.isBlank() || key.length() > 128) fail(400, "BAD_REQUEST", "Idempotency-Key is required (1–128 characters)");
        var account = AccountVerification.fetch(accounts, actor);
        if (account == null || !account.success() || account.data() == null
                || !actor.equals(account.data().id()) || !"ACTIVE".equals(account.data().status())) {
            fail(403, "PERMISSION_DENIED", "Account is not active");
        }
        String hash = hash(canonical(body));
        posts.lock("create-post:" + actor + ":" + key);
        var replay = posts.replay(actor, key);
        if (replay.isPresent()) {
            if (!hash.equals(replay.get().get("request_hash"))) fail(409, "IDEMPOTENCY_KEY_REUSED", "Key already used with another payload");
            return parse((String) replay.get().get("body"));
        }

        boolean review = "REVIEW".equals(body.path("postType").textValue());
        boolean pending = body.has("placeProposalId");
        String proposalId = pending ? body.get("placeProposalId").textValue() : null;
        String place = pending ? null : body.get("placeId").textValue();
        if (pending) {
            var proposal = posts.proposal(proposalId)
                    .orElseThrow(() -> new PostPayloadFailure(404, "RESOURCE_NOT_FOUND", "Proposal not found"));
            if (!actor.equals(proposal.get("proposer_id"))) fail(403, "PERMISSION_DENIED", "Proposal belongs to another user");
            if (!"PENDING".equals(proposal.get("status"))) fail(409, "PROPOSAL_ALREADY_DECIDED", "Proposal is no longer pending");
        } else {
            var target = posts.place(place)
                    .orElseThrow(() -> new PostPayloadFailure(404, "PLACE_NOT_FOUND", "Place not found"));
            PlaceWriteGuard.require(target, review ? PlaceWriteGuard.Write.CREATE_REVIEW : PlaceWriteGuard.Write.CREATE_SHARE);
            if (review) {
                posts.lock("review:" + actor + ":" + place);
                posts.lastReview(actor, place).ifPresent(last -> {
                    Instant retryAt = last.plus(Duration.ofDays(30));
                    if (clock.instant().isBefore(retryAt)) {
                        throw new PostPayloadFailure(409, "REVIEW_COOLDOWN", "A REVIEW requires 30 days between publications", Map.of("retryAt", retryAt.toString()));
                    }
                });
            }
        }
        for (JsonNode answer : body.path("review").path("attributes")) {
            String attributeId = answer.get("attributeId").textValue();
            boolean allowed = pending
                    ? posts.attributeAllowedForProposal(proposalId, attributeId)
                    : posts.attributeAllowedForPlace(place, attributeId);
            if (!allowed) {
                fail(422, "INVALID_ATTRIBUTE", "Attribute does not belong to the Place categories");
            }
        }
        String content = body.path("content").asText(null);
        if (ProfanityFilter.containsProfanity(content)) fail(422, "INVALID_POST_PAYLOAD", "Content violates community guidelines");
        List<String> urls = new ArrayList<>();
        for (JsonNode id : body.path("mediaIds")) {
            com.socialapp.common.dto.ApiResponse<PostMediaClient.Media> response;
            try {
                response = media.get(id.textValue());
            } catch (PostPayloadFailure failure) {
                throw failure;
            } catch (RuntimeException failure) {
                for (Throwable cause = failure; cause != null; cause = cause.getCause()) {
                    if (cause instanceof feign.FeignException feign && feign.status() == 404) {
                        throw new PostPayloadFailure(422, "INVALID_POST_PAYLOAD", "Media not found");
                    }
                }
                throw new PostPayloadFailure(503, "SERVICE_UNAVAILABLE", "Cannot verify media right now, please retry");
            }
            if (response == null || !response.success() || response.data() == null) fail(422, "INVALID_POST_PAYLOAD", "Media not found");
            var file = response.data();
            if (!actor.equals(file.ownerId())) fail(403, "PERMISSION_DENIED", "Media belongs to another user");
            if (!id.textValue().equals(file.id()) || file.url() == null || file.url().isBlank()
                    || file.contentType() == null || !(file.contentType().startsWith("image/") || file.contentType().startsWith("video/"))) {
                fail(422, "INVALID_POST_PAYLOAD", "Invalid Post media");
            }
            urls.add(file.url());
        }
        String id = UUID.randomUUID().toString();
        Instant now = clock.instant();
        posts.insert(id, actor, body, urls, now);
        if (review && !pending && summaries != null) {
            summaries.recalculateRatingSummary(place);
            summaries.recalculateAttributeSummary(place);
        }
        var result = new LinkedHashMap<String, Object>();
        result.put("postId", id);
        result.put("postType", body.get("postType").textValue());
        result.put(pending ? "placeProposalId" : "placeId", body.get(pending ? "placeProposalId" : "placeId").textValue());
        result.put("visibility", body.get("visibility").textValue());
        result.put("publishStatus", pending ? "PENDING_PLACE" : "PUBLISHED");
        result.put("editCount", 0);
        result.put("remainingEdits", TypedEditSupport.MAX_EDITS);
        result.put("version", 1);
        JsonNode json = mapper.valueToTree(result);
        posts.remember(actor, key, hash, json.toString());
        if (!pending) posts.enqueue(id, serialize(new PostCreatedEvent(id, actor, null, null, body.get("visibility").textValue(), now)));
        return json;
    }

    @Transactional
    public JsonNode updateVisibility(String id, JsonNode body, String key) {
        String actor = CurrentUserContext.getUserId();
        if (actor == null || actor.isBlank()) fail(401, "UNAUTHENTICATED", "Authentication required");
        PlaceLinkedPostPayload.visibilityPatchError(body).ifPresent(code -> fail(422, code, "Invalid visibility patch payload"));
        if (key == null || key.isBlank() || key.length() > 128) fail(400, "BAD_REQUEST", "Idempotency-Key is required (1–128 characters)");
        var account = AccountVerification.fetch(accounts, actor);
        if (account == null || !account.success() || account.data() == null
                || !actor.equals(account.data().id()) || !"ACTIVE".equals(account.data().status())) {
            fail(403, "PERMISSION_DENIED", "Account is not active");
        }
        String hash = hash(id + ":" + canonical(body));
        posts.lock("patch-visibility:" + actor + ":" + key);
        var replay = posts.replay(actor, "UPDATE_POST_VISIBILITY", key);
        if (replay.isPresent()) {
            if (!hash.equals(replay.get().get("request_hash"))) fail(409, "IDEMPOTENCY_KEY_REUSED", "Key already used with another payload");
            return parse((String) replay.get().get("body"));
        }
        var row = posts.findForUpdate(id)
                .orElseThrow(() -> new PostPayloadFailure(404, "RESOURCE_NOT_FOUND", "Post not found"));
        boolean owner = actor.equals(row.get("author_id"));
        String status = (String) row.get("publish_status");
        if (!"PUBLISHED".equals(status)) {
            if (!owner || "DELETED".equals(status)) fail(404, "RESOURCE_NOT_FOUND", "Post not found");
            fail(409, "INVALID_POST_PAYLOAD", "Only published posts can change visibility");
        }
        if (!owner) fail(403, "PERMISSION_DENIED", "Only the author can change post visibility");
        String placeId = (String) row.get("place_id");
        PlaceWriteGuard.require(posts.place(placeId).orElse(null), PlaceWriteGuard.Write.EDIT);
        long currentVersion = ((Number) row.get("version")).longValue();
        long expectedVersion = body.get("expectedVersion").longValue();
        if (expectedVersion != currentVersion) {
            throw new PostPayloadFailure(409, "CONCURRENT_MODIFICATION", "Post version has changed", Map.of("currentVersion", currentVersion));
        }
        String currentVisibility = (String) row.get("privacy");
        String targetVisibility = body.get("visibility").textValue();
        if ("PUBLIC".equals(currentVisibility) && "FRIENDS".equals(targetVisibility)) {
            fail(409, "VISIBILITY_DOWNGRADE_NOT_ALLOWED", "Cannot change visibility from PUBLIC to FRIENDS after publication");
        }
        Map<String, Object> updated = row;
        if ("FRIENDS".equals(currentVisibility) && "PUBLIC".equals(targetVisibility)) {
            long nextVersion = posts.updateVisibility(id, "PUBLIC", clock.instant());
            updated = new LinkedHashMap<>(row);
            updated.put("privacy", "PUBLIC");
            updated.put("version", nextVersion);
        }
        JsonNode json = fullView(updated, id, actor, false, false);
        posts.remember(actor, "UPDATE_POST_VISIBILITY", key, hash, 200, json.toString());
        return json;
    }

    /**
     * Removes a SHARE/REVIEW without erasing it (publish_status = DELETED): the author removes their own
     * Post, an Admin removes a confirmed violation. A removed REVIEW stops counting at once and the Place
     * rating R falls back to the author's previous published REVIEW (PB-21 AC5). The creation ledger is
     * kept. Returns false for a legacy Post so the caller can handle it.
     */
    @Transactional
    public boolean removeIfTyped(String id) {
        var found = posts.findForUpdate(id);
        if (found.isEmpty()) return false;
        String actor = CurrentUserContext.getUserId();
        if (actor == null || actor.isBlank()) fail(401, "UNAUTHENTICATED", "Authentication required");
        var row = found.get();
        if ("DELETED".equals(row.get("publish_status"))) fail(404, "RESOURCE_NOT_FOUND", "Post not found");
        var roles = CurrentUserContext.getRoles();
        boolean admin = roles != null && roles.contains("ADMIN");
        if (!actor.equals(row.get("author_id")) && !admin) {
            fail(403, "PERMISSION_DENIED", "Only the author or an Admin can remove this Post");
        }
        remove(row);
        return true;
    }

    /** Moderation removal of a typed Post; idempotent. Returns false for a legacy Post. */
    @Transactional
    public boolean removeForModerationIfTyped(String id) {
        var found = posts.findForUpdate(id);
        if (found.isEmpty()) return false;
        if (!"DELETED".equals(found.get().get("publish_status"))) remove(found.get());
        return true;
    }

    private void remove(Map<String, Object> row) {
        boolean countedReview = "REVIEW".equals(row.get("post_type")) && "PUBLISHED".equals(row.get("publish_status"));
        posts.markDeleted((String) row.get("id"), clock.instant());
        if (countedReview && summaries != null) {
            String placeId = (String) row.get("place_id");
            summaries.recalculateRatingSummary(placeId);
            summaries.recalculateAttributeSummary(placeId);
        }
    }

    public Optional<JsonNode> read(String id, String viewer) {
        return posts.find(id).map(row -> {
            boolean owner = row.get("author_id").equals(viewer);
            String status = (String) row.get("publish_status");
            if (!"PUBLISHED".equals(status)) {
                if (!owner || "DELETED".equals(status)) fail(404, "RESOURCE_NOT_FOUND", "Post not found");
                return mapper.valueToTree(ownerState(row));
            }
            boolean mayRate = false;
            if (!owner) {
                if (viewer == null || viewer.isBlank()) {
                    if (!"PUBLIC".equals(row.get("privacy"))) fail(404, "RESOURCE_NOT_FOUND", "Post not found");
                } else {
                    var relationship = relationships.get((String) row.get("author_id"), viewer);
                    if (relationship == null || relationship.blocked()
                            || (!"PUBLIC".equals(row.get("privacy")) && !relationship.friends())) {
                        fail(404, "RESOURCE_NOT_FOUND", "Post not found");
                    }
                    // Reaching here means the viewer reads the REVIEW in full: PUBLIC or a Friend.
                    mayRate = "REVIEW".equals(row.get("post_type"));
                }
            }
            return fullView(row, id, viewer, mayRate, true);
        });
    }

    private JsonNode fullView(Map<String, Object> row, String id, String viewer, boolean mayRate, boolean enrichAuthorDisplayName) {
        var result = new LinkedHashMap<String, Object>();
        result.put("postId", id);
        result.put("postType", row.get("post_type"));
        result.put("visibility", row.get("privacy"));
        result.put("placeId", row.get("place_id"));
        result.put("publishStatus", "PUBLISHED");
        result.put("publishedAt", ((java.sql.Timestamp) row.get("published_at")).toInstant().toString());
        result.put("version", ((Number) row.get("version")).longValue());
        result.put("accessMode", "FULL");
        String authorId = (String) row.get("author_id");
        var author = new LinkedHashMap<String, Object>();
        author.put("id", authorId);
        if (enrichAuthorDisplayName && !"PROMOTION".equals(row.get("post_type"))) {
            String displayName = resolveDisplayName(authorId);
            if (displayName != null) {
                author.put("displayName", displayName);
            }
        }
        result.put("author", author);
        if (row.get("content") != null) result.put("content", row.get("content"));
        result.put("mediaUrls", posts.mediaUrls(id));
        boolean authenticated = viewer != null && !viewer.isBlank();
        boolean interactive = authenticated && posts.interactive((String) row.get("place_id"));
        result.put("permissions", Map.of("canViewAuthor", true, "canReact", interactive,
                "canComment", interactive, "canRate", interactive && mayRate));
        if ("REVIEW".equals(row.get("post_type"))) {
            result.put("review", Map.of("authorScore", row.get("author_score"), "attributes", posts.attributes(id)));
        }
        if ("PROMOTION".equals(row.get("post_type"))) {
            // PB-48 AC2/AC3: the publisher is the Fanpage, not the manager's account, and an ended promotion says so.
            posts.promotion(id).ifPresent(promotion -> {
                Instant startsAt = instantOrNull(promotion.get("starts_at"));
                Instant endsAt = instantOrNull(promotion.get("ends_at"));
                Instant expiredAt = instantOrNull(promotion.get("expired_at"));
                result.put("author", Map.of("id", promotion.get("fanpage_id"), "type", "FANPAGE"));
                var details = new LinkedHashMap<String, Object>();
                details.put("fanpageId", promotion.get("fanpage_id"));
                details.put("kind", promotion.get("kind"));
                details.put("startsAt", startsAt == null ? null : startsAt.toString());
                details.put("endsAt", endsAt == null ? null : endsAt.toString());
                details.put("status", FanpagePromotionService.status(clock.instant(), startsAt, endsAt, expiredAt));
                result.put("promotion", details);
            });
        }
        return mapper.valueToTree(result);
    }

    private static Instant instantOrNull(Object value) {
        if (value == null) return null;
        return value instanceof java.sql.Timestamp timestamp ? timestamp.toInstant() : (Instant) value;
    }

    private Map<String, Object> ownerState(Map<String, Object> row) {
        var state = new LinkedHashMap<String, Object>();
        state.put("postId", row.get("id"));
        state.put("postType", row.get("post_type"));
        state.put("visibility", row.get("privacy"));
        state.put(row.get("place_id") == null ? "placeProposalId" : "placeId",
                row.get("place_id") == null ? row.get("place_proposal_id") : row.get("place_id"));
        state.put("publishStatus", row.get("publish_status"));
        state.put("editCount", row.get("effective_edits"));
        state.put("version", row.get("version"));
        state.put("accessMode", "OWNER_STATE");
        if (row.get("discard_reason") != null) {
            state.put("discardReason", row.get("discard_reason"));
        }
        if (row.get("discard_retry_at") != null) {
            state.put("retryAt", ((java.sql.Timestamp) row.get("discard_retry_at")).toInstant().toString());
        }
        return state;
    }

    private String serialize(Object value) {
        try { return mapper.writeValueAsString(value); }
        catch (JsonProcessingException failure) { throw new IllegalStateException("Cannot serialize Post", failure); }
    }

    private JsonNode parse(String json) {
        try { return mapper.readTree(json); }
        catch (JsonProcessingException failure) { throw new IllegalStateException("Invalid stored Post response", failure); }
    }

    private String canonical(JsonNode node) {
        if (node.isObject()) {
            var sorted = new java.util.TreeMap<String, JsonNode>();
            node.fields().forEachRemaining(entry -> sorted.put(entry.getKey(), entry.getValue()));
            var result = mapper.createObjectNode();
            sorted.forEach((key, value) -> result.set(key, parse(canonical(value))));
            return result.toString();
        }
        if (node.isArray()) {
            var result = mapper.createArrayNode();
            node.forEach(value -> result.add(parse(canonical(value))));
            return result.toString();
        }
        return node.toString();
    }

    private String hash(String json) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(json.getBytes(StandardCharsets.UTF_8))); }
        catch (NoSuchAlgorithmException failure) { throw new IllegalStateException(failure); }
    }

    private static void fail(int status, String code, String message) { throw new PostPayloadFailure(status, code, message); }
}
