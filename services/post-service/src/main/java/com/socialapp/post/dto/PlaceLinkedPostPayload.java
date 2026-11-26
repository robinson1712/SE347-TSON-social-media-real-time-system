package com.socialapp.post.dto;

import com.fasterxml.jackson.databind.JsonNode;

import java.util.HashSet;
import java.util.Optional;
import java.util.Set;

public final class PlaceLinkedPostPayload {
    private static final Set<String> TYPED_FIELDS = Set.of(
            "postType", "placeId", "placeProposalId", "visibility", "review", "mediaIds");
    private static final Set<String> FIELDS = Set.of(
            "postType", "placeId", "placeProposalId", "visibility", "review", "mediaIds", "content");

    private PlaceLinkedPostPayload() {}

    public static boolean isTyped(JsonNode body) {
        return TYPED_FIELDS.stream().anyMatch(body::has);
    }

    public static Optional<String> validationError(JsonNode body) {
        String type = body.path("postType").asText();
        if (!"SHARE".equals(type) && !"REVIEW".equals(type)) return Optional.of("INVALID_POST_PAYLOAD");
        boolean share = "SHARE".equals(type);
        if (body.has("placeId") == body.has("placeProposalId")
                || !nonblank(body.path(body.has("placeId") ? "placeId" : "placeProposalId"))) {
            return Optional.of("INVALID_PLACE_REFERENCE");
        }
        String visibility = body.path("visibility").asText();
        if (!"PUBLIC".equals(visibility) && !"FRIENDS".equals(visibility)) return Optional.of("INVALID_VISIBILITY");
        JsonNode content = body.path("content");
        JsonNode media = body.path("mediaIds");
        if (!onlyFields(body, FIELDS) || (share && body.has("review"))
                || (body.has("content") && !nonblank(content))
                || (body.has("mediaIds") && !validMedia(media))
                || (!body.has("content") && media.isEmpty())) return Optional.of("INVALID_POST_PAYLOAD");
        if (share) return Optional.empty();

        JsonNode review = body.path("review");
        // A REVIEW without an author score is a scoring error, not a shape error (AC2b).
        if (review.isMissingNode() || review.isNull()) return Optional.of("INVALID_REVIEW_SCORE");
        if (!review.isObject() || !onlyFields(review, Set.of("authorScore", "attributes"))) {
            return Optional.of("INVALID_POST_PAYLOAD");
        }
        if (!validScore(review.path("authorScore"))) return Optional.of("INVALID_REVIEW_SCORE");
        if (review.has("attributes") && !validAttributes(review.path("attributes"))) return Optional.of("INVALID_ATTRIBUTE");
        return Optional.empty();
    }

    public static Optional<String> visibilityPatchError(JsonNode body) {
        if (body == null || !body.isObject() || !onlyFields(body, Set.of("visibility", "expectedVersion"))) {
            return Optional.of("INVALID_POST_PAYLOAD");
        }
        String visibility = body.path("visibility").asText();
        if (!"PUBLIC".equals(visibility) && !"FRIENDS".equals(visibility)) {
            return Optional.of("INVALID_VISIBILITY");
        }
        JsonNode expectedVersion = body.path("expectedVersion");
        if (!expectedVersion.isNumber() || !expectedVersion.canConvertToExactIntegral()
                || !expectedVersion.canConvertToLong() || expectedVersion.longValue() < 1) {
            return Optional.of("INVALID_POST_PAYLOAD");
        }
        return Optional.empty();
    }

    /**
     * SharePatch (PB-02): expectedVersion plus at least one of content/mediaIds. Any other
     * field, notably placeId and postType which are immutable after publication, is refused.
     */
    public static Optional<String> sharePatchError(JsonNode body) {
        if (body == null || !body.isObject() || !onlyFields(body, Set.of("expectedVersion", "content", "mediaIds"))
                || !validVersion(body.path("expectedVersion"))
                || (!body.has("content") && !body.has("mediaIds"))
                || (body.has("content") && !nonblank(body.path("content")))
                || (body.has("mediaIds") && !validMedia(body.path("mediaIds")))) {
            return Optional.of("INVALID_POST_PAYLOAD");
        }
        return Optional.empty();
    }

    /**
     * ReviewPatch (PB-02): expectedVersion plus at least one of content/authorScore/attributes.
     * placeId and postType are immutable and therefore unknown fields here.
     */
    public static Optional<String> reviewPatchError(JsonNode body) {
        if (body == null || !body.isObject()
                || !onlyFields(body, Set.of("expectedVersion", "content", "authorScore", "attributes"))
                || !validVersion(body.path("expectedVersion"))
                || (!body.has("content") && !body.has("authorScore") && !body.has("attributes"))
                || (body.has("content") && !nonblank(body.path("content")))) {
            return Optional.of("INVALID_POST_PAYLOAD");
        }
        if (body.has("authorScore") && !validScore(body.path("authorScore"))) return Optional.of("INVALID_REVIEW_SCORE");
        if (body.has("attributes") && !validAttributes(body.path("attributes"))) return Optional.of("INVALID_ATTRIBUTE");
        return Optional.empty();
    }

    static boolean validVersion(JsonNode expectedVersion) {
        return expectedVersion.isNumber() && expectedVersion.canConvertToExactIntegral()
                && expectedVersion.canConvertToLong() && expectedVersion.longValue() >= 1;
    }

    private static boolean validMedia(JsonNode media) {
        if (!media.isArray() || media.size() > 20) return false;
        Set<String> ids = new HashSet<>();
        for (JsonNode id : media) {
            if (!nonblank(id) || !ids.add(id.textValue())) return false;
        }
        return true;
    }

    private static boolean validAttributes(JsonNode attributes) {
        if (!attributes.isArray() || attributes.size() > 12) return false;
        Set<String> attributeIds = new HashSet<>();
        for (JsonNode answer : attributes) {
            if (!answer.isObject() || !onlyFields(answer, Set.of("attributeId", "score"))
                    || !nonblank(answer.path("attributeId")) || !validScore(answer.path("score"))
                    || !attributeIds.add(answer.path("attributeId").textValue())) return false;
        }
        return true;
    }

    private static boolean validScore(JsonNode score) {
        return score.isNumber() && score.canConvertToExactIntegral() && score.canConvertToInt()
                && score.intValue() >= 1 && score.intValue() <= 5;
    }

    private static boolean nonblank(JsonNode field) {
        return field.isTextual() && !field.textValue().isBlank();
    }

    private static boolean onlyFields(JsonNode body, Set<String> allowed) {
        var fields = body.fieldNames();
        while (fields.hasNext()) {
            if (!allowed.contains(fields.next())) return false;
        }
        return true;
    }
}
