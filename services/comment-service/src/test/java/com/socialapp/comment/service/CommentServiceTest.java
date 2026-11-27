package com.socialapp.comment.service;

import com.socialapp.comment.dto.CommentView;
import com.socialapp.comment.dto.CreateCommentRequest;
import com.socialapp.comment.dto.UpdateCommentRequest;
import com.socialapp.comment.entity.Comment;
import com.socialapp.comment.repository.CommentRepository;
import com.socialapp.common.dto.ContentAccessResponse;
import com.socialapp.common.enums.TargetType;
import com.socialapp.common.event.CommentCreatedEvent;
import com.socialapp.common.event.KafkaTopics;
import com.socialapp.common.exception.BadRequestException;
import com.socialapp.common.exception.CodedApiException;
import com.socialapp.common.exception.ForbiddenException;
import com.socialapp.common.exception.ResourceNotFoundException;
import com.socialapp.common.security.CurrentUserContext;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.Mockito;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.Pageable;

import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Unit tests for CommentService. Kafka publishing is mocked; CurrentUserContext
 * is set/cleared per test via the test-support seam in common-lib rather than a
 * real HTTP request. Target authorization and owner IDs are supplied by the
 * mocked access-service seam rather than by direct HTTP calls in these tests.
 */
@ExtendWith(MockitoExtension.class)
class CommentServiceTest {

    @Mock
    private CommentRepository commentRepository;
    @Mock
    private CommentTargetAccessService targetAccessService;
    @Mock
    private CommentBlockGuard blockGuard;

    @Test
    void pb54_replyToCommentOfUserWhoBlockedMeIsRejectedWithoutSaveOrEvent() {
        CurrentUserContext.setForTests("user-b", List.of("USER"));
        when(commentRepository.findByIdAndDeletedFalse("parent-1"))
                .thenReturn(Optional.of(existingComment("parent-1", "user-a", "post-1")));
        Mockito.doThrow(new ForbiddenException("blocked")).when(blockGuard).requireNotBlocked("user-a", "user-b");

        assertThatThrownBy(() -> commentService.createComment(new CreateCommentRequest(
                TargetType.POST, "post-1", "post-owner-1", "reply", "parent-1")))
                .isInstanceOf(ForbiddenException.class);
        verify(commentRepository, never()).save(any());
        verify(kafkaTemplate, never()).send(any(), any(), any());
    }

    @Test
    void pb54_reactionAccessToBlockedCommentAuthorIsClosedButCommentIsKept() {
        Comment byA = existingComment("c-a", "user-a", "post-1");
        when(commentRepository.findByIdAndDeletedFalse("c-a")).thenReturn(Optional.of(byA));
        when(targetAccessService.check(TargetType.POST, "post-1", "user-b")).thenReturn(new ContentAccessResponse(true, true, "post-owner-1"));
        when(blockGuard.blocked("user-a", "user-b")).thenReturn(true);

        ContentAccessResponse access = commentService.reactionAccess("c-a", "user-b");
        assertThat(access.exists()).isTrue();
        assertThat(access.accessible()).isFalse();
        assertThat(byA.isDeleted()).isFalse();
        verify(commentRepository, never()).save(any());
    }

    @Test
    void pb64_reactionAccessOnCommentOfAnonymousReviewStaysReadOnlyAndHidesCommenter() {
        Comment byFriend = existingComment("c-f", "friend-1", "review-1");
        when(commentRepository.findByIdAndDeletedFalse("c-f")).thenReturn(Optional.of(byFriend));
        when(targetAccessService.check(TargetType.POST, "review-1", "stranger"))
                .thenReturn(new ContentAccessResponse(true, false, null, false, true));

        ContentAccessResponse access = commentService.reactionAccess("c-f", "stranger");

        assertThat(access.exists()).isTrue();
        assertThat(access.accessible()).isFalse();
        assertThat(access.anonymousReadOnly()).isTrue();
        assertThat(access.ownerId()).isNull();
    }

