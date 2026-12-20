package com.socialapp.feed.dto;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonInclude;

import java.time.Instant;
import java.util.List;

@JsonIgnoreProperties(ignoreUnknown = true)
public record PostDto(
        String id,
        String authorId,
        String content,
        List<String> mediaUrls,
        String privacy,
        List<String> taggedUserIds,
        String groupId,
        String pageId,
        String sharedPostId,
        long commentCount,
        long reactionCount,
        boolean pinned,
        long shareCount,
        Instant createdAt,
        @JsonInclude(JsonInclude.Include.NON_NULL) String postId,
        @JsonInclude(JsonInclude.Include.NON_NULL) String postType,
        @JsonInclude(JsonInclude.Include.NON_NULL) String visibility,
        @JsonInclude(JsonInclude.Include.NON_NULL) String placeId,
        @JsonInclude(JsonInclude.Include.NON_NULL) String placeProposalId,
        @JsonInclude(JsonInclude.Include.NON_NULL) String publishStatus,
        @JsonInclude(JsonInclude.Include.NON_NULL) Instant publishedAt,
        @JsonInclude(JsonInclude.Include.NON_NULL) Long version,
        @JsonInclude(JsonInclude.Include.NON_NULL) Integer editCount,
        @JsonInclude(JsonInclude.Include.NON_NULL) String accessMode,
        @JsonInclude(JsonInclude.Include.NON_NULL) AuthorDto author,
        @JsonInclude(JsonInclude.Include.NON_NULL) PermissionsDto permissions,
        @JsonInclude(JsonInclude.Include.NON_NULL) ReviewDto review,
        @JsonInclude(JsonInclude.Include.NON_NULL) List<FanpageReplyDto> fanpageReplies,
        // Set by feed-service, never by post-service.
        @JsonInclude(JsonInclude.Include.NON_NULL) FeedReason feedReason
) {

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record AuthorDto(
            String id,
            @JsonInclude(JsonInclude.Include.NON_NULL) String displayName
    ) {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record PermissionsDto(
            boolean canViewAuthor,
            boolean canReact,
            boolean canComment,
            boolean canRate,
            boolean canFanpageReply
    ) {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record ReviewAttributeDto(
            String attributeId,
            int score
    ) {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record ReviewDto(
            Integer authorScore,
            List<ReviewAttributeDto> attributes
    ) {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record FanpageReplyDto(
            String id,
            String reviewId,
            String placeId,
            String fanpageId,
            String fanpageName,
            boolean official,
            String content,
            Instant createdAt,
            Instant updatedAt
    ) {
    }

    public PostDto(
            String id,
            String authorId,
            String content,
            List<String> mediaUrls,
            String privacy,
            List<String> taggedUserIds,
            String groupId,
            String pageId,
            String sharedPostId,
            long commentCount,
            long reactionCount,
            boolean pinned,
            long shareCount,
            Instant createdAt
    ) {
        this(id, authorId, content, mediaUrls, privacy, taggedUserIds, groupId, pageId, sharedPostId,
                commentCount, reactionCount, pinned, shareCount, createdAt,
                null, null, null, null, null, null, null, null, null, null, null, null, null, null, null);
    }

    public PostDto(
            String id,
            String authorId,
            String content,
            List<String> mediaUrls,
            String privacy,
            List<String> taggedUserIds,
            String groupId,
            String pageId,
            String sharedPostId,
            long commentCount,
            long reactionCount,
            boolean pinned,
            long shareCount,
            Instant createdAt,
            String postType,
            String placeId,
            Long version
    ) {
        this(id, authorId, content, mediaUrls, privacy, taggedUserIds, groupId, pageId, sharedPostId,
                commentCount, reactionCount, pinned, shareCount, createdAt,
                null, postType, null, placeId, null, null, null, version, null, null, null, null, null, null, null);
    }

    /** When readers could first see the post. A review that waited for its place to be approved is published later. */
    public Instant postedAt() {
        return publishedAt != null ? publishedAt : createdAt;
    }

    public PostDto withFeedReason(FeedReason reason) {
        return new PostDto(id, authorId, content, mediaUrls, privacy, taggedUserIds, groupId, pageId, sharedPostId,
                commentCount, reactionCount, pinned, shareCount, createdAt, postId, postType, visibility, placeId,
                placeProposalId, publishStatus, publishedAt, version, editCount, accessMode, author, permissions, review,
                fanpageReplies, reason);
    }
}
