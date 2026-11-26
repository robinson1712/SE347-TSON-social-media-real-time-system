package com.socialapp.comment.service;

import com.socialapp.comment.client.CommentRelationshipClient;
import com.socialapp.common.exception.CodedApiException;
import org.springframework.stereotype.Component;

/**
 * PB-54: post-level Block is enforced by post-service (comment-access). This guard covers
 * the comment author: a reply to, or a reaction on, a comment written by someone who is
 * blocked either way is a new interaction with that person and is refused. Fails closed.
 */
@Component
public class CommentBlockGuard {
    private final CommentRelationshipClient relationships;

    public CommentBlockGuard(CommentRelationshipClient relationships) {
        this.relationships = relationships;
    }

    public boolean blocked(String userA, String userB) {
        if (userA == null || userB == null || userA.isBlank() || userB.isBlank() || userA.equals(userB)) return false;
        try {
            var relationship = relationships.get(userA, userB);
            return relationship == null || relationship.blocked();
        } catch (RuntimeException failure) {
            return true;
        }
    }

    public void requireNotBlocked(String userA, String userB) {
        if (blocked(userA, userB)) throw CodedApiException.permissionDenied("A block exists between these users");
    }
}