    @Test
    void pb64_fullReaderStillSeesCommenterAndPostOwner() {
        CurrentUserContext.setForTests("friend-1", List.of("USER"));
        Comment byFriend = existingComment("c-f", "friend-1", "post-1");
        when(commentRepository.findByTargetTypeAndTargetIdAndParentCommentIdIsNullAndDeletedFalseOrderByCreatedAtDesc(
                eq(TargetType.POST), eq("post-1"), any())).thenReturn(new PageImpl<>(List.of(byFriend)));

        CommentView view = commentService.getTopLevelComments(TargetType.POST, "post-1", Pageable.unpaged()).getContent().get(0);

        assertThat(view.authorId()).isEqualTo("friend-1");
        assertThat(view.targetOwnerId()).isEqualTo("target-owner-1");
        assertThat(view.authorDisplay()).isNull();
    }

    @Test
    void pb54_blockGuardFailsClosed() {
        var client = mock(com.socialapp.comment.client.CommentRelationshipClient.class);
        var guard = new CommentBlockGuard(client);
        when(client.get("a", "b")).thenThrow(new RuntimeException("down"));
        assertThat(guard.blocked("a", "b")).isTrue();
        when(client.get("a", "c")).thenReturn(new com.socialapp.comment.client.CommentRelationshipClient.Relationship(false, false));
        assertThat(guard.blocked("a", "c")).isFalse();
        assertThat(guard.blocked("a", "")).isFalse();
    }

    private KafkaTemplate<String, Object> kafkaTemplate;
    private CommentService commentService;

    @BeforeEach
    void setUp() {
        kafkaTemplate = mock(KafkaTemplate.class);
        commentService = new CommentService(commentRepository, kafkaTemplate, targetAccessService, blockGuard);
        lenient().when(targetAccessService.requireReadable(any(), any(), any()))
                .thenReturn(new ContentAccessResponse(true, true, "post-owner-1"));
        lenient().when(targetAccessService.requireWritable(any(), any(), any()))
                .thenReturn(new ContentAccessResponse(true, true, "post-owner-1"));
    }

    @Test
    void pb50_createCommentOnClosedPlaceIsRejectedWithoutSaveOrEvent() {
        CurrentUserContext.setForTests("user-1", List.of("USER"));
        when(targetAccessService.requireWritable(TargetType.POST, "post-1", "user-1"))
                .thenThrow(com.socialapp.common.exception.CodedApiException.placeClosed());

        assertThatThrownBy(() -> commentService.createComment(new CreateCommentRequest(
                TargetType.POST, "post-1", "post-owner-1", "Hello", null)))
                .isInstanceOfSatisfying(com.socialapp.common.exception.CodedApiException.class,
                        ex -> assertThat(ex.getCode()).isEqualTo("PLACE_CLOSED"));
        verify(commentRepository, never()).save(any());
        verify(kafkaTemplate, never()).send(any(), any(), any());
    }

    @Test
    void pb50_editCommentOnClosedPlaceIsRejectedAndHistoryStaysReadable() {
        CurrentUserContext.setForTests("user-1", List.of("USER"));
        Comment existing = existingComment("c-1", "user-1", "post-1");
        when(commentRepository.findById("c-1")).thenReturn(Optional.of(existing));
        when(targetAccessService.requireWritable(TargetType.POST, "post-1", "user-1"))
                .thenThrow(com.socialapp.common.exception.CodedApiException.placeClosed());

        assertThatThrownBy(() -> commentService.updateComment("c-1", new UpdateCommentRequest("changed")))
                .isInstanceOf(com.socialapp.common.exception.CodedApiException.class);
        assertThat(existing.getContent()).isEqualTo("original content");
        verify(commentRepository, never()).save(any());

        when(commentRepository.findByTargetTypeAndTargetIdAndParentCommentIdIsNullAndDeletedFalseOrderByCreatedAtDesc(
                eq(TargetType.POST), eq("post-1"), any())).thenReturn(new PageImpl<>(List.of(existing)));
        assertThat(commentService.getTopLevelComments(TargetType.POST, "post-1", Pageable.unpaged()).getContent())
                .extracting(CommentView::id).containsExactly("c-1");
    }

