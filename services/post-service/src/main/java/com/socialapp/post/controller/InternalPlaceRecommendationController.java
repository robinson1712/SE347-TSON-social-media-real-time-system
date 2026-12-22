package com.socialapp.post.controller;

import com.socialapp.post.dto.PlaceRecommendationInput;
import com.socialapp.post.repository.PlaceRecommendationInputRepository;
import io.swagger.v3.oas.annotations.Hidden;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Private service network. The Gateway does not expose this read-only endpoint. */
@Hidden
@RestController
@RequestMapping("/internal/places")
@RequiredArgsConstructor
public class InternalPlaceRecommendationController {
    private final PlaceRecommendationInputRepository input;

    @GetMapping("/recommendation-input")
    public PlaceRecommendationInput recommendationInput(@RequestParam(defaultValue = "") String after,
                                                         @RequestParam(defaultValue = "100") int limit) {
        return input.page(after, Math.max(1, Math.min(limit, 200)));
    }
}
