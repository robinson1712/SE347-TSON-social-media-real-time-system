package com.socialapp.post.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.post.client.PostAccountClient;
import com.socialapp.post.client.PostMediaClient;
import com.socialapp.post.repository.PlaceLinkedPostRepository;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.TreeMap;

/**
 * Shared lock pattern for the typed edit endpoints (PB-53 SHARE, PB-22 REVIEW):
 * authenticated active author, Idempotency-Key replay, row lock + expectedVersion,
 * Place status at write time, and an edit ceiling where a no-op never spends an edit.
 */
@Component
public class TypedEditSupport {
    public static final int MAX_EDITS = 2;

    private final PlaceLinkedPostRepository posts;
    private final PostAccountClient accounts;
    private final PostMediaClient media;
    private final ObjectMapper mapper;

    public TypedEditSupport(PlaceLinkedPostRepository posts, PostAccountClient accounts, PostMediaClient media, ObjectMapper mapper) {
        this.posts = posts;
        this.accounts = accounts;
        this.media = media;
        this.mapper = mapper;
    }

    /** Context of one edit request after authentication and idempotency checks. */
    public record Edit(String actor, String operation, String key, String hash, Optional<JsonNode> replay) {}

    public Edit begin(String operation, String id, JsonNode body, String key) {
        String actor = CurrentUserContext.getUserId();
        if (actor == null || actor.isBlank()) fail(401, "UNAUTHENTICATED", "Authentication required");
        if (key == null || key.isBlank() || key.length() > 128) fail(400, "BAD_REQUEST", "Idempotency-Key is required (1–128 characters)");
        var account = AccountVerification.fetch(accounts, actor);
        if (account == null || !account.success() || account.data() == null
                || !actor.equals(account.data().id()) || !"ACTIVE".equals(account.data().status())) {
            fail(403, "PERMISSION_DENIED", "Account is not active");
        }
        String hash = hash(id + ":" + canonical(body));
        posts.lock(operation + ":" + actor + ":" + key);
        var stored = posts.replay(actor, operation, key);
        if (stored.isPresent()) {
            if (!hash.equals(stored.get().get("request_hash"))) fail(409, "IDEMPOTENCY_KEY_REUSED", "Key already used with another payload");
            return new Edit(actor, operation, key, hash, Optional.of(parse((String) stored.get().get("body"))));
        }
        return new Edit(actor, operation, key, hash, Optional.empty());
    }

    /**
     * Locks the Post row and checks, in this order: type and author, Place status now,
     * expectedVersion. Returns the locked row.
     */
    public Map<String, Object> lockOwnedPublished(String id, String postType, String actor, long expectedVersion) {
        var row = posts.findForUpdate(id).orElse(null);
        if (row == null || !postType.equals(row.get("post_type"))) fail(404, "RESOURCE_NOT_FOUND", postType + " not found");
        boolean owner = actor.equals(row.get("author_id"));
        String status = (String) row.get("publish_status");
        if (!"PUBLISHED".equals(status)) {
            if (!owner || "DELETED".equals(status)) fail(404, "RESOURCE_NOT_FOUND", postType + " not found");
            fail(409, "INVALID_POST_PAYLOAD", "Only published posts can be edited");
        }
        if (!owner) fail(403, "PERMISSION_DENIED", "Only the author can edit this " + postType);
        PlaceWriteGuard.require(posts.place((String) row.get("place_id")).orElse(null), PlaceWriteGuard.Write.EDIT);
        long currentVersion = ((Number) row.get("version")).longValue();
        if (expectedVersion != currentVersion) {
            throw new PostPayloadFailure(409, "CONCURRENT_MODIFICATION", "Post version has changed",
                    Map.of("currentVersion", currentVersion, "editCount", editCount(row)));
        }
        return row;
    }

    public void requireEditLeft(Map<String, Object> row, String limitCode) {
        if (editCount(row) >= MAX_EDITS) {
            throw new PostPayloadFailure(409, limitCode, "Both edits have already been used",
                    Map.of("currentVersion", ((Number) row.get("version")).longValue(), "editCount", editCount(row)));
        }
    }

    public static int editCount(Map<String, Object> row) {
        Object count = row.get("effective_edits");
        return count == null ? 0 : ((Number) count).intValue();
    }

    public JsonNode remember(Edit edit, Map<String, Object> result) {
        JsonNode json = mapper.valueToTree(result);
        posts.remember(edit.actor(), edit.operation(), edit.key(), edit.hash(), 200, json.toString());
        // Re-read like a replay does, so the first answer and every retry are the same JSON value.
        return parse(json.toString());
    }

    /** Resolves owned image/video media to their stored URLs, same rules as Post creation. */
    public List<String> resolveMedia(String actor, JsonNode ids) {
        List<String> urls = new ArrayList<>();
        for (JsonNode id : ids) {
            ApiResponse<PostMediaClient.Media> response;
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
        return urls;
    }

    private String canonical(JsonNode node) {
        if (node.isObject()) {
            var sorted = new TreeMap<String, JsonNode>();
            node.fields().forEachRemaining(entry -> sorted.put(entry.getKey(), entry.getValue()));
            var result = mapper.createObjectNode();
            sorted.forEach((name, value) -> result.set(name, parse(canonical(value))));
            return result.toString();
        }
        if (node.isArray()) {
            var result = mapper.createArrayNode();
            node.forEach(value -> result.add(parse(canonical(value))));
            return result.toString();
        }
        return node.toString();
    }

    private JsonNode parse(String json) {
        try { return mapper.readTree(json); }
        catch (JsonProcessingException failure) { throw new IllegalStateException("Invalid stored response", failure); }
    }

    private static String hash(String json) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(json.getBytes(StandardCharsets.UTF_8))); }
        catch (NoSuchAlgorithmException failure) { throw new IllegalStateException(failure); }
    }

    static void fail(int status, String code, String message) {
        throw new PostPayloadFailure(status, code, message);
    }
}
