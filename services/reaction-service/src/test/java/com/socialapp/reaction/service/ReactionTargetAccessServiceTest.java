package com.socialapp.reaction.service;

import com.socialapp.common.enums.TargetType;
import com.socialapp.common.exception.ResourceNotFoundException;
import com.socialapp.reaction.client.CommentAccessClient;
import com.socialapp.reaction.client.PostAccessClient;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;

class ReactionTargetAccessServiceTest {

    /** Reels/Stories were removed from P0: legacy targets must read as "not found". */
    @ParameterizedTest
    @EnumSource(value = TargetType.class, names = {"REEL", "STORY"})
    void retiredTargets_areTreatedAsMissing(TargetType type) {
        PostAccessClient posts = mock(PostAccessClient.class);
        CommentAccessClient comments = mock(CommentAccessClient.class);
        ReactionTargetAccessService service = new ReactionTargetAccessService(posts, comments);

        assertThatThrownBy(() -> service.requireReadable(type, "legacy-1", "viewer-1"))
                .isInstanceOf(ResourceNotFoundException.class);
        verifyNoInteractions(posts, comments);
    }

    /** PB-27 AC1: an outsider reacting to a FRIENDS REVIEW read anonymously gets 403 PERMISSION_DENIED. */
    @org.junit.jupiter.api.Test
    void inaccessiblePost_isRefusedWithPermissionDenied() {
        PostAccessClient posts = mock(PostAccessClient.class);
        org.mockito.Mockito.when(posts.check("review-1", "stranger"))
                .thenReturn(new com.socialapp.common.dto.ContentAccessResponse(true, false, "author"));
        ReactionTargetAccessService service = new ReactionTargetAccessService(posts, mock(CommentAccessClient.class));

        assertThatThrownBy(() -> service.requireReadable(TargetType.POST, "review-1", "stranger"))
                .isInstanceOf(com.socialapp.common.exception.ForbiddenException.class)
                .extracting("code").isEqualTo("PERMISSION_DENIED");
    }
}
