package com.socialapp.post.place;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.enums.Privacy;
import com.socialapp.common.exception.ForbiddenException;
import com.socialapp.common.exception.ResourceNotFoundException;
import com.socialapp.common.exception.ServiceUnavailableException;
import com.socialapp.common.exception.UnauthorizedException;
import com.socialapp.common.moderation.ProfanityFilter;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.post.client.MediaMetadataClient;
import com.socialapp.post.entity.Post;
import com.socialapp.post.repository.PostRepository;
import feign.FeignException;
import lombok.RequiredArgsConstructor;
import org.springframework.core.NestedExceptionUtils;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.ResultSetExtractor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;
import java.util.function.Supplier;

import static com.socialapp.post.place.PlaceRequestException.invalid;
import static com.socialapp.post.place.PlaceRequests.fields;
import static com.socialapp.post.place.PlaceRequests.ids;
import static com.socialapp.post.place.PlaceRequests.location;
import static com.socialapp.post.place.PlaceRequests.text;

@Service
@RequiredArgsConstructor
public class PlaceProposalService {
    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    private final MediaMetadataClient mediaClient;
    private final PostRepository posts;

    @Transactional
    public JsonNode create(JsonNode body, String key) {
        String actor = requireUser();
        fields(body, "name", "primaryCategoryId", "secondaryCategoryIds", "imageIds", "address", "latitude", "longitude");
        String name = text(body, "name", true);
        String primary = text(body, "primaryCategoryId", true);
        List<String> secondary = ids(body, "secondaryCategoryIds", 0, 20);
        List<String> images = ids(body, "imageIds", 1, 20);
        var point = location(body, false);
        return once(actor, "create-proposal", key, body, () -> {
            validateCategories(primary, secondary);
            for (String image : images) {
                var metadata = ownedMedia(image, actor);
                if (!metadata.contentType().startsWith("image/")) {
                    throw invalid("VALIDATION_ERROR", "Proposal attachments must be uploaded images");
                }
            }
            String id = UUID.randomUUID().toString();
            jdbc.update("""
                    INSERT INTO place_proposals
                        (id, proposer_id, name, primary_category_id, secondary_category_ids, image_ids, address, latitude, longitude)
                    VALUES (?, ?, ?, ?, ?::jsonb, ?::jsonb, ?, ?, ?)
                    """, id, actor, name, primary, json(secondary), json(images), point.address(), point.latitude(), point.longitude());
            return proposal(id, false);
        });
    }

    @Transactional
    public JsonNode decide(String id, JsonNode body, String key) {
        String admin = requireAdmin();
        fields(body, "decision", "location");
        if (!"APPROVE".equals(text(body, "decision", true))) {
            throw invalid("VALIDATION_ERROR", "Only approval is supported by this workflow");
        }
        return once(admin, "decide-proposal/" + id, key, body, () -> {
            Proposal proposal = proposal(id, true);
            if (!"PENDING".equals(proposal.status())) {
                throw conflict("PROPOSAL_ALREADY_DECIDED", "Proposal already decided");
            }
            var point = verifiedLocation(body.get("location"), proposal);
            String placeId = UUID.randomUUID().toString();
            jdbc.update("""
                    INSERT INTO places (id, name, primary_category_id, secondary_category_ids, address, latitude, longitude)
                    VALUES (?, ?, ?, ?::jsonb, ?, ?, ?)
                    """, placeId, proposal.name(), proposal.primaryCategoryId(), json(proposal.secondaryCategoryIds()),
                    point.address(), point.latitude(), point.longitude());
            jdbc.update("""
                    UPDATE place_proposals SET status = 'APPROVED', place_id = ?, decided_by = ?,
                        address = ?, latitude = ?, longitude = ? WHERE id = ?
                    """, placeId, admin, point.address(), point.latitude(), point.longitude(), id);
            return proposal(id, false);
        });
    }

