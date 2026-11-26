package com.socialapp.chat.service;

import com.socialapp.chat.client.ChatRelationshipClient;
import com.socialapp.common.exception.ForbiddenException;
import com.socialapp.common.exception.ServiceUnavailableException;
import org.springframework.stereotype.Component;

/**
 * PB-54: a Block in either direction stops every new 1–1 chat interaction (opening a
 * conversation, sending a message over REST or STOMP). Existing conversations and their
 * history are left untouched and stay readable. Fails closed when user-service is down.
 * PB-34 chat requests reuse this guard.
 */
@Component
public class ChatBlockGuard {
    private final ChatRelationshipClient relationships;

    public ChatBlockGuard(ChatRelationshipClient relationships) {
        this.relationships = relationships;
    }

    public void requireNotBlocked(String userA, String userB) {
        if (userA == null || userB == null || userA.equals(userB)) return;
        ChatRelationshipClient.Relationship relationship;
        try {
            relationship = relationships.get(userA, userB);
        } catch (RuntimeException failure) {
            throw new ServiceUnavailableException("Cannot verify block status right now; please retry");
        }
        if (relationship == null) throw new ServiceUnavailableException("Cannot verify block status right now; please retry");
        if (relationship.blocked()) throw new ForbiddenException("A block exists between these users");
    }
}
