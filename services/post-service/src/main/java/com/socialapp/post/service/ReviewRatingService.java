package com.socialapp.post.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.post.client.PostRelationshipClient;
import com.socialapp.post.dto.ReviewRatingResponse;
import com.socialapp.post.repository.PlaceSummaryRepository;
import com.socialapp.post.repository.ReviewRatingRepository;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.util.HexFormat;
import java.util.Map;

/**
 * Community rating of REVIEW posts (PB-21).
 *
 * <ul>
 *   <li>One current vote per (REVIEW, User): a new PUT replaces the score, the count n stays.</li>
 *   <li>Only a personal account rates: the author (SELF_RATING_NOT_ALLOWED) and a Fanpage
 *       identity (403) never do. No check-in is required.</li>
 *   <li>Every vote recalculates the Place rating R from the latest REVIEW of each author.</li>
 * </ul>
 */
@Slf4j
@Service
public class ReviewRatingService {
    private final ReviewRatingRepository ratings;
    private final ReviewRatingAccessService access;
    private final PlaceSummaryRepository summaries;
    private final PostRelationshipClient relationships;
    private final ObjectMapper mapper;
    private final Clock clock;

    @Autowired
    public ReviewRatingService(ReviewRatingRepository ratings, ReviewRatingAccessService access,
                               PlaceSummaryRepository summaries, PostRelationshipClient relationships,
                               ObjectMapper mapper) {
        this(ratings, access, summaries, relationships, mapper, Clock.systemUTC());
    }

    public ReviewRatingService(ReviewRatingRepository ratings, ReviewRatingAccessService access,
                               PlaceSummaryRepository summaries, PostRelationshipClient relationships,
                               ObjectMapper mapper, Clock clock) {
        this.ratings = ratings;
        this.access = access;
        this.summaries = summaries;
        this.relationships = relationships;
        this.mapper = mapper;
        this.clock = clock;
    }

    @Transactional
    public ReviewRatingResponse rate(String reviewId, String raterId, JsonNode body, String key, String actingFanpageId) {
        if (raterId == null || raterId.isBlank()) fail(401, "UNAUTHENTICATED", "Authentication required");
        if (actingFanpageId != null && !actingFanpageId.isBlank()) {
            // A Fanpage never rates; its managers rate with their own personal account.
            fail(403, "PERMISSION_DENIED", "Fanpage không được chấm điểm REVIEW; hãy dùng tài khoản cá nhân.");
        }
        if (key == null || key.isBlank() || key.length() > 128) {
            fail(400, "BAD_REQUEST", "Idempotency-Key is required (1–128 characters)");
        }
        int score = score(body);
        String operation = "community-rating:" + reviewId;
        String hash = hash(String.valueOf(score));
        ratings.lock("community-rating:" + raterId + ":" + key);
        var replay = ratings.replay(raterId, operation, key);
        if (replay.isPresent()) {
            if (!hash.equals(replay.get().get("request_hash"))) {
                fail(409, "IDEMPOTENCY_KEY_REUSED", "Key already used with another payload");
            }
            return parse((String) replay.get().get("body"));
        }
        access.assertCanRateReview(reviewId, raterId);
        Map<String, Object> review = ratings.review(reviewId)
                .orElseThrow(() -> new PostPayloadFailure(404, "RESOURCE_NOT_FOUND", "Review not found"));
        String placeId = (String) review.get("place_id");
        ratings.upsert(reviewId, raterId, score, clock.instant());
        summaries.recalculateRatingSummary(placeId);
        var result = summary(reviewId, review, raterId);
        ratings.remember(raterId, operation, key, hash, serialize(result));
        return result;
    }

    /**
     * Readable by whoever may read the REVIEW: its author, anyone for a PUBLIC REVIEW, and outsiders
     * of a FRIENDS REVIEW through its anonymous projection. A Block hides it. {@code myScore} is only
     * returned for the viewer's personal account, never under a Fanpage context.
     */
    @Transactional(readOnly = true)
    public ReviewRatingResponse summary(String reviewId, String viewerId, String actingFanpageId) {
        String viewer = viewerId == null || viewerId.isBlank() ? null : viewerId;
        Map<String, Object> review = ratings.review(reviewId)
                .filter(row -> "PUBLISHED".equals(row.get("publish_status")))
                .orElseThrow(() -> new PostPayloadFailure(404, "RESOURCE_NOT_FOUND", "Review not found"));
        String authorId = (String) review.get("author_id");
        if (viewer != null && !viewer.equals(authorId)) {
            PostRelationshipClient.Relationship relationship = relationship(authorId, viewer);
            if (relationship == null || relationship.blocked()) {
                fail(404, "RESOURCE_NOT_FOUND", "Review not found");
            }
        }
        boolean personal = actingFanpageId == null || actingFanpageId.isBlank();
        return summary(reviewId, review, personal ? viewer : null);
    }

    private ReviewRatingResponse summary(String reviewId, Map<String, Object> review, String viewer) {
        var stats = ratings.stats(reviewId);
        Integer myScore = viewer == null ? null : ratings.score(reviewId, viewer).orElse(null);
        return ReviewRatingResponse.of(reviewId, ((Number) review.get("author_score")).intValue(), stats.count(),
                stats.average(), myScore, ratings.summaryVersion((String) review.get("place_id")));
    }

    private static int score(JsonNode body) {
        if (body == null || !body.isObject()) fail(400, "BAD_REQUEST", "Expected a JSON object");
        var fields = body.fieldNames();
        while (fields.hasNext()) {
            if (!"score".equals(fields.next())) fail(400, "BAD_REQUEST", "Only score can be sent");
        }
        JsonNode score = body.get("score");
        if (score == null || !score.isIntegralNumber() || !score.canConvertToInt()
                || score.intValue() < 1 || score.intValue() > 5) {
            fail(422, "INVALID_REVIEW_SCORE", "Điểm phải là số nguyên từ 1 đến 5.");
        }
        return score.intValue();
    }

    private PostRelationshipClient.Relationship relationship(String authorId, String viewerId) {
        if (relationships == null) return null;
        try {
            return relationships.get(authorId, viewerId);
        } catch (RuntimeException failure) {
            log.warn("Failed to resolve relationship for rating summary ({} -> {}); failing closed: {}",
                    authorId, viewerId, failure.getMessage());
            return null;
        }
    }

    private String serialize(Object value) {
        try { return mapper.writeValueAsString(value); }
        catch (JsonProcessingException failure) { throw new IllegalStateException("Cannot serialize rating", failure); }
    }

    private ReviewRatingResponse parse(String json) {
        try { return mapper.readValue(json, ReviewRatingResponse.class); }
        catch (JsonProcessingException failure) { throw new IllegalStateException("Invalid stored rating response", failure); }
    }

    private static String hash(String value) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException failure) { throw new IllegalStateException(failure); }
    }

    private static void fail(int status, String code, String message) {
        throw new PostPayloadFailure(status, code, message);
    }
}