    @Transactional
    public JsonNode createPendingReview(JsonNode body, String key) {
        String actor = requireUser();
        fields(body, "postType", "visibility", "placeId", "placeProposalId", "content", "mediaIds", "review");
        if (!"REVIEW".equals(text(body, "postType", true)) || body.has("placeId")) {
            throw invalid("VALIDATION_ERROR", "Expected a REVIEW with exactly one proposal link");
        }
        String proposalId = text(body, "placeProposalId", true);
        String visibility = text(body, "visibility", true);
        if (!Set.of("PUBLIC", "FRIENDS").contains(visibility)) {
            throw invalid("VALIDATION_ERROR", "Invalid REVIEW visibility");
        }
        String content = text(body, "content", false);
        List<String> media = ids(body, "mediaIds", 0, 20);
        if (content == null && media.isEmpty()) {
            throw invalid("VALIDATION_ERROR", "A REVIEW requires content or media");
        }
        if (ProfanityFilter.containsProfanity(content)) {
            throw invalid("VALIDATION_ERROR", "Content contains prohibited words");
        }
        JsonNode review = body.get("review");
        fields(review, "authorScore", "attributes");
        JsonNode score = review.path("authorScore");
        if (!validScore(score)) {
            throw invalid("INVALID_REVIEW_SCORE", "Author score must be an integer from 1 to 5");
        }
        JsonNode attributes = review.get("attributes");
        if (attributes != null) {
            if (!attributes.isArray() || attributes.size() > 12) {
                throw invalid("VALIDATION_ERROR", "Invalid REVIEW attributes");
            }
            Set<String> attributeIds = new HashSet<>();
            for (JsonNode answer : attributes) {
                fields(answer, "attributeId", "score");
                JsonNode answerScore = answer.path("score");
                if (!attributeIds.add(text(answer, "attributeId", true)) || !validScore(answerScore)) {
                    throw invalid("VALIDATION_ERROR", "Invalid or duplicate REVIEW attribute");
                }
            }
        }
        return once(actor, "create-pending-review", key, body, () -> {
            Proposal linked = proposal(proposalId, true);
            if (!"PENDING".equals(linked.status())) {
                throw invalid("VALIDATION_ERROR", "The place proposal is no longer pending");
            }
            List<String> urls = media.stream().map(id -> ownedMedia(id, actor).url()).toList();
            Post saved = posts.save(Post.builder().authorId(actor).content(content).mediaUrls(urls)
                    .privacy(Privacy.valueOf(visibility)).placeProposalId(proposalId)
                    .postType("REVIEW").publishStatus(Post.PENDING_PLACE).placeReview(json(review)).build());
            // Pending records are intentionally absent from the POST_CREATED and tag events.
            return Map.of("postId", saved.getId(), "postType", "REVIEW", "visibility", visibility,
                    "placeProposalId", proposalId, "publishStatus", Post.PENDING_PLACE, "editCount", 0, "version", 1);
        });
    }

    public Place byId(String id) {
        return jdbc.query("SELECT * FROM places WHERE id = ?", (rs, row) -> new Place(
                rs.getString("id"), rs.getString("name"), rs.getString("primary_category_id"),
                jsonIds(rs.getString("secondary_category_ids")), rs.getString("business_status"),
                rs.getString("record_status"), new PlaceRequests.Location(rs.getString("address"),
                rs.getDouble("latitude"), rs.getDouble("longitude"))), id).stream().findFirst()
                .orElseThrow(() -> new ResourceNotFoundException("Place not found"));
    }

    public PlaceRating rating(String placeId) {
        // PB-21 adds community votes, publication timestamps and versioned summaries.
        // Current REVIEW data has only the author's score (P = A, w = 1).
        return jdbc.query("""
                SELECT author_id, place_review FROM posts
                WHERE place_id = ? AND post_type = 'REVIEW' AND publish_status = 'PUBLISHED'
                    AND privacy IN ('PUBLIC', 'FRIENDS') AND place_review IS NOT NULL
                ORDER BY created_at DESC NULLS LAST, id DESC
                """, rs -> {
            Set<String> authors = new HashSet<>();
            long total = 0;
            while (rs.next()) {
                String author = rs.getString("author_id");
                if (authors.contains(author)) continue;
                try {
                    JsonNode score = mapper.readTree(rs.getString("place_review")).path("authorScore");
                    if (validScore(score)) {
                        authors.add(author);
                        total += score.intValue();
                    }
                } catch (JsonProcessingException ignored) {
                    // A malformed stored score cannot contribute to R.
                }
            }
            int count = authors.size();
            return new PlaceRating(placeId, count == 0 ? null : (double) total / count, count, 1);
        }, placeId);
    }

