package com.socialapp.chat.service;

import com.socialapp.chat.document.Conversation;
import com.socialapp.chat.document.ConversationType;
import com.socialapp.chat.document.Message;
import com.socialapp.chat.dto.ChatReadReceiptEvent;
import com.socialapp.chat.dto.ConversationSummaryDto;
import com.socialapp.chat.repository.ConversationRepository;
import com.socialapp.chat.repository.MessageRepository;
import com.socialapp.common.exception.BadRequestException;
import com.socialapp.common.exception.ForbiddenException;
import com.socialapp.common.exception.ResourceNotFoundException;
import com.socialapp.common.exception.ServiceUnavailableException;
import com.socialapp.common.exception.UnauthorizedException;
import com.socialapp.common.security.CurrentUserContext;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.messaging.simp.SimpMessagingTemplate;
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

@Slf4j
@Service
public class ChatService {

    public static final int MAX_PRESENCE_BATCH_SIZE = 100;
    public static final String RECALLED_MESSAGE_PREVIEW = "Tin nhắn đã được thu hồi";
    public static final String READ_RECEIPTS_DESTINATION = "/queue/read-receipts";

    private final ConversationRepository conversationRepository;
    private final MessageRepository messageRepository;
    private final StringRedisTemplate redisTemplate;
    private final DirectChatAccess access;
    private final SimpMessagingTemplate messagingTemplate;

    public ChatService(
            ConversationRepository conversationRepository,
            MessageRepository messageRepository,
            StringRedisTemplate redisTemplate,
            DirectChatAccess access) {
        this(conversationRepository, messageRepository, redisTemplate, access, null);
    }

    @Autowired
    public ChatService(
            ConversationRepository conversationRepository,
            MessageRepository messageRepository,
            StringRedisTemplate redisTemplate,
            DirectChatAccess access,
            SimpMessagingTemplate messagingTemplate) {
        this.conversationRepository = conversationRepository;
        this.messageRepository = messageRepository;
        this.redisTemplate = redisTemplate;
        this.access = access;
        this.messagingTemplate = messagingTemplate;
    }

