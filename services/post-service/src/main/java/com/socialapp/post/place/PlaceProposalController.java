package com.socialapp.post.place;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.json.JsonReadFeature;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.dto.PageResponse;
import com.socialapp.common.exception.ResourceNotFoundException;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.post.entity.Post;
import com.socialapp.post.service.PostService;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestMethod;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequiredArgsConstructor
public class PlaceProposalController {
    private final PlaceProposalService proposals;
    private final PostService posts;
    private final ObjectMapper mapper;

    @PostMapping("/api/place-proposals")
    public ResponseEntity<ApiResponse<JsonNode>> create(@RequestHeader(value = "Idempotency-Key", required = false) String key,
                                                        @RequestBody(required = false) String body) {
        return ResponseEntity.status(HttpStatus.CREATED).body(ApiResponse.success(proposals.create(read(body), key)));
    }

    @PostMapping("/api/place-proposals/{id}/decision")
    public ApiResponse<JsonNode> decide(@PathVariable String id,
                                        @RequestHeader(value = "Idempotency-Key", required = false) String key,
                                        @RequestBody(required = false) String body) {
        PlaceProposalService.requireAdmin();
        return ApiResponse.success(proposals.decide(id, read(body), key));
    }

    @GetMapping("/api/places/{id}")
    public ApiResponse<PlaceProposalService.Place> place(@PathVariable String id) {
        return ApiResponse.success(visiblePlace(id));
    }

    @GetMapping("/api/places/{id}/posts")
    public ApiResponse<PageResponse<Post>> placePosts(@PathVariable String id,
                                                       @RequestParam(defaultValue = "0") int page,
                                                       @RequestParam(defaultValue = "20") int size,
                                                       @RequestParam(required = false) String postType) {
        visiblePlace(id);
        return ApiResponse.success(PageResponse.from(posts.getPublishedPostsAtPlace(id, CurrentUserContext.getUserId(),
                postType, PageRequest.of(page, size, Sort.by(Sort.Order.desc("createdAt"), Sort.Order.desc("id"))))));
    }

    @GetMapping("/api/places/{id}/rating")
    public ApiResponse<PlaceProposalService.PlaceRating> placeRating(@PathVariable String id) {
        visiblePlace(id);
        return ApiResponse.success(proposals.rating(id));
    }

    @PatchMapping("/api/places/{id}")
    public ApiResponse<PlaceProposalService.Place> update(@PathVariable String id, @RequestBody(required = false) String body) {
        PlaceProposalService.requireAdmin();
        return ApiResponse.success(proposals.updatePlace(id, read(body)));
    }

    @RequestMapping(path = "/api/places/{id}", method = {RequestMethod.PUT, RequestMethod.DELETE})
    public ResponseEntity<Void> unsupportedManagementMethod() {
        PlaceProposalService.requireAdmin();
        return ResponseEntity.status(HttpStatus.METHOD_NOT_ALLOWED).header("Allow", "GET, PATCH").build();
    }

    private PlaceProposalService.Place visiblePlace(String id) {
        var place = proposals.byId(id);
        if (!"ACTIVE".equals(place.recordStatus()) && !PlaceProposalService.isAdmin()) {
            throw new ResourceNotFoundException("Place not found");
        }
        return place;
    }

    private JsonNode read(String body) {
        if (body == null || body.isBlank()) {
            throw new PlaceRequestException(HttpStatus.BAD_REQUEST, "BAD_REQUEST", "Missing JSON request");
        }
        try {
            // Parse non-standard NaN/Infinity only here so coordinate validation can return 422.
            return mapper.reader().with(JsonReadFeature.ALLOW_NON_NUMERIC_NUMBERS.mappedFeature())
                    .with(DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY, DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                    .readTree(body);
        } catch (JsonProcessingException error) {
            throw new PlaceRequestException(HttpStatus.BAD_REQUEST, "BAD_REQUEST", "Malformed JSON request");
        }
    }
}
