package com.socialapp.reaction.service;

import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.dto.ContentAccessResponse;
import com.socialapp.common.enums.TargetType;
import com.socialapp.common.exception.ForbiddenException;
import com.socialapp.common.exception.ResourceNotFoundException;
import com.socialapp.common.exception.ServiceUnavailableException;
import com.socialapp.reaction.client.CommentAccessClient;
import com.socialapp.reaction.client.PostAccessClient;
import feign.FeignException;
import feign.Request;
import feign.RetryableException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class ReactionTargetAccessServiceTest {

    private static Request dummyFeignRequest(String url) {
        return Request.create(Request.HttpMethod.GET, url, Map.of(), null, StandardCharsets.UTF_8, null);
    }

    /** Reels/Stories were removed from P0: legacy targets must read as "not found". */
    @ParameterizedTest
    @EnumSource(value = TargetType.class, names = {"REEL", "STORY"})
    void retiredTargets_areTreatedAsMissing(TargetType type) {
        PostAccessClient posts = mock(PostAccessClient.class);
        CommentAccessClient comments = mock(CommentAccessClient.class);
        ReactionTargetAccessService service = new ReactionTargetAccessService(posts, comments);

        assertThatThrownBy(() -> service.requireReadable(type, "legacy-1", "viewer-1"))
                .isInstanceOf(ResourceNotFoundException.class);
        assertThat(service.isTargetCurrentlyReadable(type, "legacy-1", "viewer-1")).isFalse();
        verifyNoInteractions(posts, comments);
    }

    /** PB-27 AC1: an outsider reacting to a FRIENDS REVIEW read anonymously gets 403 PERMISSION_DENIED. */
    @Test
    void inaccessiblePost_isRefusedWithPermissionDenied() {
        PostAccessClient posts = mock(PostAccessClient.class);
        when(posts.check("review-1", "stranger"))
                .thenReturn(new ContentAccessResponse(true, false, "author"));
        ReactionTargetAccessService service = new ReactionTargetAccessService(posts, mock(CommentAccessClient.class));

        assertThatThrownBy(() -> service.requireReadable(TargetType.POST, "review-1", "stranger"))
                .isInstanceOf(ForbiddenException.class)
                .extracting("code").isEqualTo("PERMISSION_DENIED");
    }

    @Test
    void findReadablePostIds_batchesDistinctIdsInOneCallAndOmitsUnauthorizedPosts() {
        PostAccessClient posts = mock(PostAccessClient.class);
        CommentAccessClient comments = mock(CommentAccessClient.class);
        when(posts.getVisibleBatch("p-1,p-2,p-3", "viewer-1"))
                .thenReturn(ApiResponse.success(List.of(
                        new PostAccessClient.VisiblePostSummary("p-1"),
                        new PostAccessClient.VisiblePostSummary("p-3"))));
        ReactionTargetAccessService service = new ReactionTargetAccessService(posts, comments);

        Set<String> readable = service.findReadablePostIds(List.of("p-1", " p-2 ", "p-1", "p-3", " "), "viewer-1");

        assertThat(readable).containsExactlyInAnyOrder("p-1", "p-3");
        verify(posts).getVisibleBatch(eq("p-1,p-2,p-3"), eq("viewer-1"));
        verifyNoInteractions(comments);
    }

    @Test
    void findReadablePostIds_throws503OnUpstreamTimeout5xxOrMalformedResponse() {
        PostAccessClient posts = mock(PostAccessClient.class);
        ReactionTargetAccessService service = new ReactionTargetAccessService(posts, mock(CommentAccessClient.class));

        when(posts.getVisibleBatch("p-1", "viewer-1"))
                .thenThrow(new RetryableException(
                        -1, "Read timed out", Request.HttpMethod.GET, (Long) null, dummyFeignRequest("/internal/posts/batch")));
        assertThatThrownBy(() -> service.findReadablePostIds(List.of("p-1"), "viewer-1"))
                .isInstanceOf(ServiceUnavailableException.class);

        when(posts.getVisibleBatch("p-2", "viewer-1"))
                .thenThrow(new FeignException.InternalServerError(
                        "500", dummyFeignRequest("/internal/posts/batch"), null, Map.of()));
        assertThatThrownBy(() -> service.findReadablePostIds(List.of("p-2"), "viewer-1"))
                .isInstanceOf(ServiceUnavailableException.class);

        when(posts.getVisibleBatch("p-3", "viewer-1"))
                .thenReturn(ApiResponse.error("upstream error"));
        assertThatThrownBy(() -> service.findReadablePostIds(List.of("p-3"), "viewer-1"))
                .isInstanceOf(ServiceUnavailableException.class);
    }

    @Test
    void isTargetCurrentlyReadable_failsClosedOn403And404ButThrows503On5xxOrTimeout() {
        PostAccessClient posts = mock(PostAccessClient.class);
        CommentAccessClient comments = mock(CommentAccessClient.class);
        ReactionTargetAccessService service = new ReactionTargetAccessService(posts, comments);

        when(comments.check("c-ok", "viewer-1"))
                .thenReturn(new ContentAccessResponse(true, true, "author-1"));
        when(comments.check("c-forbidden", "viewer-1"))
                .thenReturn(new ContentAccessResponse(true, false, null));
        when(comments.check("c-404", "viewer-1"))
                .thenThrow(new FeignException.NotFound(
                        "404", dummyFeignRequest("/internal/comments/c-404/reaction-access"), null, Map.of()));
        when(comments.check("c-403", "viewer-1"))
                .thenThrow(new FeignException.Forbidden(
                        "403", dummyFeignRequest("/internal/comments/c-403/reaction-access"), null, Map.of()));
        when(comments.check("c-503", "viewer-1"))
                .thenThrow(new FeignException.ServiceUnavailable(
                        "503", dummyFeignRequest("/internal/comments/c-503/reaction-access"), null, Map.of()));
        when(comments.check("c-timeout", "viewer-1"))
                .thenThrow(new RuntimeException("connection refused"));

        assertThat(service.isTargetCurrentlyReadable(TargetType.COMMENT, "c-ok", "viewer-1")).isTrue();
        assertThat(service.isTargetCurrentlyReadable(TargetType.COMMENT, "c-forbidden", "viewer-1")).isFalse();
        assertThat(service.isTargetCurrentlyReadable(TargetType.COMMENT, "c-404", "viewer-1")).isFalse();
        assertThat(service.isTargetCurrentlyReadable(TargetType.COMMENT, "c-403", "viewer-1")).isFalse();
        assertThatThrownBy(() -> service.isTargetCurrentlyReadable(TargetType.COMMENT, "c-503", "viewer-1"))
                .isInstanceOf(ServiceUnavailableException.class);
        assertThatThrownBy(() -> service.isTargetCurrentlyReadable(TargetType.COMMENT, "c-timeout", "viewer-1"))
                .isInstanceOf(ServiceUnavailableException.class);
    }

    @Test
    void requireReadable_throws503OnUpstreamTimeoutOrOutage() {
        PostAccessClient posts = mock(PostAccessClient.class);
        CommentAccessClient comments = mock(CommentAccessClient.class);
        ReactionTargetAccessService service = new ReactionTargetAccessService(posts, comments);

        when(posts.check("p-timeout", "viewer-1"))
                .thenThrow(new RetryableException(
                        -1, "Read timed out", Request.HttpMethod.GET, (Long) null, dummyFeignRequest("/internal/posts/p-timeout/comment-access")));
        when(comments.check("c-down", "viewer-1"))
                .thenThrow(new FeignException.ServiceUnavailable(
                        "503", dummyFeignRequest("/internal/comments/c-down/reaction-access"), null, Map.of()));

        assertThatThrownBy(() -> service.requireReadable(TargetType.POST, "p-timeout", "viewer-1"))
                .isInstanceOf(ServiceUnavailableException.class);
        assertThatThrownBy(() -> service.requireReadable(TargetType.COMMENT, "c-down", "viewer-1"))
                .isInstanceOf(ServiceUnavailableException.class);
    }
}
