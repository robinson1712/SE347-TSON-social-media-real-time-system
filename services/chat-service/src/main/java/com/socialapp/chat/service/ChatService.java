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

    public static final String RECALLED_MESSAGE_PREVIEW = "Tin nhắn đã được thu hồi";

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
            return openPrivate(currentUserId, otherId);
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
     * Returns the single personal PRIVATE conversation for this pair, creating it if needed. New
     * conversations get an id derived from the pair, so two concurrent calls cannot create two
     * conversations: the loser of the insert race reads the winner's document. Callers must check access first.
     */
    public Conversation openPrivate(String userA, String userB) {
        Optional<Conversation> existing = conversationRepository.findPrivateConversation(userA, userB);
        if (existing.isPresent()) {
            return existing.get();
        }
        boolean ordered = userA.compareTo(userB) < 0;
        String id = "dm:" + (ordered ? userA : userB) + ":" + (ordered ? userB : userA);
        return insertOnce(Conversation.builder()
                .id(id)
                .type(ConversationType.PRIVATE)
                .participantIds(new ArrayList<>(List.of(userA, userB)))
                .createdAt(Instant.now())
                .build());
    }

    /**
     * PB-34: the single conversation between a Fanpage and one person, whichever manager sent the
     * request. Its id and participants hold the Fanpage, never a manager's personal id.
     */
    public Conversation openFanpage(String fanpageId, String recipientId, String chatRequestId) {
        String id = "dm-page:" + fanpageId + ":" + recipientId;
        Optional<Conversation> existing = conversationRepository.findById(id);
        if (existing.isPresent()) {
            return existing.get();
        }
        return insertOnce(Conversation.builder()
                .id(id)
                .type(ConversationType.PRIVATE)
                .participantIds(new ArrayList<>(List.of(fanpageId, recipientId)))
                .fanpageId(fanpageId)
                .chatRequestId(chatRequestId)
                .createdAt(Instant.now())
                .build());
    }

    private Conversation insertOnce(Conversation conversation) {
        String id = conversation.getId();
        try {
            return conversationRepository.insert(conversation);
        } catch (DuplicateKeyException alreadyCreated) {
            return conversationRepository.findById(id).orElseThrow(() -> alreadyCreated);
        }
    }

    public List<Conversation> getConversations(String userId) {
        return newestFirst(conversationRepository.findByParticipantIdsContaining(userId));
    }

    /** PB-34: a Fanpage's inbox, for its current managers only. */
    public List<Conversation> getFanpageConversations(String fanpageId, String userId) {
        access.requireFanpageSender(fanpageId, userId);
        return newestFirst(conversationRepository.findByFanpageIdAndParticipantIdsContaining(fanpageId, fanpageId));
    }

    private static List<Conversation> newestFirst(List<Conversation> found) {
        List<Conversation> conversations = new ArrayList<>(found);
        conversations.sort(Comparator.comparing(
                (Conversation c) -> c.getLastMessageAt() != null ? c.getLastMessageAt() : c.getCreatedAt())
                .reversed());
        return conversations;
    }

    public Page<Message> getMessages(String conversationId, String userId, Pageable pageable) {
        access.requireMember(getConversationOrThrow(conversationId), userId);
        return messageRepository.findByConversationIdOrderBySentAtDesc(conversationId, pageable);
    }

    /** A manager marks a Fanpage conversation read as the Fanpage, so readBy never names them. */
    public void markRead(String conversationId, String userId) {
        String reader = access.requireMember(getConversationOrThrow(conversationId), userId);
        List<Message> messages = messageRepository.findByConversationId(conversationId);
        for (Message message : messages) {
            if (!reader.equals(message.getSenderId())
                    && !message.isDeleted()
                    && message.getReadBy().add(reader)) {
                messageRepository.save(message);
            }
        }
    }

    public boolean isOnline(String userId) {
        return Boolean.TRUE.equals(redisTemplate.hasKey("presence:" + userId));
    }

    /**
     * Presence as {@code viewer} may see it: someone who blocked the viewer, or whom the viewer
     * blocked, always looks offline. When the relationship cannot be checked, offline as well.
     */
    public boolean isOnlineFor(String viewer, String target) {
        if (target == null || target.isBlank()) {
            return false;
        }
        if (!target.equals(viewer)) {
            try {
                access.requireNotBlocked(viewer, target);
            } catch (RuntimeException blockedOrUnknown) {
                return false;
            }
        }
        return isOnline(target);
    }

    public Map<String, Boolean> onlineStatusesFor(String viewer, List<String> userIds) {
        Map<String, Boolean> result = new LinkedHashMap<>();
        for (String userId : userIds.stream().distinct().limit(100).toList()) {
            result.put(userId, isOnlineFor(viewer, userId));
        }
        return result;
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

    /**
     * Sender-only soft delete/recall — scrubs content so it can't be read back via the API. A message
     * sent as a Fanpage may be recalled by whoever manages the Fanpage now (PB-34).
     */
    public Message deleteMessage(String messageId, String userId) {
        Message message = messageRepository.findById(messageId)
                .orElseThrow(() -> new ResourceNotFoundException("Message not found: " + messageId));
        if (!message.getSenderId().equals(userId) && !sentAsManagedFanpage(message, userId)) {
            throw new ForbiddenException("Only the sender may delete this message");
        }
        message.setDeleted(true);
        message.setContent(null);
        message.setMediaUrl(null);
        Message saved = messageRepository.save(message);
        scrubConversationPreviewIfLatest(saved);
        return saved;
    }

    private void scrubConversationPreviewIfLatest(Message deleted) {
        if (deleted.getConversationId() == null) {
            return;
        }
        Conversation conversation = conversationRepository.findById(deleted.getConversationId()).orElse(null);
        if (conversation == null) {
            return;
        }
        Message latest = messageRepository.findTopByConversationIdOrderBySentAtDesc(deleted.getConversationId()).orElse(null);
        if (latest != null && deleted.getId() != null && deleted.getId().equals(latest.getId())) {
            conversation.setLastMessagePreview(RECALLED_MESSAGE_PREVIEW);
            conversationRepository.save(conversation);
        }
    }

    private boolean sentAsManagedFanpage(Message message, String userId) {
        Conversation conversation = conversationRepository.findById(message.getConversationId()).orElse(null);
        if (conversation == null || conversation.getFanpageId() == null
                || !conversation.getFanpageId().equals(message.getSenderId())) {
            return false;
        }
        try {
            return message.getSenderId().equals(access.requireMember(conversation, userId));
        } catch (ForbiddenException notManager) {
            return false;
        }
    }
}
