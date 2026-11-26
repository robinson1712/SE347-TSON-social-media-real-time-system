package com.socialapp.reaction.service;

import com.socialapp.common.dto.ContentAccessResponse;
import com.socialapp.common.enums.TargetType;
import com.socialapp.common.exception.CodedApiException;
import com.socialapp.reaction.client.CommentAccessClient;
import com.socialapp.reaction.client.PostAccessClient;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** PB-50: reactions on a post or on a comment of a post at a closed Place are refused, reads are not. */
class ReactionTargetWritableTest {

    private final PostAccessClient posts = mock(PostAccessClient.class);
    private final CommentAccessClient comments = mock(CommentAccessClient.class);
    private final ReactionTargetAccessService service = new ReactionTargetAccessService(posts, comments);

    @Test
    void closedPostAndItsCommentsAreReadableButNotWritable() {
        when(posts.check("post-1", "u")).thenReturn(new ContentAccessResponse(true, true, "owner", true));
        when(comments.check("comment-1", "u")).thenReturn(new ContentAccessResponse(true, true, "c-owner", true));

        assertThat(service.requireReadable(TargetType.POST, "post-1", "u").accessible()).isTrue();
        for (var target : new Object[][]{{TargetType.POST, "post-1"}, {TargetType.COMMENT, "comment-1"}}) {
            TargetType type = (TargetType) target[0];
            String id = (String) target[1];
            assertThatThrownBy(() -> service.requireWritable(type, id, "u"))
                    .isInstanceOfSatisfying(CodedApiException.class, ex -> assertThat(ex.getCode()).isEqualTo("PLACE_CLOSED"));
            assertThatThrownBy(() -> service.requireNotClosed(type, id, "u")).isInstanceOf(CodedApiException.class);
        }
    }

    @Test
    void openTargetAllowsWritesAndRemovalEvenWhenNoLongerReadable() {
        when(posts.check("post-1", "u")).thenReturn(new ContentAccessResponse(true, false, "owner"));
        assertThatCode(() -> service.requireNotClosed(TargetType.POST, "post-1", "u")).doesNotThrowAnyException();
    }
}
