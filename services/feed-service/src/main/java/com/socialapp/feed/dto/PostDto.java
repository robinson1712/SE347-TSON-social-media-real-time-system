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
        @JsonInclude(JsonInclude.Include.NON_NULL) String postType,
        @JsonInclude(JsonInclude.Include.NON_NULL) String placeId,
        @JsonInclude(JsonInclude.Include.NON_NULL) Long version
) {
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
                commentCount, reactionCount, pinned, shareCount, createdAt, null, null, null);
    }
}
