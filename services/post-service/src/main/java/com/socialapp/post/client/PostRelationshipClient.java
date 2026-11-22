package com.socialapp.post.client;

import org.springframework.cloud.openfeign.FeignClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;

@FeignClient(name = "user-service", contextId = "postRelationshipClient")
public interface PostRelationshipClient {
    @GetMapping("/internal/users/relationship")
    Relationship get(@RequestParam("authorId") String authorId, @RequestParam("viewerId") String viewerId);

    record Relationship(boolean blocked, boolean friends) {}
}
