package com.socialapp.chat.service;

import com.socialapp.chat.client.ChatFanpageClient;
import com.socialapp.chat.client.ChatRelationshipClient;
import com.socialapp.chat.document.ChatRequest;
import com.socialapp.chat.document.ChatRequestStatus;
import com.socialapp.chat.document.Conversation;
import com.socialapp.chat.document.ConversationType;
import com.socialapp.chat.repository.ChatRequestRepository;
import com.socialapp.common.exception.ForbiddenException;
import com.socialapp.common.exception.ServiceUnavailableException;
import org.springframework.stereotype.Component;

/**
 * PB-34: who may open or write in a direct conversation.
 * <ul>
 *   <li>Friends (an accepted friendship, not a Follow) may message each other directly.</li>
 *   <li>Anyone else needs an ACCEPTED chat request first.</li>
 *   <li>A Fanpage conversation stays open only while the Fanpage is Official and the sender still manages it.</li>
 *   <li>A Block in either direction stops everything (PB-54).</li>
 * </ul>
 * Every lookup fails closed: if user-service or fanpage-service cannot answer, nothing is written.
 */
@Component
public class DirectChatAccess {

    public static final String CHAT_REQUEST_REQUIRED = "CHAT_REQUEST_REQUIRED";
    public static final String BLOCKED = "BLOCKED";
    public static final String FANPAGE_CHAT_NOT_ALLOWED = "FANPAGE_CHAT_NOT_ALLOWED";

    private final ChatRelationshipClient relationships;
    private final ChatFanpageClient fanpages;
    private final ChatRequestRepository requests;

    public DirectChatAccess(ChatRelationshipClient relationships, ChatFanpageClient fanpages,
                            ChatRequestRepository requests) {
        this.relationships = relationships;
        this.fanpages = fanpages;
        this.requests = requests;
    }

    /** Relationship between two different users; throws when blocked or when it cannot be checked. */
    public ChatRelationshipClient.Relationship requireNotBlocked(String userA, String userB) {
        ChatRelationshipClient.Relationship relationship;
        try {
            relationship = relationships.get(userA, userB);
        } catch (RuntimeException failure) {
            throw new ServiceUnavailableException("Cannot verify the relationship right now; please retry");
        }
        if (relationship == null) {
            throw new ServiceUnavailableException("Cannot verify the relationship right now; please retry");
        }
        if (relationship.blocked()) {
            throw new ForbiddenException("A block exists between these users", BLOCKED);
        }
        return relationship;
    }

    /** A personal 1–1 conversation may be opened by friends, or after a chat request was accepted. */
    public void requireCanOpenPersonal(String userA, String userB) {
        ChatRelationshipClient.Relationship relationship = requireNotBlocked(userA, userB);
        if (relationship.friends() || requests.existsPersonalBetween(userA, userB, ChatRequestStatus.ACCEPTED)) {
            return;
        }
        throw chatRequestRequired();
    }

    /** Group conversations are only created between friends; strangers go through a chat request. */
    public void requireFriends(String userA, String userB) {
        if (!requireNotBlocked(userA, userB).friends()) {
            throw chatRequestRequired();
        }
    }

    /** userId may act for fanpageId only while the Fanpage is Official and userId manages it. */
    public void requireFanpageSender(String fanpageId, String userId) {
        ChatFanpageClient.ChatAccess access;
        try {
            access = fanpages.chatAccess(fanpageId, userId);
        } catch (RuntimeException failure) {
            throw new ServiceUnavailableException("Cannot verify the Fanpage right now; please retry");
        }
        if (access == null) {
            throw new ServiceUnavailableException("Cannot verify the Fanpage right now; please retry");
        }
        if (!access.official() || !access.manager()) {
            throw new ForbiddenException("Only a manager of an Official Fanpage may send chat requests for it",
                    FANPAGE_CHAT_NOT_ALLOWED);
        }
    }

    /** Checked on every message, before anything is stored or broadcast. The caller already checked membership. */
    public void requireCanSend(Conversation conversation, String senderId) {
        if (conversation.getType() != ConversationType.PRIVATE) {
            return;
        }
        String otherId = conversation.getParticipantIds().stream()
                .filter(id -> !id.equals(senderId)).findFirst().orElse(null);
        if (otherId == null) {
            return;
        }
        if (conversation.getFanpageId() == null) {
            requireCanOpenPersonal(senderId, otherId);
            return;
        }
        requireNotBlocked(senderId, otherId);
        ChatRequest request = conversation.getChatRequestId() == null ? null
                : requests.findById(conversation.getChatRequestId()).orElse(null);
        if (request == null || request.getStatus() != ChatRequestStatus.ACCEPTED
                || !conversation.getFanpageId().equals(request.getFanpageId())) {
            throw chatRequestRequired();
        }
        if (senderId.equals(request.getSenderId())) {
            requireFanpageSender(conversation.getFanpageId(), senderId);
        }
    }

    private static ForbiddenException chatRequestRequired() {
        return new ForbiddenException("Send a chat request and wait until it is accepted", CHAT_REQUEST_REQUIRED);
    }
}
