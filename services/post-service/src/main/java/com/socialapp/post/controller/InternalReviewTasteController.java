package com.socialapp.post.controller;

import com.socialapp.post.dto.ReviewTasteInputResponse;
import com.socialapp.post.repository.ReviewTasteInputRepository;
import io.swagger.v3.oas.annotations.Hidden;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Internal, read-only API for recommendation-service. Not routed by the gateway; the caller
 * (recommendation-service) passes the authenticated user's id, so only that user's reviews are ever requested (BR-09).
 */
@Hidden
@RestController
@RequestMapping("/internal/reviews")
@RequiredArgsConstructor
public class InternalReviewTasteController {

    private final ReviewTasteInputRepository tasteInput;

    @GetMapping("/taste-input")
    public ReviewTasteInputResponse tasteInput(@RequestParam String authorId) {
        return tasteInput.tasteInput(authorId);
    }
}