    @AfterEach
    void clearUser() {
        CurrentUserContext.clearForTests();
    }

    private Comment existingComment(String id, String authorId, String targetId) {
        return Comment.builder()
                .id(id)
                .targetType(TargetType.POST)
                .targetId(targetId)
                .authorId(authorId)
                .targetOwnerId("target-owner-1")
                .content("original content")
                .build();
    }

    @Test
    void createComment_topLevel_savesAndPublishesEvent() {
        CurrentUserContext.setForTests("author-1", List.of("USER"));
        CreateCommentRequest request =
                new CreateCommentRequest(TargetType.POST, "post-1", "post-owner-1", "Nice post!", null);
        when(commentRepository.save(any(Comment.class))).thenAnswer(inv -> inv.getArgument(0));

        CommentView saved = commentService.createComment(request);

        assertThat(saved.authorId()).isEqualTo("author-1");
        assertThat(saved.targetOwnerId()).isEqualTo("post-owner-1");
        assertThat(saved.targetType()).isEqualTo(TargetType.POST);
        assertThat(saved.targetId()).isEqualTo("post-1");
        assertThat(saved.parentCommentId()).isNull();

        ArgumentCaptor<CommentCreatedEvent> captor = ArgumentCaptor.forClass(CommentCreatedEvent.class);
        verify(kafkaTemplate).send(eq(KafkaTopics.COMMENT_CREATED), eq(saved.id()), captor.capture());
        CommentCreatedEvent event = captor.getValue();
        assertThat(event.commentId()).isEqualTo(saved.id());
        assertThat(event.targetType()).isEqualTo("POST");
        assertThat(event.targetId()).isEqualTo("post-1");
        assertThat(event.authorId()).isEqualTo("author-1");
        assertThat(event.targetOwnerId()).isEqualTo("post-owner-1");
        assertThat(event.parentCommentId()).isNull();
    }

    @Test
    void createComment_profaneContent_throwsBadRequestAndNeverSaves() {
        CurrentUserContext.setForTests("author-1", List.of("USER"));
        CreateCommentRequest request =
                new CreateCommentRequest(TargetType.POST, "post-1", "post-owner-1", "you fucking idiot", null);

        assertThatThrownBy(() -> commentService.createComment(request))
                .isInstanceOf(BadRequestException.class);

        verify(commentRepository, never()).save(any());
    }

    @Test
    void createComment_reply_setsParentCommentIdOnEntityAndEvent() {
        CurrentUserContext.setForTests("author-2", List.of("USER"));
        CreateCommentRequest request = new CreateCommentRequest(
                TargetType.POST, "post-1", "post-owner-1", "A reply", "parent-comment-1");
        when(commentRepository.findByIdAndDeletedFalse("parent-comment-1"))
                .thenReturn(Optional.of(existingComment("parent-comment-1", "parent-author", "post-1")));
        when(commentRepository.save(any(Comment.class))).thenAnswer(inv -> inv.getArgument(0));

        CommentView saved = commentService.createComment(request);

        assertThat(saved.parentCommentId()).isEqualTo("parent-comment-1");

        ArgumentCaptor<CommentCreatedEvent> captor = ArgumentCaptor.forClass(CommentCreatedEvent.class);
        verify(kafkaTemplate).send(eq(KafkaTopics.COMMENT_CREATED), eq(saved.id()), captor.capture());
        assertThat(captor.getValue().parentCommentId()).isEqualTo("parent-comment-1");
        // PB-65: the reply carries its parent's author so that person can be notified.
        assertThat(captor.getValue().parentAuthorId()).isEqualTo("parent-author");
    }

    @Test
    void createComment_missingTargetType_throwsBadRequest() {
        CreateCommentRequest request = new CreateCommentRequest(null, "post-1", "post-owner-1", "content", null);

        assertThatThrownBy(() -> commentService.createComment(request))
                .isInstanceOf(BadRequestException.class);

        verify(commentRepository, never()).save(any());
    }

