package com.socialapp.chat.client;

import org.springframework.cloud.openfeign.FeignClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;

/** user-service private relationship lookup (blocked either direction, friends). */
@FeignClient(name = "user-service", contextId = "chatRelationshipClient")
public interface ChatRelationshipClient {
    @GetMapping("/internal/users/relationship")
    Relationship get(@RequestParam("authorId") String authorId, @RequestParam("viewerId") String viewerId);

    @GetMapping("/internal/users/{id}/read-receipts")
    ReadReceipts readReceipts(@PathVariable("id") String userId);

    record Relationship(boolean blocked, boolean friends) {}

    record ReadReceipts(boolean readReceiptsEnabled) {}
}
