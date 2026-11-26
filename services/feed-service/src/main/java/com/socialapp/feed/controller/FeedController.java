package com.socialapp.feed.controller;

import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.exception.UnauthorizedException;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.feed.dto.FeedPage;
import com.socialapp.feed.dto.MarkSeenRequest;
import com.socialapp.feed.service.FeedQueryService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;


@RestController
@RequestMapping("/api/feed")
@RequiredArgsConstructor
public class FeedController {

    private final FeedQueryService feedQueryService;

    @GetMapping("/me")
    public ResponseEntity<ApiResponse<FeedPage>> getMyFeed(
            @RequestParam(name = "page", defaultValue = "0") int page,
            @RequestParam(name = "size", defaultValue = "20") int size) {

        String userId = requireUserId();
        return ResponseEntity.ok(ApiResponse.success(feedQueryService.getFeedPage(userId, page, size)));
    }

    /** Called by the client once a post has actually rendered in the feed — see FeedQueryService for how this affects ranking. */
    @PostMapping("/seen")
    public ResponseEntity<ApiResponse<Void>> markSeen(@RequestBody MarkSeenRequest request) {
        String userId = requireUserId();
        feedQueryService.markSeen(userId, request.postIds());
        return ResponseEntity.ok(ApiResponse.success(null));
    }

    private String requireUserId() {
        String userId = CurrentUserContext.getUserId();
        if (userId == null) {
            throw new UnauthorizedException("Authentication required");
        }
        return userId;
    }
}
