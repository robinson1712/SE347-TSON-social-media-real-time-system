package com.socialapp.post.dto;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.socialapp.common.enums.Privacy;
import com.socialapp.post.entity.Post;

import java.time.Instant;
import java.util.List;

/**
 * Internal feed projection returned by {@code /internal/posts/batch} and
 * {@code /internal/posts/author/{authorId}/recent}. Preserves all legacy {@link Post}
 * JSON fields while exposing {@code publishedAt} and {@code review.authorScore} so
 * {@code feed-service} can rank and label {@code FRIEND_RATED} reviews accurately.
 */
public record InternalFeedPostView(
        String id,
        String authorId,
        String content,
        List<String> mediaUrls,
        Privacy privacy,
        List<String> customAudienceUserIds,
        List<String> taggedUserIds,
        String groupId,
        String pageId,
        String sharedPostId,
        String sharedReelId,
        int commentCount,
        int reactionCount,
        boolean pinned,
        int shareCount,
        Instant createdAt,
        Instant updatedAt,
        @JsonInclude(JsonInclude.Include.NON_NULL) String placeId,
        @JsonInclude(JsonInclude.Include.NON_NULL) String postType,
        @JsonInclude(JsonInclude.Include.NON_NULL) Instant publishedAt,
        @JsonInclude(JsonInclude.Include.NON_NULL) Long version,
        @JsonInclude(JsonInclude.Include.NON_NULL) ReviewSummary review
) {

    public record ReviewSummary(Integer authorScore) {
    }

    public static InternalFeedPostView from(Post post, Integer authorScore) {
        return new InternalFeedPostView(
                post.getId(),
                post.getAuthorId(),
                post.getContent(),
                post.getMediaUrls() != null ? post.getMediaUrls() : List.of(),
                post.getPrivacy(),
                post.getCustomAudienceUserIds() != null ? post.getCustomAudienceUserIds() : List.of(),
                post.getTaggedUserIds() != null ? post.getTaggedUserIds() : List.of(),
                post.getGroupId(),
                post.getPageId(),
                post.getSharedPostId(),
                post.getSharedReelId(),
                post.getCommentCount(),
                post.getReactionCount(),
                post.isPinned(),
                post.getShareCount(),
                post.getCreatedAt(),
                post.getUpdatedAt(),
                post.getPlaceId(),
                post.getPostType(),
                post.getPublishedAt(),
                post.getVersion(),
                authorScore != null ? new ReviewSummary(authorScore) : null
        );
    }
}