    public record PlaceRating(String placeId, @JsonInclude(JsonInclude.Include.ALWAYS) Double rating,
                              int nReview, int summaryVersion) {}

    @Transactional
    public Place updatePlace(String id, JsonNode body) {
        requireAdmin();
        fields(body, "name", "primaryCategoryId", "secondaryCategoryIds", "businessStatus", "location");
        if (body.isEmpty()) throw invalid("VALIDATION_ERROR", "No Place fields to update");
        jdbc.query("SELECT id FROM places WHERE id = ? FOR UPDATE", (ResultSetExtractor<Void>) rs -> null, id);
        Place old = byId(id);
        String name = body.has("name") ? text(body, "name", true) : old.name();
        String primary = body.has("primaryCategoryId") ? text(body, "primaryCategoryId", true) : old.primaryCategoryId();
        List<String> secondary = body.has("secondaryCategoryIds")
                ? ids(body, "secondaryCategoryIds", 0, 20) : old.secondaryCategoryIds();
        String status = body.has("businessStatus") ? text(body, "businessStatus", true) : old.businessStatus();
        if (!Set.of("ACTIVE", "TEMPORARILY_CLOSED", "PERMANENTLY_CLOSED").contains(status)) {
            throw invalid("VALIDATION_ERROR", "Invalid business status");
        }
        var point = body.has("location") ? verifiedLocation(body.get("location"), null) : old.location();
        validateCategories(primary, secondary);
        jdbc.update("""
                UPDATE places SET name = ?, primary_category_id = ?, secondary_category_ids = ?::jsonb,
                    business_status = ?, address = ?, latitude = ?, longitude = ? WHERE id = ?
                """, name, primary, json(secondary), status, point.address(), point.latitude(), point.longitude(), id);
        return byId(id);
    }

    static String requireAdmin() {
        String actor = requireUser();
        if (!isAdmin()) {
            throw new ForbiddenException("Only an administrator may manage places");
        }
        return actor;
    }

    static boolean isAdmin() {
        List<String> roles = CurrentUserContext.getRoles();
        return CurrentUserContext.isAuthenticated() && roles != null && roles.contains("ADMIN");
    }

    private static String requireUser() {
        String actor = CurrentUserContext.getUserId();
        if (actor == null || actor.isBlank()) throw new UnauthorizedException("Authentication required");
        return actor;
    }

    private PlaceRequests.Location verifiedLocation(JsonNode input, Proposal proposal) {
        if (input != null) {
            fields(input, "address", "latitude", "longitude");
            return location(input, true);
        }
        if (proposal == null || proposal.address() == null || proposal.latitude() == null || proposal.longitude() == null) {
            throw invalid("INVALID_LOCATION", "Approval requires a verified address and coordinates");
        }
        return new PlaceRequests.Location(proposal.address(), proposal.latitude(), proposal.longitude());
    }

    private void validateCategories(String primary, List<String> secondary) {
        if (secondary.contains(primary)) {
            throw invalid("VALIDATION_ERROR", "The primary category cannot also be a secondary category");
        }
        List<String> allowed = jdbc.queryForList("SELECT id FROM place_categories", String.class);
        if (!allowed.contains(primary) || !allowed.containsAll(secondary)) {
            throw invalid("VALIDATION_ERROR", "Unknown place category");
        }
    }

    private static boolean validScore(JsonNode score) {
        return score.isIntegralNumber() && score.canConvertToInt() && score.intValue() >= 1 && score.intValue() <= 5;
    }

    private MediaMetadataClient.MediaMetadata ownedMedia(String id, String actor) {
        ApiResponse<MediaMetadataClient.MediaMetadata> response;
        try {
            response = mediaClient.get(id);
        } catch (RuntimeException error) {
            if (error instanceof FeignException.NotFound
                    || NestedExceptionUtils.getMostSpecificCause(error) instanceof FeignException.NotFound) {
                throw invalid("VALIDATION_ERROR", "Image does not exist");
            }
            throw new ServiceUnavailableException("Could not verify the uploaded image");
        }
        var file = response == null || !response.success() ? null : response.data();
        if (file == null || !id.equals(file.id()) || !actor.equals(file.ownerId())
                || file.contentType() == null || file.url() == null || file.url().isBlank()) {
            throw invalid("VALIDATION_ERROR", "Each attachment must be an uploaded file the requester owns");
        }
        return file;
    }

