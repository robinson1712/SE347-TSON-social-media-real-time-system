package com.socialapp.post.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.exception.BadRequestException;
import com.socialapp.common.exception.ResourceNotFoundException;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.post.service.FanpagePlaceService;
import com.socialapp.post.service.PostService;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.Map;

/**
 * Web-app form of the Official Fanpage reply: the acting Fanpage travels in the body and the
 * reply list is a read of what the viewer may already see. The rules live in {@link FanpagePlaceService}.
 */
@RestController
public class FanpageReplyWebController {
    private final FanpagePlaceService fanpagePlaces;
    private final PostService posts;
    private final ObjectMapper mapper;

    public FanpageReplyWebController(FanpagePlaceService fanpagePlaces, PostService posts, ObjectMapper mapper) {
        this.fanpagePlaces = fanpagePlaces;
        this.posts = posts;
        this.mapper = mapper;
    }

    @PostMapping("/api/reviews/{id}/fanpage-reply")
    public ResponseEntity<ApiResponse<Map<String, Object>>> create(@PathVariable String id,
                                                                  @RequestBody(required = false) JsonNode body) {
        if (body == null || !body.isObject() || !body.hasNonNull("fanpageId") || !body.get("fanpageId").isTextual()) {
            throw new BadRequestException("fanpageId is required");
        }
        var contentOnly = mapper.createObjectNode();
        contentOnly.set("content", body.get("content"));
        Map<String, Object> reply = fanpagePlaces.reply(id, CurrentUserContext.getUserId(),
                body.get("fanpageId").textValue(), contentOnly);
        Map<String, Object> view = FanpagePlaceService.webReplyView(Map.of(
                "review_id", reply.get("reviewId"), "place_id", reply.get("placeId"), "fanpage_id", reply.get("fanpageId"),
                "content", reply.get("content"), "created_at", reply.get("createdAt"), "updated_at", reply.get("updatedAt")));
        return ResponseEntity.status(HttpStatus.CREATED).cacheControl(CacheControl.noStore())
                .body(ApiResponse.success("Reply saved", view));
    }

    @GetMapping("/api/reviews/{id}/fanpage-replies")
    public ApiResponse<List<Map<String, Object>>> list(@PathVariable String id) {
        var access = posts.commentAccess(id, CurrentUserContext.getUserId());
        if (!access.canRead()) throw new ResourceNotFoundException("REVIEW not found");
        return ApiResponse.success(fanpagePlaces.webRepliesOf(id));
    }
}
