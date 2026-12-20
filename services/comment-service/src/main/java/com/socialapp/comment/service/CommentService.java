package com.socialapp.comment.service;

import com.socialapp.comment.dto.CommentView;
import com.socialapp.comment.dto.CreateCommentRequest;
import com.socialapp.comment.dto.UpdateCommentRequest;
import com.socialapp.comment.entity.Comment;
import com.socialapp.comment.repository.CommentRepository;
import com.socialapp.common.dto.ContentAccessResponse;
import com.socialapp.common.enums.TargetType;
import com.socialapp.common.event.CommentCreatedEvent;
import com.socialapp.common.event.CommentDeletedEvent;
import com.socialapp.common.event.KafkaTopics;
import com.socialapp.common.exception.BadRequestException;
import com.socialapp.common.exception.CodedApiException;
import com.socialapp.common.exception.ResourceNotFoundException;
import com.socialapp.common.exception.UnauthorizedException;
import com.socialapp.common.moderation.ProfanityFilter;
import com.socialapp.common.security.CurrentUserContext;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.stereotype.Service;

import java.time.Instant;

@Service
@RequiredArgsConstructor
public class CommentService {

    private final CommentRepository commentRepository;
    private final KafkaTemplate<String, Object> kafkaTemplate;
    private final CommentTargetAccessService targetAccessService;
    private final CommentBlockGuard blockGuard;

    /**
     * PB-64: {@code targetOwnerId} is still accepted for existing clients but no longer required
     * or trusted; the owner always comes from post-service. Read-only anonymous readers, outsiders
     * and blocked users get 403 PERMISSION_DENIED, a closed Place 409 PLACE_CLOSED, and nothing is
     * stored or published in either case.
     */
    public CommentView createComment(CreateCommentRequest request) {
        if (request == null || request.targetType() == null) {
            throw new BadRequestException("targetType is required");
        }
        if (request.targetId() == null || request.targetId().isBlank()) {
            throw new BadRequestException("targetId is required");
        }
        if (request.content() == null || request.content().isBlank()) {
            throw new BadRequestException("content must not be blank");
        }
        rejectIfProfane(request.content());

        String authorId = CurrentUserContext.getUserId();
        if (authorId == null || authorId.isBlank()) {
            throw new UnauthorizedException("Authentication required");
        }
        ContentAccessResponse target = targetAccessService.requireWritable(
                request.targetType(), request.targetId(), authorId);

        String parentCommentId = blankToNull(request.parentCommentId());
        String parentAuthorId = null;
        if (parentCommentId != null) {
            Comment parent = findActiveComment(parentCommentId);
            parentAuthorId = parent.getAuthorId();
            if (parent.getTargetType() != request.targetType()
                    || !parent.getTargetId().equals(request.targetId())) {
                throw new BadRequestException("Reply parent must belong to the same content target");
            }
            blockGuard.requireNotBlocked(parent.getAuthorId(), authorId);
        }

        Comment comment = Comment.builder()
                .targetType(request.targetType())
                .targetId(request.targetId())
                .authorId(authorId)
                .targetOwnerId(target.ownerId())
                .parentCommentId(parentCommentId)
                .content(request.content())
                .build();

        Comment saved = commentRepository.save(comment);

        CommentCreatedEvent event = new CommentCreatedEvent(
                saved.getId(), saved.getTargetType().name(), saved.getTargetId(), saved.getAuthorId(),
                saved.getTargetOwnerId(), saved.getParentCommentId(), Instant.now(), parentAuthorId);
        kafkaTemplate.send(KafkaTopics.COMMENT_CREATED, saved.getId(), event);

        return CommentView.of(saved);
    }

    /** Top-level comments, newest first. Anonymous readers of a FRIENDS REVIEW get anonymised items. */
    public Page<CommentView> getTopLevelComments(TargetType targetType, String targetId, Pageable pageable) {
        ContentAccessResponse access = targetAccessService.requireReadable(
                targetType, targetId, CurrentUserContext.getUserId());
        return commentRepository.findByTargetTypeAndTargetIdAndParentCommentIdIsNullAndDeletedFalseOrderByCreatedAtDesc(
                targetType, targetId, pageable).map(comment -> project(comment, access));
    }

