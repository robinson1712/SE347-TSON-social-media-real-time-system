package com.socialapp.post.controller;

import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.dto.ContentAccessResponse;
import com.socialapp.post.dto.InternalFeedPostView;
import com.socialapp.post.service.PostService;
import io.swagger.v3.oas.annotations.Hidden;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.Arrays;
import java.util.List;

/** Internal API; no /api route is configured for it at the public gateway. */
@Hidden
@RestController
@RequestMapping("/internal/posts")
@RequiredArgsConstructor
public class InternalPostAccessController {

    private final PostService postService;

    @GetMapping("/media-access")
    public boolean mediaAccess(@RequestParam String mediaUrl, @RequestParam String ownerId,
                               @RequestParam(required = false, defaultValue = "") String viewerId) {
        // An empty viewerId is a Guest: only media that a Guest may read is granted.
        return postService.canReadMedia(mediaUrl,ownerId,viewerId);
    }

    @GetMapping("/{id}/comment-access")
    public ContentAccessResponse commentAccess(@PathVariable String id, @RequestParam String viewerId) {
        return postService.commentAccess(id, viewerId);
    }

    @GetMapping("/batch")
    public ApiResponse<List<InternalFeedPostView>> batch(@RequestParam String ids, @RequestParam String viewerId) {
        List<String> idList = Arrays.stream(ids.split(","))
                .map(String::trim)
                .filter(id -> !id.isEmpty())
                .toList();
        return ApiResponse.success(postService.toInternalFeedViews(postService.getVisiblePostsByIds(idList, viewerId)));
    }

    @GetMapping("/recent-public-reviews")
    public List<String> recentPublicReviews(@RequestParam String viewerId,
                                            @RequestParam(defaultValue = "30") int limit) {
        return postService.getRecentPublicReviewIds(viewerId, limit);
    }

    @GetMapping("/author/{authorId}/recent")
    public ApiResponse<List<InternalFeedPostView>> recentByAuthor(@PathVariable String authorId,
                                                                  @RequestParam String viewerId,
                                                                  @RequestParam(defaultValue = "20") int limit) {
        return ApiResponse.success(postService.toInternalFeedViews(postService.getRecentVisibleByAuthor(authorId, viewerId, limit)));
    }
}
