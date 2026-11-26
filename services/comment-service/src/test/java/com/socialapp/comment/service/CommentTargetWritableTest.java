package com.socialapp.comment.service;

import com.socialapp.comment.client.PostAccessClient;
import com.socialapp.common.dto.ContentAccessResponse;
import com.socialapp.common.enums.TargetType;
import com.socialapp.common.exception.CodedApiException;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** PB-50: a closed Place stays readable but refuses new writes with 409 PLACE_CLOSED. */
class CommentTargetWritableTest {

    private final PostAccessClient posts = mock(PostAccessClient.class);
    private final CommentTargetAccessService service = new CommentTargetAccessService(posts);

    @Test
    void closedPlaceIsReadableButNotWritable() {
        when(posts.check("post-1", "viewer")).thenReturn(new ContentAccessResponse(true, true, "owner", true));

        assertThat(service.requireReadable(TargetType.POST, "post-1", "viewer").ownerId()).isEqualTo("owner");
        assertThatThrownBy(() -> service.requireWritable(TargetType.POST, "post-1", "viewer"))
                .isInstanceOfSatisfying(CodedApiException.class, ex -> {
                    assertThat(ex.getCode()).isEqualTo("PLACE_CLOSED");
                    assertThat(ex.getStatus().value()).isEqualTo(409);
                });
    }

    @Test
    void openPlaceIsWritable() {
        when(posts.check("post-1", "viewer")).thenReturn(new ContentAccessResponse(true, true, "owner"));
        assertThat(service.requireWritable(TargetType.POST, "post-1", "viewer").interactionClosed()).isFalse();
    }
}
