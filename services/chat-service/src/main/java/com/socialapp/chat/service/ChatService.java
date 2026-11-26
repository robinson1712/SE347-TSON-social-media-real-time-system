package com.socialapp.chat.service;

import com.socialapp.chat.document.Conversation;
import com.socialapp.chat.document.ConversationType;
import com.socialapp.chat.document.Message;
import com.socialapp.chat.repository.ConversationRepository;
import com.socialapp.chat.repository.MessageRepository;
import com.socialapp.common.exception.ForbiddenException;
import com.socialapp.common.exception.ResourceNotFoundException;
import com.socialapp.common.security.CurrentUserContext;
import lombok.RequiredArgsConstructor;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

@Service
@RequiredArgsConstructor
public class ChatService {

    private final ConversationRepository conversationRepository;
    private final MessageRepository messageRepository;
    private final StringRedisTemplate redisTemplate;
    private final DirectChatAccess access;

    /**
     * Opens (or reuses) a conversation for the caller. A 1–1 conversation needs friendship or an
     * accepted chat request (PB-34); a Block in either direction refuses it (PB-54), while an old
     * conversation stays readable through getConversations/getMessages.
     */
    public Conversation createConversation(List<String> participantIds) {
        String currentUserId = CurrentUserContext.getUserId();
        Set<String> distinct = new LinkedHashSet<>();
        if (participantIds != null) {
            participantIds.stream().filter(id -> id != null && !id.isBlank()).forEach(distinct::add);
        }
        distinct.add(currentUserId);

        if (distinct.size() == 2) {
            String otherId = distinct.stream().filter(id -> !id.equals(currentUserId)).findFirst().orElseThrow();
            access.requireCanOpenPersonal(currentUserId, otherId);
            return openPrivate(currentUserId, otherId, null, null);
        }

        for (String participantId : distinct) {
            if (!participantId.equals(currentUserId)) {
                access.requireFriends(currentUserId, participantId);
            }
        }
        Conversation conversation = Conversation.builder()
                .type(ConversationType.GROUP)
                .participantIds(new ArrayList<>(distinct))
                .createdAt(Instant.now())
                .build();
        return conversationRepository.save(conversation);
    }

    /**
     * Returns the single PRIVATE conversation for this pair (or Fanpage, manager and recipient), creating
     * it if needed. New conversations get an id derived from the pair, so two concurrent calls cannot
     * create two conversations: the loser of the insert race reads the winner's document.
     * Callers must check access first.
     */
    public Conversation openPrivate(String userA, String userB, String fanpageId, String chatRequestId) {
        Optional<Conversation> existing = fanpageId == null
                ? conversationRepository.findPrivateConversation(userA, userB)
                : conversationRepository.findFanpageConversation(fanpageId, userA, userB);
        if (existing.isPresent()) {
            return existing.get();
        }
        String id;
        if (fanpageId == null) {
            boolean ordered = userA.compareTo(userB) < 0;
            id = "dm:" + (ordered ? userA : userB) + ":" + (ordered ? userB : userA);
        } else {
            id = "dm-page:" + fanpageId + ":" + userA + ":" + userB;
        }
        Conversation conversation = Conversation.builder()
                .id(id)
                .type(ConversationType.PRIVATE)
                .participantIds(new ArrayList<>(List.of(userA, userB)))
                .fanpageId(fanpageId)
                .chatRequestId(chatRequestId)
                .createdAt(Instant.now())
                .build();
        try {
            return conversationRepository.insert(conversation);
        } catch (DuplicateKeyException alreadyCreated) {
            return conversationRepository.findById(id).orElseThrow(() -> alreadyCreated);
        }
    }

    public List<Conversation> getConversations(String userId) {
        List<Conversation> conversations = conversationRepository.findByParticipantIdsContaining(userId);
        conversations.sort(Comparator.comparing(
                (Conversation c) -> c.getLastMessageAt() != null ? c.getLastMessageAt() : c.getCreatedAt())
                .reversed());
        return conversations;
    }

    public Page<Message> getMessages(String conversationId, String userId, Pageable pageable) {
        Conversation conversation = getConversationOrThrow(conversationId);
        if (!conversation.getParticipantIds().contains(userId)) {
            throw new ForbiddenException("Not a participant of this conversation");
        }
        return messageRepository.findByConversationIdOrderBySentAtDesc(conversationId, pageable);
    }

    public void markRead(String conversationId, String userId) {
        Conversation conversation = getConversationOrThrow(conversationId);
        if (!conversation.getParticipantIds().contains(userId)) {
            throw new ForbiddenException("Not a participant of this conversation");
        }
        List<Message> messages = messageRepository.findByConversationId(conversationId);
        for (Message message : messages) {
            if (message.getReadBy().add(userId)) {
                messageRepository.save(message);
            }
        }
    }

    public boolean isOnline(String userId) {
        return Boolean.TRUE.equals(redisTemplate.hasKey("presence:" + userId));
    }

    public Map<String, Boolean> onlineStatuses(List<String> userIds) {
        Map<String, Boolean> result = new LinkedHashMap<>();
        for (String userId : userIds) {
            result.put(userId, isOnline(userId));
        }
        return result;
    }

    public Conversation getConversationOrThrow(String id) {
        return conversationRepository.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("Conversation not found: " + id));
    }

    /** Sender-only soft delete/recall — scrubs content so it can't be read back via the API. */
    public Message deleteMessage(String messageId, String userId) {
        Message message = messageRepository.findById(messageId)
                .orElseThrow(() -> new ResourceNotFoundException("Message not found: " + messageId));
        if (!message.getSenderId().equals(userId)) {
            throw new ForbiddenException("Only the sender may delete this message");
        }
        message.setDeleted(true);
        message.setContent(null);
        message.setMediaUrl(null);
        return messageRepository.save(message);
    }
}