    @Test
    void createComment_blankTargetId_throwsBadRequest() {
        CreateCommentRequest request = new CreateCommentRequest(TargetType.POST, "  ", "post-owner-1", "content", null);

        assertThatThrownBy(() -> commentService.createComment(request))
                .isInstanceOf(BadRequestException.class);

        verify(commentRepository, never()).save(any());
    }

    @Test
    void createComment_nullTargetId_throwsBadRequest() {
        CreateCommentRequest request = new CreateCommentRequest(TargetType.POST, null, "post-owner-1", "content", null);

        assertThatThrownBy(() -> commentService.createComment(request))
                .isInstanceOf(BadRequestException.class);

        verify(commentRepository, never()).save(any());
    }

    @Test
    void createComment_missingOrWrongTargetOwnerId_usesOwnerResolvedByPostService() {
        CurrentUserContext.setForTests("author-1", List.of("USER"));
        when(commentRepository.save(any(Comment.class))).thenAnswer(inv -> inv.getArgument(0));

        CommentView withoutOwner = commentService.createComment(
                new CreateCommentRequest(TargetType.POST, "post-1", "  ", "content", null));
        CommentView wrongOwner = commentService.createComment(
                new CreateCommentRequest(TargetType.POST, "post-1", "someone-else", "content", null));

        assertThat(withoutOwner.targetOwnerId()).isEqualTo("post-owner-1");
        assertThat(wrongOwner.targetOwnerId()).isEqualTo("post-owner-1");
    }

    @Test
    void createComment_blankContent_throwsBadRequest() {
        CreateCommentRequest request = new CreateCommentRequest(TargetType.POST, "post-1", "post-owner-1", "   ", null);

        assertThatThrownBy(() -> commentService.createComment(request))
                .isInstanceOf(BadRequestException.class);

        verify(commentRepository, never()).save(any());
    }

    @Test
    void createComment_parentOnDifferentTarget_rejectedWithoutSaveOrEvent() {
        CurrentUserContext.setForTests("author-2", List.of("USER"));
        when(commentRepository.findByIdAndDeletedFalse("parent-1"))
                .thenReturn(Optional.of(existingComment("parent-1", "parent-author", "other-post")));
        CreateCommentRequest request = new CreateCommentRequest(
                TargetType.POST, "post-1", "post-owner-1", "cross-target reply", "parent-1");

        assertThatThrownBy(() -> commentService.createComment(request)).isInstanceOf(BadRequestException.class);

        verify(commentRepository, never()).save(any());
        verify(kafkaTemplate, never()).send(any(), any(), any());
    }

    @Test
    void createComment_privateTargetAfterPermissionRevoked_rejectedWithoutSaveOrEvent() {
        CurrentUserContext.setForTests("former-friend", List.of("USER"));
        Mockito.doThrow(new ForbiddenException("no longer visible"))
                .when(targetAccessService).requireWritable(TargetType.POST, "post-1", "former-friend");

        assertThatThrownBy(() -> commentService.createComment(new CreateCommentRequest(
                TargetType.POST, "post-1", "post-owner-1", "late comment", null)))
                .isInstanceOf(ForbiddenException.class);

        verify(commentRepository, never()).save(any());
        verify(kafkaTemplate, never()).send(any(), any(), any());
    }

    @Test
    void getTopLevelComments_privateTargetAfterPermissionRevoked_doesNotReadComments() {
        CurrentUserContext.setForTests("former-friend", List.of("USER"));
        Pageable pageable = org.springframework.data.domain.PageRequest.of(0, 20);
        Mockito.doThrow(new ForbiddenException("no longer visible"))
                .when(targetAccessService).requireReadable(TargetType.POST, "post-1", "former-friend");

        assertThatThrownBy(() -> commentService.getTopLevelComments(TargetType.POST, "post-1", pageable))
                .isInstanceOf(ForbiddenException.class);

        verify(commentRepository, never()).findByTargetTypeAndTargetIdAndParentCommentIdIsNullAndDeletedFalseOrderByCreatedAtDesc(
                any(), any(), any());
    }

