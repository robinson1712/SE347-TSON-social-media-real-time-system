package com.socialapp.user.controller;

import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.dto.PageResponse;
import com.socialapp.common.exception.UnauthorizedException;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.user.dto.MediaUrlRequest;
import com.socialapp.user.dto.UpdateProfileRequest;
import com.socialapp.user.dto.UserProfileResponse;
import com.socialapp.user.service.UserProfileService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.Pageable;
import org.springframework.data.web.PageableDefault;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/users")
@RequiredArgsConstructor
public class UserProfileController {

    private final UserProfileService userProfileService;

    @GetMapping("/{id}")
    public ResponseEntity<ApiResponse<UserProfileResponse>> getProfile(@PathVariable String id) {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(ApiResponse.success(userProfileService.getProfile(id, requireViewer())));
    }

    @GetMapping("/search")
    public ResponseEntity<ApiResponse<PageResponse<UserProfileResponse>>> search(
            @RequestParam String q,
            @PageableDefault(size = 20) Pageable pageable) {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(ApiResponse.success(PageResponse.from(
                        userProfileService.search(q, requireViewer(), pageable))));
    }

    @GetMapping("/me")
    public ResponseEntity<ApiResponse<UserProfileResponse>> getMe(
            @RequestHeader(value = "X-User-Email", required = false) String userEmail) {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(ApiResponse.success(userProfileService.getMe(CurrentUserContext.getUserId(), userEmail)));
    }

    @PutMapping("/me")
    public ResponseEntity<ApiResponse<UserProfileResponse>> updateMe(@Valid @RequestBody UpdateProfileRequest request) {
        return ResponseEntity.ok(ApiResponse.success("Profile updated",
                userProfileService.updateMe(CurrentUserContext.getUserId(), request)));
    }

    @PutMapping("/me/avatar")
    public ResponseEntity<ApiResponse<UserProfileResponse>> updateAvatar(@Valid @RequestBody MediaUrlRequest request) {
        return ResponseEntity.ok(ApiResponse.success("Avatar updated",
                userProfileService.updateAvatar(CurrentUserContext.getUserId(), request)));
    }

    @PutMapping("/me/cover")
    public ResponseEntity<ApiResponse<UserProfileResponse>> updateCover(@Valid @RequestBody MediaUrlRequest request) {
        return ResponseEntity.ok(ApiResponse.success("Cover updated",
                userProfileService.updateCover(CurrentUserContext.getUserId(), request)));
    }

    /**
     * Profile reads apply Block rules for the viewer; api-gateway always sets one, so a request
     * without it reached the service directly and would skip those rules.
     */
    private static String requireViewer() {
        String viewer = CurrentUserContext.getUserId();
        if (viewer == null || viewer.isBlank()) {
            throw new UnauthorizedException("Authentication required");
        }
        return viewer;
    }
}
