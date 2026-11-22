package com.socialapp.post.dto;

import com.socialapp.common.enums.Privacy;

import java.util.List;

public record CreatePostRequest(
        String content,
        List<String> mediaUrls,
        Privacy privacy,
        /** Legacy field; any non-null value is rejected (groups are not in P0). */
        String groupId,
        String pageId,
        /** Only used when privacy == CUSTOM. */
        List<String> customAudienceUserIds,
        List<String> taggedUserIds
) {
}