    /**
     * Opens (or reuses) a conversation for the caller. A 1–1 conversation needs friendship or an
     * accepted chat request (PB-34); a Block in either direction refuses it (PB-54), while an old
     * conversation stays readable through getConversations/getMessages.
     */
    public Conversation createConversation(List<String> participantIds) {
        String currentUserId = CurrentUserContext.getUserId();
        if (currentUserId == null || currentUserId.isBlank()) {
            throw new UnauthorizedException("Authentication required");
        }
        Set<String> distinct = new LinkedHashSet<>();
        if (participantIds != null) {
            participantIds.stream()
                    .filter(id -> id != null && !id.isBlank())
                    .map(String::trim)
                    .forEach(distinct::add);
        }
        String trimmedCurrent = currentUserId.trim();
        distinct.add(trimmedCurrent);

        if (distinct.size() < 2) {
            throw new BadRequestException("A conversation requires at least one other participant");
        }

        if (distinct.size() == 2) {
            String otherId = distinct.stream().filter(id -> !id.equals(trimmedCurrent)).findFirst().orElseThrow();
            access.requireCanOpenPersonal(trimmedCurrent, otherId);
            return openPrivate(trimmedCurrent, otherId);
        }

        for (String participantId : distinct) {
            if (!participantId.equals(trimmedCurrent)) {
                access.requireFriends(trimmedCurrent, participantId);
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

    public List<ConversationSummaryDto> getConversations(String userId) {
        return toSummaries(newestFirst(conversationRepository.findByParticipantIdsContaining(userId)), userId);
    }

    /** PB-34: a Fanpage's inbox, for its current managers only. */
    public List<ConversationSummaryDto> getFanpageConversations(String fanpageId, String userId) {
        access.requireFanpageSender(fanpageId, userId);
        return toSummaries(
                newestFirst(conversationRepository.findByFanpageIdAndParticipantIdsContaining(fanpageId, fanpageId)),
                fanpageId);
    }

    private List<ConversationSummaryDto> toSummaries(List<Conversation> conversations, String viewerIdentity) {
        List<ConversationSummaryDto> summaries = new ArrayList<>(conversations.size());
        for (Conversation conversation : conversations) {
            long unread = countUnreadForViewer(conversation, viewerIdentity);
            summaries.add(ConversationSummaryDto.from(conversation, unread));
        }
        return summaries;
    }

    private long countUnreadForViewer(Conversation conversation, String viewerIdentity) {
        if (conversation == null || conversation.getId() == null || viewerIdentity == null || viewerIdentity.isBlank()) {
            return 0L;
        }
        Instant localReadAt = conversation.lastReadAtFor(viewerIdentity);
        if (localReadAt != null) {
            return messageRepository.countUnreadAfter(conversation.getId(), viewerIdentity, localReadAt);
        }
        return messageRepository.countUnread(conversation.getId(), viewerIdentity);
    }

    private static List<Conversation> newestFirst(List<Conversation> found) {
        List<Conversation> conversations = new ArrayList<>(found);
        conversations.sort(Comparator.comparing(
                (Conversation c) -> c.getLastMessageAt() != null ? c.getLastMessageAt() : c.getCreatedAt(),
                Comparator.nullsLast(Comparator.naturalOrder()))
                .reversed());
        return conversations;
    }

    public Page<Message> getMessages(String conversationId, String userId, Pageable pageable) {
        access.requireMember(getConversationOrThrow(conversationId), userId);
        return messageRepository.findByConversationIdOrderBySentAtDesc(conversationId, pageable);
    }

    /**
     * A manager marks a Fanpage conversation read as the Fanpage, so readBy never names them.
     * Personal users with {@code readReceiptsEnabled == false} keep their local unread watermark
     * updated without writing themselves into public {@code Message.readBy} or pushing STOMP receipts.
     */
    public void markRead(String conversationId, String userId) {
        Conversation conversation = getConversationOrThrow(conversationId);
        String reader = access.requireMember(conversation, userId);
        boolean publishReceipt = !reader.equals(userId) || access.isReadReceiptsEnabled(userId);
        List<String> newlyReadIds = new ArrayList<>();
        if (publishReceipt) {
            List<Message> messages = messageRepository.findByConversationId(conversationId);
            for (Message message : messages) {
                if (!reader.equals(message.getSenderId())
                        && !message.isDeleted()
                        && message.getReadBy().add(reader)) {
                    messageRepository.save(message);
                    if (message.getId() != null) {
                        newlyReadIds.add(message.getId());
                    }
                }
            }
        }
        Instant now = Instant.now();
        Instant readAt = conversation.getLastMessageAt() != null && conversation.getLastMessageAt().isAfter(now)
                ? conversation.getLastMessageAt()
                : now;
        if (conversation.recordLocalRead(reader, readAt)) {
            conversationRepository.save(conversation);
        }
        if (publishReceipt && !newlyReadIds.isEmpty() && messagingTemplate != null) {
            ChatReadReceiptEvent receipt = new ChatReadReceiptEvent(conversationId, reader, readAt, newlyReadIds);
            for (String targetId : access.deliveryTargets(conversation)) {
                if (!targetId.equals(userId)) {
                    try {
                        messagingTemplate.convertAndSendToUser(targetId, READ_RECEIPTS_DESTINATION, receipt);
                    } catch (RuntimeException ex) {
                        log.warn("Failed to push STOMP read receipt for conversation {} to {}: {}",
                                conversationId, targetId, ex.getMessage());
                    }
                }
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

    /**
     * Internal media-access check for private CHAT attachments.
     * Returns {@code true} iff {@code viewerId} is a member (or active Official Fanpage manager)
     * of a conversation containing a non-deleted message referencing {@code mediaId}.
     */
    public boolean canViewMedia(String mediaId, String viewerId) {
        if (mediaId == null || mediaId.isBlank() || viewerId == null || viewerId.isBlank()) {
            return false;
        }
        String trimmedMediaId = mediaId.trim();
        String trimmedViewerId = viewerId.trim();
        List<Message> candidates = messageRepository.findActiveByMediaUrlRegex(escapeRegex(trimmedMediaId));
        if (candidates == null || candidates.isEmpty()) {
            return false;
        }
        Set<String> conversationIds = new LinkedHashSet<>();
        for (Message candidate : candidates) {
            if (candidate != null
                    && !candidate.isDeleted()
                    && candidate.getConversationId() != null
                    && referencesMediaId(candidate.getMediaUrl(), trimmedMediaId)) {
                conversationIds.add(candidate.getConversationId());
            }
        }
        for (String conversationId : conversationIds) {
            Conversation conversation = conversationRepository.findById(conversationId).orElse(null);
            if (conversation == null) {
                continue;
            }
            try {
                access.requireMember(conversation, trimmedViewerId);
                return true;
            } catch (ForbiddenException | ServiceUnavailableException denied) {
                // Fail closed on this conversation and check any other conversation sharing the media.
            }
        }
        return false;
    }

    static boolean referencesMediaId(String mediaUrl, String mediaId) {
        if (mediaUrl == null || mediaUrl.isBlank() || mediaId == null || mediaId.isBlank()) {
            return false;
        }
        String url = mediaUrl.trim();
        if (url.equals(mediaId)) {
            return true;
        }
        int idx = url.indexOf(mediaId);
        while (idx >= 0) {
            boolean startBoundary = idx == 0 || url.charAt(idx - 1) == '/';
            int end = idx + mediaId.length();
            boolean endBoundary = end == url.length()
                    || url.charAt(end) == '/'
                    || url.charAt(end) == '?'
                    || url.charAt(end) == '#'
                    || url.charAt(end) == '.';
            if (startBoundary && endBoundary) {
                return true;
            }
            idx = url.indexOf(mediaId, idx + 1);
        }
        return false;
    }

    private static String escapeRegex(String literal) {
        StringBuilder sb = new StringBuilder(literal.length() + 8);
        for (int i = 0; i < literal.length(); i++) {
            char c = literal.charAt(i);
            if ("\\^$.|?*+()[]{}".indexOf(c) >= 0) {
                sb.append('\\');
            }
            sb.append(c);
        }
        return sb.toString();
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