    @Test
    void getReplies_privateParentAfterPermissionRevoked_doesNotReadReplies() {
        CurrentUserContext.setForTests("former-friend", List.of("USER"));
        when(commentRepository.findByIdAndDeletedFalse("parent-1"))
                .thenReturn(Optional.of(existingComment("parent-1", "author-1", "post-1")));
        Mockito.doThrow(new ForbiddenException("no longer visible"))
                .when(targetAccessService).requireReadable(TargetType.POST, "post-1", "former-friend");

        assertThatThrownBy(() -> commentService.getReplies("parent-1", org.springframework.data.domain.PageRequest.of(0, 20)))
                .isInstanceOf(ForbiddenException.class);

        verify(commentRepository, never())
                .findByParentCommentIdAndTargetTypeAndTargetIdAndDeletedFalseOrderByCreatedAtAsc(any(), any(), any(), any());
    }

    @Test
    void getReplies_accessibleParentQueriesOnlyItsMatchingTarget() {
        CurrentUserContext.setForTests("friend-1", List.of("USER"));
        Comment parent = existingComment("parent-1", "author-1", "post-1");
        Comment reply = existingComment("reply-1", "friend-1", "post-1");
        when(commentRepository.findByIdAndDeletedFalse("parent-1")).thenReturn(Optional.of(parent));
        when(commentRepository.findByParentCommentIdAndTargetTypeAndTargetIdAndDeletedFalseOrderByCreatedAtAsc(
                eq("parent-1"), eq(TargetType.POST), eq("post-1"), any()))
                .thenReturn(new PageImpl<>(List.of(reply)));

        var page = commentService.getReplies("parent-1", org.springframework.data.domain.PageRequest.of(0, 20));

        assertThat(page.getContent()).extracting(CommentView::id).containsExactly("reply-1");
        verify(targetAccessService).requireReadable(TargetType.POST, "post-1", "friend-1");
    }

    @Test
    void createComment_nullContent_throwsBadRequest() {
        CreateCommentRequest request = new CreateCommentRequest(TargetType.POST, "post-1", "post-owner-1", null, null);

        assertThatThrownBy(() -> commentService.createComment(request))
                .isInstanceOf(BadRequestException.class);

        verify(commentRepository, never()).save(any());
    }

    @Test
    void removeForModeration_existingComment_softDeletesIt() {
        Comment comment = existingComment("c-1", "author-1", "post-1");
        when(commentRepository.findById("c-1")).thenReturn(Optional.of(comment));
        when(commentRepository.save(any(Comment.class))).thenAnswer(inv -> inv.getArgument(0));

        commentService.removeForModeration("c-1");

        assertThat(comment.isDeleted()).isTrue();
        verify(commentRepository).save(comment);
    }

    @Test
    void removeForModeration_missingComment_isNoOp() {
        when(commentRepository.findById("missing")).thenReturn(Optional.empty());

        commentService.removeForModeration("missing");

        verify(commentRepository, never()).save(any());
    }

    @Test
    void updateComment_byAuthor_updatesContent() {
        CurrentUserContext.setForTests("author-1", List.of("USER"));
        Comment comment = existingComment("comment-1", "author-1", "post-1");
        when(commentRepository.findById("comment-1")).thenReturn(Optional.of(comment));
        when(commentRepository.save(any(Comment.class))).thenAnswer(inv -> inv.getArgument(0));

        CommentView updated = commentService.updateComment("comment-1", new UpdateCommentRequest("edited content"));

        assertThat(updated.content()).isEqualTo("edited content");
        assertThat(updated.updatedAt()).isNotNull();
    }

    @Test
    void updateComment_editingInProfanity_throwsBadRequestAndNeverSaves() {
        CurrentUserContext.setForTests("author-1", List.of("USER"));
        when(commentRepository.findById("c-1")).thenReturn(Optional.of(existingComment("c-1", "author-1", "post-1")));

        assertThatThrownBy(() -> commentService.updateComment("c-1", new UpdateCommentRequest("you bitch")))
                .isInstanceOf(BadRequestException.class);

        verify(commentRepository, never()).save(any());
    }

