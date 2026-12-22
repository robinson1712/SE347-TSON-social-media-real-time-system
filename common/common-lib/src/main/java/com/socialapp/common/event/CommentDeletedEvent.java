package com.socialapp.common.event;

import java.time.Instant;

public record CommentDeletedEvent(String commentId, String targetType, String targetId,
                                   String parentCommentId, int decrementCount, Instant occurredAt) {
    public CommentDeletedEvent(String commentId, String targetType, String targetId,
                               String parentCommentId, Instant occurredAt) {
        this(commentId, targetType, targetId, parentCommentId, 1, occurredAt);
    }
}