    private Proposal proposal(String id, boolean lock) {
        String sql = "SELECT * FROM place_proposals WHERE id = ?" + (lock ? " FOR UPDATE" : "");
        return jdbc.query(sql, (rs, row) -> mapProposal(rs), id)
                .stream().findFirst().orElseThrow(() -> new ResourceNotFoundException("Place proposal not found"));
    }

    private Proposal mapProposal(ResultSet rs) throws SQLException {
        return new Proposal(rs.getString("id"), rs.getString("status"), rs.getString("name"),
                rs.getString("primary_category_id"), jsonIds(rs.getString("secondary_category_ids")),
                jsonIds(rs.getString("image_ids")), rs.getString("address"), rs.getObject("latitude", Double.class),
                rs.getObject("longitude", Double.class), rs.getTimestamp("created_at").toInstant(),
                rs.getString("place_id"), rs.getString("rejection_reason"));
    }

    private JsonNode once(String actor, String operation, String key, JsonNode payload, Supplier<Object> create) {
        if (key == null || key.isBlank() || key.length() > 128) {
            throw new PlaceRequestException(HttpStatus.BAD_REQUEST, "BAD_REQUEST", "Idempotency-Key must contain 1 to 128 characters");
        }
        String digest = digest(json(canonical(payload)));
        // Transaction lock plus the primary key makes replay atomic across service instances.
        jdbc.query("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))", (ResultSetExtractor<Void>) rs -> null,
                json(List.of(actor, operation, key)));
        var previous = jdbc.query("""
                SELECT request_digest, response FROM place_idempotency_results
                WHERE actor_id = ? AND operation = ? AND request_key = ?
                """, (rs, row) -> new SavedResult(rs.getString(1), rs.getString(2)), actor, operation, key);
        if (!previous.isEmpty()) {
            SavedResult stored = previous.get(0);
            if (!digest.equals(stored.digest())) {
                throw conflict("IDEMPOTENCY_KEY_REUSED", "Idempotency-Key already used for a different payload");
            }
            return parse(stored.response());
        }
        String response = json(create.get());
        jdbc.update("""
                INSERT INTO place_idempotency_results (actor_id, operation, request_key, request_digest, response)
                VALUES (?, ?, ?, ?, ?::jsonb)
                """, actor, operation, key, digest, response);
        return parse(response);
    }

    private Object canonical(JsonNode node) {
        if (node.isObject()) {
            Map<String, Object> fields = new TreeMap<>();
            node.fields().forEachRemaining(field -> fields.put(field.getKey(), canonical(field.getValue())));
            return fields;
        }
        if (node.isArray()) {
            List<Object> values = new ArrayList<>();
            node.forEach(item -> values.add(canonical(item)));
            return values;
        }
        return node;
    }

    private String digest(String payload) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(payload.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException error) {
            throw new IllegalStateException(error);
        }
    }

    private static PlaceRequestException conflict(String code, String message) {
        return new PlaceRequestException(HttpStatus.CONFLICT, code, message);
    }

    private String json(Object value) {
        try {
            return mapper.writeValueAsString(value);
        } catch (JsonProcessingException error) {
            throw new IllegalStateException("Could not encode proposal data", error);
        }
    }

    private JsonNode parse(String value) {
        try {
            return mapper.readTree(value);
        } catch (JsonProcessingException error) {
            throw new IllegalStateException("Could not read stored proposal data", error);
        }
    }

    private List<String> jsonIds(String value) {
        List<String> ids = new ArrayList<>();
        parse(value).forEach(id -> ids.add(id.textValue()));
        return List.copyOf(ids);
    }

    private record SavedResult(String digest, String response) {}

    @JsonInclude(JsonInclude.Include.NON_NULL)
    private record Proposal(String id, String status, String name, String primaryCategoryId,
                            List<String> secondaryCategoryIds, List<String> imageIds, String address,
                            Double latitude, Double longitude, Instant createdAt, String placeId, String rejectionReason) {}

    public record Place(String id, String name, String primaryCategoryId, List<String> secondaryCategoryIds,
                        String businessStatus, String recordStatus, PlaceRequests.Location location) {}
}
