package com.socialapp.user.controller;

import com.socialapp.user.dto.RelationshipAccessResponse;
import com.socialapp.user.service.FriendshipService;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Private service network only; the public Gateway has no /internal route. */
@RestController
@RequestMapping("/internal/users")
@RequiredArgsConstructor
public class InternalRelationshipController {
    private final FriendshipService friendships;

    @GetMapping("/relationship")
    public RelationshipAccessResponse get(@RequestParam String authorId, @RequestParam String viewerId) {
        return friendships.relationshipAccess(authorId, viewerId);
    }
}
