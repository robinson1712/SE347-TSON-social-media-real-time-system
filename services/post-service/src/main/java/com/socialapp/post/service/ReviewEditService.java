package com.socialapp.post.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.socialapp.common.moderation.ProfanityFilter;
import com.socialapp.post.dto.PlaceLinkedPostPayload;
import com.socialapp.post.repository.PlaceLinkedPostRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/**
 * PB-22: {@code PATCH /api/reviews/{id}}. content, authorScore and attributes share one
 * counter of two edits (BR-44); one changed save spends one edit, a no-op or a replay none.
 * Place and postType are immutable and the cooldown ledger is never touched. P is read live
 * from review_data; a score change also refreshes the stored Place summary (PB-21) in the
 * same transaction, so R and summaryVersion move together.
 */
@Service
public class ReviewEditService {
    static final String OPERATION = "PATCH_REVIEW";

    private final PlaceLinkedPostRepository posts;
    private final TypedEditSupport support;
    private final com.socialapp.post.repository.PlaceSummaryRepository summaries;
    private final Clock clock;

    @org.springframework.beans.factory.annotation.Autowired
    public ReviewEditService(PlaceLinkedPostRepository posts, TypedEditSupport support,
                             com.socialapp.post.repository.PlaceSummaryRepository summaries) {
        this(posts, support, summaries, Clock.systemUTC());
    }

    ReviewEditService(PlaceLinkedPostRepository posts, TypedEditSupport support,
                      com.socialapp.post.repository.PlaceSummaryRepository summaries, Clock clock) {
        this.posts = posts;
        this.support = support;
        this.summaries = summaries;
        this.clock = clock;
    }

    @Transactional
    public JsonNode patch(String id, JsonNode body, String key) {
        PlaceLinkedPostPayload.reviewPatchError(body).ifPresent(code -> TypedEditSupport.fail(422, code, "Invalid REVIEW patch payload"));
        var edit = support.begin(OPERATION, id, body, key);
        if (edit.replay().isPresent()) return edit.replay().get();

        var row = support.lockOwnedPublished(id, "REVIEW", edit.actor(), body.get("expectedVersion").longValue());

        String content = body.has("content") ? body.get("content").textValue() : null;
        Integer score = body.has("authorScore") ? body.get("authorScore").intValue() : null;
        Map<String, Integer> attributes = null;
        if (body.has("attributes")) {
            attributes = new TreeMap<>();
            for (JsonNode answer : body.get("attributes")) {
                attributes.put(answer.get("attributeId").textValue(), answer.get("score").intValue());
            }
        }

        List<String> changed = new ArrayList<>();
        if (content != null && !content.equals(row.get("content"))) changed.add("content");
        if (score != null && score != ((Number) row.get("author_score")).intValue()) changed.add("authorScore");
        if (attributes != null && !attributes.equals(currentAttributes(id))) changed.add("attributes");

        if (!changed.isEmpty()) {
            support.requireEditLeft(row, "REVIEW_EDIT_LIMIT_REACHED");
            if (changed.contains("content") && ProfanityFilter.containsProfanity(content)) {
                TypedEditSupport.fail(422, "INVALID_POST_PAYLOAD", "Content violates community guidelines");
            }
            if (changed.contains("attributes")) {
                String placeId = (String) row.get("place_id");
                for (String attribute : attributes.keySet()) {
                    if (!posts.attributeAllowedForPlace(placeId, attribute)) {
                        TypedEditSupport.fail(422, "INVALID_ATTRIBUTE", "Attribute does not belong to the Place categories");
                    }
                }
            }
            var updated = posts.applyReviewEdit(id, edit.actor(),
                    changed.contains("content") ? content : null,
                    changed.contains("authorScore") ? score : null,
                    changed.contains("attributes") ? attributes : null,
                    changed, clock.instant());
            row = new LinkedHashMap<>(row);
            row.put("effective_edits", updated.editCount());
            row.put("version", updated.version());
            if (summaries != null) {
                String placeId = (String) row.get("place_id");
                if (changed.contains("authorScore")) {
                    summaries.recalculateRatingSummary(placeId);
                }
                if (changed.contains("attributes")) {
                    summaries.recalculateAttributeSummary(placeId);
                }
            }
        }
        boolean recalculated = changed.contains("authorScore") || changed.contains("attributes");
        return support.remember(edit, result(id, row, recalculated));
    }

    private Map<String, Integer> currentAttributes(String id) {
        var current = new TreeMap<String, Integer>();
        for (var answer : posts.attributes(id)) {
            current.put((String) answer.get("attributeId"), (Integer) answer.get("score"));
        }
        return current;
    }

    private static Map<String, Object> result(String id, Map<String, Object> row, boolean recalculated) {
        int count = TypedEditSupport.editCount(row);
        var result = new LinkedHashMap<String, Object>();
        result.put("reviewId", id);
        result.put("editCount", count);
        result.put("remainingEdits", TypedEditSupport.MAX_EDITS - count);
        result.put("version", ((Number) row.get("version")).longValue());
        result.put("ratingRecalculation", recalculated ? "APPLIED" : "NOT_NEEDED");
        return result;
    }
}