    @Test
    void updateComment_byNonAuthor_throwsForbiddenAndNeverSaves() {
        CurrentUserContext.setForTests("someone-else", List.of("USER"));
        Comment comment = existingComment("comment-1", "author-1", "post-1");
        when(commentRepository.findById("comment-1")).thenReturn(Optional.of(comment));

        assertThatThrownBy(() -> commentService.updateComment("comment-1", new UpdateCommentRequest("hacked")))
                .isInstanceOfSatisfying(CodedApiException.class,
                        ex -> assertThat(ex.getCode()).isEqualTo("PERMISSION_DENIED"));
        assertThat(comment.getContent()).isEqualTo("original content");

        verify(commentRepository, never()).save(any());
    }

    @Test
    void updateComment_missing_throwsResourceNotFound() {
        when(commentRepository.findById("missing")).thenReturn(Optional.empty());

        assertThatThrownBy(() -> commentService.updateComment("missing", new UpdateCommentRequest("x")))
                .isInstanceOf(ResourceNotFoundException.class);
    }

    @Test
    void updateComment_alreadyDeleted_throwsResourceNotFound() {
        Comment comment = existingComment("comment-1", "author-1", "post-1");
        comment.setDeleted(true);
        when(commentRepository.findById("comment-1")).thenReturn(Optional.of(comment));

        assertThatThrownBy(() -> commentService.updateComment("comment-1", new UpdateCommentRequest("x")))
                .isInstanceOf(ResourceNotFoundException.class);

        verify(commentRepository, never()).save(any());
    }

    @Test
    void deleteComment_byAuthor_softDeletesAndStillSaves() {
        CurrentUserContext.setForTests("author-1", List.of("USER"));
        Comment comment = existingComment("comment-1", "author-1", "post-1");
        when(commentRepository.findById("comment-1")).thenReturn(Optional.of(comment));

        commentService.deleteComment("comment-1");

        ArgumentCaptor<Comment> captor = ArgumentCaptor.forClass(Comment.class);
        verify(commentRepository).save(captor.capture());
        assertThat(captor.getValue().isDeleted()).isTrue();
        assertThat(captor.getValue().getId()).isEqualTo("comment-1");
        verify(commentRepository, never()).delete(any(Comment.class));
        verify(commentRepository, never()).deleteById(any());
    }

    @Test
    void deleteComment_byNonAuthor_throwsForbiddenAndNeverSaves() {
        CurrentUserContext.setForTests("someone-else", List.of("USER"));
        Comment comment = existingComment("comment-1", "author-1", "post-1");
        when(commentRepository.findById("comment-1")).thenReturn(Optional.of(comment));

        assertThatThrownBy(() -> commentService.deleteComment("comment-1"))
                .isInstanceOfSatisfying(CodedApiException.class,
                        ex -> assertThat(ex.getCode()).isEqualTo("PERMISSION_DENIED"));
        assertThat(comment.isDeleted()).isFalse();

        verify(commentRepository, never()).save(any());
    }

    @Test
    void deleteComment_missing_throwsResourceNotFound() {
        when(commentRepository.findById("missing")).thenReturn(Optional.empty());

        assertThatThrownBy(() -> commentService.deleteComment("missing"))
                .isInstanceOf(ResourceNotFoundException.class);
    }

    @Test
    void deleteComment_alreadyDeleted_throwsResourceNotFound() {
        Comment comment = existingComment("comment-1", "author-1", "post-1");
        comment.setDeleted(true);
        when(commentRepository.findById("comment-1")).thenReturn(Optional.of(comment));

        assertThatThrownBy(() -> commentService.deleteComment("comment-1"))
                .isInstanceOf(ResourceNotFoundException.class);

        verify(commentRepository, never()).save(any());
    }
}
