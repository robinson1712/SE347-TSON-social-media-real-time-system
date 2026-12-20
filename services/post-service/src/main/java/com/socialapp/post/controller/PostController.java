package com.socialapp.post.controller;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.dto.PageResponse;
import com.socialapp.common.exception.BadRequestException;
import com.socialapp.common.exception.UnauthorizedException;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.post.dto.CreatePostRequest;
import com.socialapp.post.dto.PlaceLinkedPostPayload;
import com.socialapp.post.dto.ShareRequest;
import com.socialapp.post.dto.UpdatePostRequest;
import com.socialapp.post.entity.Post;
import com.socialapp.post.service.PostPayloadFailure;
import com.socialapp.post.service.PostService;
import com.socialapp.post.service.PlaceLinkedPostService;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.Arrays;
import java.time.Instant;
import java.util.List;

@RestController
@RequestMapping("/api/posts")
@RequiredArgsConstructor
public class PostController {

    private final PostService postService;
    private final ObjectMapper objectMapper;
    private final PlaceLinkedPostService placeLinkedPosts;

    /**
     * Cutover switch (PB-01 §3): new user Posts must reference a Place or a pending Proposal.
     * Only re-enable the legacy unlinked create/share paths as a rollback measure.
     */
    @org.springframework.beans.factory.annotation.Value("${posts.legacy-create-enabled:false}")
    private boolean legacyCreateEnabled;

    @PostMapping
    public ResponseEntity<?> createPost(@RequestBody JsonNode body,
                                       @RequestHeader(name = "Idempotency-Key", required = false) String key,
                                       @RequestHeader(name = "X-Fanpage-Id", required = false) String fanpageHeader,
                                       @RequestParam(required = false) String actingFanpageId) {
        if (PlaceLinkedPostPayload.isTyped(body)) {
            if (!CurrentUserContext.isAuthenticated()) throw new UnauthorizedException("Authentication required");
            if ("REVIEW".equals(body.path("postType").textValue())
                    && (hasText(fanpageHeader) || hasText(actingFanpageId))) {
                // PB-21 AC6: a Fanpage never writes a REVIEW; its managers use their personal account.
                throw new PostPayloadFailure(403, "PERMISSION_DENIED",
                        "Fanpage không được tạo REVIEW; hãy dùng tài khoản cá nhân.");
            }
            var error = PlaceLinkedPostPayload.validationError(body);
            if (error.isPresent()) {
                return ResponseEntity.unprocessableEntity()
                        .body(new PostPayloadError(false, "Invalid place-linked Post payload", error.get(), Instant.now()));
            }
            if (key == null || key.isBlank() || key.length() > 128) {
                throw new BadRequestException("Idempotency-Key is required for place-linked Posts");
            }
            return ResponseEntity.status(HttpStatus.CREATED)
                    .body(ApiResponse.success(placeLinkedPosts.create(body, key)));
        }
        rejectUnlinkedCreate();
        rejectActorFields(body);
        Post post = postService.createPost(bindLegacy(body, CreatePostRequest.class));
        return ResponseEntity.status(HttpStatus.CREATED).body(ApiResponse.success("Post created", post));
    }

    @GetMapping("/{id}")
    public ResponseEntity<?> getPost(@PathVariable String id) {
        var typed = placeLinkedPosts.read(id, CurrentUserContext.getUserId());
        if (typed.isPresent()) return ResponseEntity.ok().cacheControl(org.springframework.http.CacheControl.noStore())
                .body(ApiResponse.success(typed.get()));
        if (!CurrentUserContext.isAuthenticated()) throw new UnauthorizedException("Authentication required for legacy Posts");
        return ResponseEntity.ok(ApiResponse.success(postService.getVisiblePost(id, CurrentUserContext.getUserId())));
    }

    @GetMapping("/search")
    public ResponseEntity<ApiResponse<PageResponse<Post>>> search(
            @RequestParam String q,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size) {
        validatePagination(page, size);
        Pageable pageable = PageRequest.of(page, size, Sort.by(Sort.Direction.DESC, "createdAt"));
        return ResponseEntity.ok(ApiResponse.success(PageResponse.from(postService.searchPublicPosts(q, pageable))));
    }

    @PutMapping("/{id}")
    public ResponseEntity<ApiResponse<Post>> updatePost(@PathVariable String id, @RequestBody JsonNode body) {
        rejectActorFields(body);
        if (PlaceLinkedPostPayload.isTyped(body)) throw new BadRequestException("Legacy PUT cannot change place-linked Post fields");
        return ResponseEntity.ok(ApiResponse.success("Post updated", postService.updatePost(id, bindLegacy(body, UpdatePostRequest.class))));
    }

