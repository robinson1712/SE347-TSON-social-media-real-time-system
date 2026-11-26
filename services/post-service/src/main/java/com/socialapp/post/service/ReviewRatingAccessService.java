package com.socialapp.post.service;

import com.socialapp.post.client.PostRelationshipClient;
import com.socialapp.post.repository.PlaceLinkedPostRepository;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.util.Map;

/**
 * Who may write a community vote on a REVIEW (PB-21, PB-27):
 * <ul>
 *   <li>the REVIEW exists (404) and is PUBLISHED; a pending or removed REVIEW is not rateable (409);</li>
 *   <li>the author never rates their own REVIEW (403 SELF_RATING_NOT_ALLOWED);</li>
 *   <li>a Block in either direction, or an unknown relationship, denies (403 PERMISSION_DENIED);</li>
 *   <li>outsiders only read a FRIENDS REVIEW anonymously, so it is not rateable for them (409);</li>
 *   <li>a closed Place keeps its REVIEWs read-only (409 PLACE_CLOSED).</li>
 * </ul>
 * No check-in is required.
 */
@Slf4j
@Service
public class ReviewRatingAccessService {
    private final PlaceLinkedPostRepository posts;
    private final PostRelationshipClient relationships;

    public ReviewRatingAccessService(PlaceLinkedPostRepository posts, PostRelationshipClient relationships) {
        this.posts = posts;
        this.relationships = relationships;
    }

    public void assertCanRateReview(String reviewPostId, String raterId) {
        if (raterId == null || raterId.isBlank()) {
            throw new PostPayloadFailure(401, "UNAUTHENTICATED", "Authentication required");
        }
        Map<String, Object> row = posts.find(reviewPostId)
                .filter(found -> "REVIEW".equals(found.get("post_type")))
                .orElseThrow(() -> new PostPayloadFailure(404, "RESOURCE_NOT_FOUND", "Review not found"));
        if (!"PUBLISHED".equals(row.get("publish_status"))) {
            throw notRateable();
        }
        String authorId = (String) row.get("author_id");
        if (raterId.equals(authorId)) {
            throw new PostPayloadFailure(403, "SELF_RATING_NOT_ALLOWED", "Tác giả không thể chấm REVIEW của mình.");
        }
        PostRelationshipClient.Relationship relationship = relationship(authorId, raterId);
        if (relationship == null || relationship.blocked()) {
            throw new PostPayloadFailure(403, "PERMISSION_DENIED", "Bạn không có quyền ghi đánh giá.");
        }
        if ("FRIENDS".equals(row.get("privacy")) && !relationship.friends()) {
            throw notRateable();
        }
        String placeId = (String) row.get("place_id");
        if (!posts.interactive(placeId)) {
            throw new PostPayloadFailure(409, "PLACE_CLOSED", "Địa điểm đã đóng, REVIEW chỉ còn đọc.");
        }
    }

    private static PostPayloadFailure notRateable() {
        return new PostPayloadFailure(409, "REVIEW_NOT_RATEABLE", "REVIEW không thể nhận điểm.");
    }

    private PostRelationshipClient.Relationship relationship(String authorId, String viewerId) {
        if (relationships == null) {
            return null;
        }
        try {
            return relationships.get(authorId, viewerId);
        } catch (RuntimeException failure) {
            log.warn("Relationship lookup failed for rating access; failing closed: {}", failure.getMessage());
            return null;
        }
    }
}