    /** Replies of one comment, oldest first, under the same read rule as their post. */
    public Page<CommentView> getReplies(String parentCommentId, Pageable pageable) {
        Comment parent = findActiveComment(parentCommentId);
        ContentAccessResponse access = targetAccessService.requireReadable(
                parent.getTargetType(), parent.getTargetId(), CurrentUserContext.getUserId());
        return commentRepository.findByParentCommentIdAndTargetTypeAndTargetIdAndDeletedFalseOrderByCreatedAtAsc(
                parentCommentId, parent.getTargetType(), parent.getTargetId(), pageable)
                .map(comment -> project(comment, access));
    }

    /** Internal viewer-aware lookup so reactions on comments inherit their parent content's privacy. */
    public ContentAccessResponse reactionAccess(String commentId, String viewerId) {
        return commentRepository.findByIdAndDeletedFalse(commentId)
                .map(comment -> {
                    ContentAccessResponse target = targetAccessService.check(
                            comment.getTargetType(), comment.getTargetId(), viewerId);
                    // PB-54: a Block with the comment author closes access; PB-50: a closed Place closes
                    // interactions; PB-64: an anonymous reader stays read-only and never learns the commenter.
                    boolean full = target.exists() && target.accessible()
                            && !blockGuard.blocked(comment.getAuthorId(), viewerId);
                    return new ContentAccessResponse(target.exists(), full, full ? comment.getAuthorId() : null,
                            target.interactionClosed(), target.anonymousOnly());
                })
                .orElseGet(() -> new ContentAccessResponse(false, false, null));
    }

    private Comment findActiveComment(String id) {
        return commentRepository.findByIdAndDeletedFalse(id)
                .orElseThrow(() -> new ResourceNotFoundException("Comment not found: " + id));
    }

    private Comment getOwnedActiveComment(String id) {
        Comment comment = commentRepository.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("Comment not found: " + id));
        if (comment.isDeleted()) {
            throw new ResourceNotFoundException("Comment not found: " + id);
        }
        return comment;
    }

    public CommentView updateComment(String id, UpdateCommentRequest request) {
        Comment comment = getOwnedActiveComment(id);
        String currentUserId = CurrentUserContext.getUserId();
        if (!comment.getAuthorId().equals(currentUserId)) {
            throw CodedApiException.permissionDenied("Only the author can edit this comment");
        }
        if (request == null || request.content() == null || request.content().isBlank()) {
            throw new BadRequestException("content must not be blank");
        }
        targetAccessService.requireWritable(comment.getTargetType(), comment.getTargetId(), currentUserId);
        rejectIfProfane(request.content());
        comment.setContent(request.content());
        comment.setUpdatedAt(Instant.now());
        return CommentView.of(commentRepository.save(comment));
    }

    public void deleteComment(String id) {
        Comment comment = getOwnedActiveComment(id);
        String currentUserId = CurrentUserContext.getUserId();
        if (!comment.getAuthorId().equals(currentUserId)) {
            throw CodedApiException.permissionDenied("Only the author can delete this comment");
        }
        comment.setDeleted(true);
        comment.setUpdatedAt(Instant.now());
        commentRepository.save(comment);
        publishDeleted(comment);
    }

    /** Driven by moderation-service's ContentRemovedEvent — idempotent soft-delete. */
    public void removeForModeration(String commentId) {
        commentRepository.findById(commentId).ifPresent(comment -> {
            if (comment.isDeleted()) {
                return;
            }
            comment.setDeleted(true);
            comment.setUpdatedAt(Instant.now());
            commentRepository.save(comment);
            publishDeleted(comment);
        });
    }

    private void publishDeleted(Comment comment) {
        int decrementCount = comment.getParentCommentId() == null ? 1 : 0;
        CommentDeletedEvent event = new CommentDeletedEvent(
                comment.getId(),
                comment.getTargetType().name(),
                comment.getTargetId(),
                comment.getParentCommentId(),
                decrementCount,
                Instant.now());
        kafkaTemplate.send(KafkaTopics.COMMENT_DELETED, comment.getId(), event);
    }

    private static CommentView project(Comment comment, ContentAccessResponse access) {
        return access.anonymousOnly() ? CommentView.anonymous(comment) : CommentView.of(comment);
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value;
    }

    private void rejectIfProfane(String content) {
        if (ProfanityFilter.containsProfanity(content)) {
            throw new BadRequestException("Content violates community guidelines");
        }
    }
}
