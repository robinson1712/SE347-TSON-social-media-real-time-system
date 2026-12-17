package com.socialapp.comment.service;

import com.socialapp.comment.client.PostAccessClient;
import com.socialapp.common.enums.TargetType;
import com.socialapp.common.exception.ResourceNotFoundException;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;

class CommentTargetAccessServiceTest {

    /** Reels/Stories were removed from P0: legacy targets must read as "not found". */
    @ParameterizedTest
    @EnumSource(value = TargetType.class, names = {"REEL", "STORY"})
    void retiredTargets_areTreatedAsMissing(TargetType type) {
        PostAccessClient posts = mock(PostAccessClient.class);
        CommentTargetAccessService service = new CommentTargetAccessService(posts);

        assertThatThrownBy(() -> service.requireReadable(type, "legacy-1", "viewer-1"))
                .isInstanceOf(ResourceNotFoundException.class);
        verifyNoInteractions(posts);
    }

    /** PB-27 AC1: an outsider commenting on a FRIENDS REVIEW read anonymously gets 403 PERMISSION_DENIED. */
    @org.junit.jupiter.api.Test
    void anonymousReaderComment_isRefusedWithPermissionDenied() {
        PostAccessClient posts = mock(PostAccessClient.class);
        org.mockito.Mockito.when(posts.check("review-1", "stranger"))
                .thenReturn(new com.socialapp.common.dto.ContentAccessResponse(true, false, null, false, true));
        CommentTargetAccessService service = new CommentTargetAccessService(posts);

        assertThatThrownBy(() -> service.requireWritable(TargetType.POST, "review-1", "stranger"))
                .isInstanceOf(com.socialapp.common.exception.CodedApiException.class)
                .extracting("code").isEqualTo("PERMISSION_DENIED");
    }

    @org.junit.jupiter.api.Test
    void postAccessOutage_throwsServiceUnavailableInsteadOf500() {
        PostAccessClient posts = mock(PostAccessClient.class);
        org.mockito.Mockito.when(posts.check("post-1", "viewer-1"))
                .thenThrow(new org.springframework.cloud.client.circuitbreaker.NoFallbackAvailableException(
                        "No fallback available.", new RuntimeException("timeout")));
        CommentTargetAccessService service = new CommentTargetAccessService(posts);

        assertThatThrownBy(() -> service.requireReadable(TargetType.POST, "post-1", "viewer-1"))
                .isInstanceOf(com.socialapp.common.exception.ServiceUnavailableException.class);
    }
}
