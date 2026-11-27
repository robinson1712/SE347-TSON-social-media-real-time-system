package com.socialapp.common.event;

import java.time.Instant;

/**
 * Published by comment-service after a comment is stored. {@code parentAuthorId} is the author of
 * the comment being replied to (null for a top-level comment), so a reply can be notified without
 * another lookup.
 */
public record CommentCreatedEvent(String commentId, String targetType, String targetId, String authorId,
                                  String targetOwnerId, String parentCommentId, Instant occurredAt,
                                  String parentAuthorId) {

    /** Shape used before replies carried their parent's author. */
    public CommentCreatedEvent(String commentId, String targetType, String targetId, String authorId,
                               String targetOwnerId, String parentCommentId, Instant occurredAt) {
        this(commentId, targetType, targetId, authorId, targetOwnerId, parentCommentId, occurredAt, null);
    }
}
