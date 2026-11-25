package com.socialapp.post.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.event.PostCreatedEvent;
import com.socialapp.common.moderation.ProfanityFilter;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.post.client.PostAccountClient;
import com.socialapp.post.client.PostMediaClient;
import com.socialapp.post.client.PostRelationshipClient;
import com.socialapp.post.dto.PlaceLinkedPostPayload;
import com.socialapp.post.repository.PlaceLinkedPostRepository;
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

    @org.springframework.beans.factory.annotation.Autowired
    public PlaceLinkedPostService(PlaceLinkedPostRepository posts, PostMediaClient media, PostAccountClient accounts,
                                  PostRelationshipClient relationships, ObjectMapper mapper) {
        this(posts, media, accounts, relationships, mapper, Clock.systemUTC());
    }

    PlaceLinkedPostService(PlaceLinkedPostRepository posts, PostMediaClient media, PostAccountClient accounts,
                           PostRelationshipClient relationships, ObjectMapper mapper, Clock clock) {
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
        var account = accounts.get(actor);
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
        String category;
        String place = pending ? null : body.get("placeId").textValue();
        if (pending) {
            var proposal = posts.proposal(body.get("placeProposalId").textValue())
                    .orElseThrow(() -> new PostPayloadFailure(404, "RESOURCE_NOT_FOUND", "Proposal not found"));
            if (!actor.equals(proposal.get("proposer_id"))) fail(403, "PERMISSION_DENIED", "Proposal belongs to another user");
            if (!"PENDING".equals(proposal.get("status"))) fail(409, "PROPOSAL_ALREADY_DECIDED", "Proposal is no longer pending");
            category = (String) proposal.get("primary_category_id");
        } else {
            var target = posts.place(place)
                    .orElseThrow(() -> new PostPayloadFailure(404, "PLACE_NOT_FOUND", "Place not found"));
            if (!"ACTIVE".equals(target.get("record_status"))) fail(404, "PLACE_NOT_FOUND", "Place not found");
            String status = (String) target.get("business_status");
            if (!"ACTIVE".equals(status) && !("TEMPORARILY_CLOSED".equals(status) && !review)) {
                throw new PostPayloadFailure(409, "PLACE_CLOSED", "Place does not allow this Post type", Map.of("businessStatus", status));
            }
            category = (String) target.get("primary_category_id");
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
            if (!posts.attributeAllowed(category, answer.get("attributeId").textValue())) {
                fail(422, "INVALID_ATTRIBUTE", "Attribute does not belong to the primary category");
            }
        }
        String content = body.path("content").asText(null);
        if (ProfanityFilter.containsProfanity(content)) fail(422, "INVALID_POST_PAYLOAD", "Content violates community guidelines");
        List<String> urls = new ArrayList<>();
        for (JsonNode id : body.path("mediaIds")) {
            com.socialapp.common.dto.ApiResponse<PostMediaClient.Media> response;
            try {
                response = media.get(id.textValue());
            } catch (RuntimeException failure) {
                for (Throwable cause = failure; cause != null; cause = cause.getCause()) {
                    if (cause instanceof feign.FeignException feign && feign.status() == 404) {
                        throw new PostPayloadFailure(422, "INVALID_POST_PAYLOAD", "Media not found");
                    }
                }
                throw failure;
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
        var result = new LinkedHashMap<String, Object>();
        result.put("postId", id);
        result.put("postType", body.get("postType").textValue());
        result.put(pending ? "placeProposalId" : "placeId", body.get(pending ? "placeProposalId" : "placeId").textValue());
        result.put("visibility", body.get("visibility").textValue());
        result.put("publishStatus", pending ? "PENDING_PLACE" : "PUBLISHED");
        result.put("editCount", 0);
        result.put("version", 1);
        JsonNode json = mapper.valueToTree(result);
        posts.remember(actor, key, hash, json.toString());
        if (!pending) posts.enqueue(id, serialize(new PostCreatedEvent(id, actor, null, null, body.get("visibility").textValue(), now)));
        return json;
    }

    public Optional<JsonNode> read(String id, String viewer) {
        return posts.find(id).map(row -> {
            boolean owner = row.get("author_id").equals(viewer);
            String status = (String) row.get("publish_status");
            if (!"PUBLISHED".equals(status)) {
                if (!owner || "DELETED".equals(status)) fail(404, "RESOURCE_NOT_FOUND", "Post not found");
                return mapper.valueToTree(ownerState(row));
            }
            if (!owner) {
                if (viewer == null || viewer.isBlank()) {
                    if (!"PUBLIC".equals(row.get("privacy"))) fail(404, "RESOURCE_NOT_FOUND", "Post not found");
                } else {
                    var relationship = relationships.get((String) row.get("author_id"), viewer);
                    if (relationship == null || relationship.blocked()
                            || (!"PUBLIC".equals(row.get("privacy")) && !relationship.friends())) {
                        fail(404, "RESOURCE_NOT_FOUND", "Post not found");
                    }
                }
            }
            var result = new LinkedHashMap<String, Object>();
            result.put("postId", id);
            result.put("postType", row.get("post_type"));
            result.put("visibility", row.get("privacy"));
            result.put("placeId", row.get("place_id"));
            result.put("publishStatus", "PUBLISHED");
            result.put("publishedAt", ((java.sql.Timestamp) row.get("published_at")).toInstant().toString());
            result.put("accessMode", "FULL");
            result.put("author", Map.of("id", row.get("author_id")));
            if (row.get("content") != null) result.put("content", row.get("content"));
            result.put("mediaUrls", posts.mediaUrls(id));
            boolean authenticated = viewer != null && !viewer.isBlank();
            boolean interactive = authenticated && posts.interactive((String) row.get("place_id"));
            result.put("permissions", Map.of("canViewAuthor", true, "canReact", interactive,
                    "canComment", interactive, "canRate", false));
            if ("REVIEW".equals(row.get("post_type"))) {
                result.put("review", Map.of("authorScore", row.get("author_score"), "attributes", posts.attributes(id)));
            }
            return mapper.valueToTree(result);
        });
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
