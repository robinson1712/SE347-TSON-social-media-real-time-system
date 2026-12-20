package com.socialapp.comment.controller;

import com.socialapp.comment.dto.CommentView;
import com.socialapp.comment.dto.CreateCommentRequest;
import com.socialapp.comment.dto.UpdateCommentRequest;
import com.socialapp.comment.service.CommentService;
import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.dto.PageResponse;
import com.socialapp.common.enums.TargetType;
import com.socialapp.common.exception.BadRequestException;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/comments")
@RequiredArgsConstructor
public class CommentController {

    private final CommentService commentService;

    @PostMapping
    public ResponseEntity<ApiResponse<CommentView>> createComment(@RequestBody CreateCommentRequest request) {
        CommentView comment = commentService.createComment(request);
        return ResponseEntity.status(HttpStatus.CREATED).body(ApiResponse.success("Comment created", comment));
    }

    // Was /post/{postId}; the target is a
    // (targetType, targetId) pair instead of an implicit "always a post" path.
    @GetMapping
    public ResponseEntity<ApiResponse<PageResponse<CommentView>>> getTopLevelComments(
            @RequestParam TargetType targetType,
            @RequestParam String targetId,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size) {
        validatePagination(page, size);
        Pageable pageable = PageRequest.of(page, size, Sort.by(Sort.Direction.DESC, "createdAt"));
        return ResponseEntity.ok(ApiResponse.success(
                PageResponse.from(commentService.getTopLevelComments(targetType, targetId, pageable))));
    }

    @GetMapping("/{id}/replies")
    public ResponseEntity<ApiResponse<PageResponse<CommentView>>> getReplies(
            @PathVariable String id,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size) {
        validatePagination(page, size);
        Pageable pageable = PageRequest.of(page, size, Sort.by(Sort.Direction.ASC, "createdAt"));
        return ResponseEntity.ok(ApiResponse.success(PageResponse.from(commentService.getReplies(id, pageable))));
    }

    private static void validatePagination(int page, int size) {
        if (page < 0 || size < 1 || size > 100) {
            throw new BadRequestException("Invalid pagination parameters: page must be >= 0 and size must be between 1 and 100");
        }
    }

    @PutMapping("/{id}")
    public ResponseEntity<ApiResponse<CommentView>> updateComment(@PathVariable String id, @RequestBody UpdateCommentRequest request) {
        return ResponseEntity.ok(ApiResponse.success("Comment updated", commentService.updateComment(id, request)));
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<ApiResponse<Void>> deleteComment(@PathVariable String id) {
        commentService.deleteComment(id);
        return ResponseEntity.ok(ApiResponse.success("Comment deleted", null));
    }
}