    @PatchMapping("/{id}/visibility")
    public ResponseEntity<?> updateVisibility(@PathVariable String id,
                                              @RequestBody JsonNode body,
                                              @RequestHeader(name = "Idempotency-Key", required = false) String key) {
        if (!CurrentUserContext.isAuthenticated()) throw new UnauthorizedException("Authentication required");
        var error = PlaceLinkedPostPayload.visibilityPatchError(body);
        if (error.isPresent()) {
            return ResponseEntity.unprocessableEntity()
                    .body(new PostPayloadError(false, "Invalid visibility patch payload", error.get(), Instant.now()));
        }
        if (key == null || key.isBlank() || key.length() > 128) {
            throw new BadRequestException("Idempotency-Key is required for visibility updates");
        }
        return ResponseEntity.ok()
                .cacheControl(org.springframework.http.CacheControl.noStore())
                .body(ApiResponse.success(placeLinkedPosts.updateVisibility(id, body, key)));
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }

    private void rejectUnlinkedCreate() {
        if (!CurrentUserContext.isAuthenticated()) throw new UnauthorizedException("Authentication required");
        if (!legacyCreateEnabled) {
            throw new PostPayloadFailure(422, "INVALID_PLACE_REFERENCE",
                    "A new Post must reference exactly one Place or pending Place proposal");
        }
    }

    private static void rejectActorFields(JsonNode body) {
        if (body.has("authorId") || body.has("raterId")) throw new BadRequestException("Actor fields are server-controlled");
    }

    private <T> T bindLegacy(JsonNode body, Class<T> type) {
        if (!body.isObject()) throw new BadRequestException("Expected a Post object");
        try {
            return objectMapper.treeToValue(body, type);
        } catch (JsonProcessingException ex) {
            throw new BadRequestException("Invalid legacy Post payload");
        }
    }

    private record PostPayloadError(boolean success, String message, String code, Instant timestamp) {}

    @DeleteMapping("/{id}")
    public ResponseEntity<ApiResponse<Void>> deletePost(@PathVariable String id) {
        if (!placeLinkedPosts.removeIfTyped(id)) postService.deletePost(id);
        return ResponseEntity.ok(ApiResponse.success("Post deleted", null));
    }

    @GetMapping("/author/{authorId}")
    public ResponseEntity<ApiResponse<PageResponse<Post>>> getByAuthor(
            @PathVariable String authorId,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size) {
        validatePagination(page, size);
        Pageable pageable = PageRequest.of(page, size,
                Sort.by(Sort.Order.desc("pinned"), Sort.Order.desc("createdAt")));
        return ResponseEntity.ok()
                .cacheControl(org.springframework.http.CacheControl.noStore())
                .body(ApiResponse.success(PageResponse.from(postService.getPostsByAuthor(authorId, pageable))));
    }

    @PutMapping("/{id}/pin")
    public ResponseEntity<ApiResponse<Post>> pinPost(@PathVariable String id) {
        return ResponseEntity.ok(ApiResponse.success("Post pinned", postService.pinPost(id)));
    }

    @DeleteMapping("/{id}/pin")
    public ResponseEntity<ApiResponse<Post>> unpinPost(@PathVariable String id) {
        return ResponseEntity.ok(ApiResponse.success("Post unpinned", postService.unpinPost(id)));
    }

    @PostMapping("/{id}/share")
    public ResponseEntity<ApiResponse<Post>> sharePost(@PathVariable String id, @RequestBody ShareRequest request) {
        rejectUnlinkedCreate();
        Post shared = postService.sharePost(id, request);
        return ResponseEntity.status(HttpStatus.CREATED).body(ApiResponse.success("Post shared", shared));
    }

    @GetMapping("/page/{pageId}")
    public ResponseEntity<ApiResponse<PageResponse<Post>>> getByPage(
            @PathVariable String pageId,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size) {
        validatePagination(page, size);
        Pageable pageable = PageRequest.of(page, size, Sort.by(Sort.Direction.DESC, "createdAt"));
        return ResponseEntity.ok(ApiResponse.success(PageResponse.from(postService.getPostsByPage(pageId, pageable))));
    }

    @GetMapping("/batch")
    public ResponseEntity<ApiResponse<List<Post>>> getBatch(@RequestParam String ids) {
        List<String> idList = Arrays.stream(ids.split(","))
                .map(String::trim)
                .filter(s -> !s.isEmpty())
                .toList();
        return ResponseEntity.ok(ApiResponse.success(postService.getVisiblePostsByIds(idList, CurrentUserContext.getUserId())));
    }

    private static void validatePagination(int page, int size) {
        if (page < 0 || size < 1 || size > 100) {
            throw new BadRequestException("Invalid pagination parameters: page must be >= 0 and size must be between 1 and 100");
        }
    }
}
