package com.socialapp.comment.dto;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.socialapp.comment.entity.Comment;
import com.socialapp.common.enums.TargetType;

import java.time.Instant;

/**
 * Public shape of a comment (PB-64). For viewers with full access to the post it carries the
 * same fields as before. For a FRIENDS REVIEW read anonymously at its Place, the projection
 * drops {@code targetOwnerId} (the hidden REVIEW author), the commenter's {@code authorId} and
 * {@code updatedAt}, and shows a neutral display name instead, so neither the list nor the
 * replies let an outsider infer who wrote the REVIEW or who interacted with it.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record CommentView(String id, TargetType targetType, String targetId, String authorId,
                          String targetOwnerId, String authorDisplay, String parentCommentId,
                          String content, Instant createdAt, Instant updatedAt) {

    public static final String ANONYMOUS_DISPLAY = "Người dùng ẩn danh";

    public static CommentView of(Comment comment) {
        return new CommentView(comment.getId(), comment.getTargetType(), comment.getTargetId(),
                comment.getAuthorId(), comment.getTargetOwnerId(), null, comment.getParentCommentId(),
                comment.getContent(), comment.getCreatedAt(), comment.getUpdatedAt());
    }

    public static CommentView anonymous(Comment comment) {
        return new CommentView(comment.getId(), comment.getTargetType(), comment.getTargetId(),
                null, null, ANONYMOUS_DISPLAY, comment.getParentCommentId(),
                comment.getContent(), comment.getCreatedAt(), null);
    }
}
