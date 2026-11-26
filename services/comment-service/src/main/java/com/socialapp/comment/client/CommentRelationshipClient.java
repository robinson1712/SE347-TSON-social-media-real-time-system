package com.socialapp.comment.client;

import org.springframework.cloud.openfeign.FeignClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;

/** user-service private relationship lookup (blocked either direction, friends). */
@FeignClient(name = "user-service", contextId = "commentRelationshipClient")
public interface CommentRelationshipClient {
    @GetMapping("/internal/users/relationship")
    Relationship get(@RequestParam("authorId") String authorId, @RequestParam("viewerId") String viewerId);

    record Relationship(boolean blocked, boolean friends) {}
}
