package com.socialapp.fanpage.controller;

import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.dto.PageResponse;
import com.socialapp.fanpage.entity.PageFollower;
import com.socialapp.fanpage.service.FanpageService;
import io.swagger.v3.oas.annotations.Hidden;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.PageRequest;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Private service-to-service authorization API. It intentionally lives outside
 * the public /api/pages route so the API gateway does not expose it.
 */
@Hidden
@RestController
@RequestMapping("/internal/pages")
@RequiredArgsConstructor
public class InternalFanpageAuthorizationController {

    private final FanpageService fanpageService;

    @GetMapping("/{pageId}/managers/{userId}/can-post")
    public boolean canManagePosts(@PathVariable String pageId, @PathVariable String userId) {
        return fanpageService.canCreatePost(pageId, userId);
    }

    /** Followers of a page for feed fan-out. */
    @GetMapping("/{pageId}/followers")
    public ApiResponse<PageResponse<PageFollower>> followers(@PathVariable String pageId,
                                                             @RequestParam(defaultValue = "0") int page,
                                                             @RequestParam(defaultValue = "1000") int size) {
        int safePage = Math.max(0, page);
        int bounded = Math.max(1, Math.min(size, 5000));
        return ApiResponse.success(PageResponse.from(
                fanpageService.followersForService(pageId, PageRequest.of(safePage, bounded))));
    }
}
