package com.socialapp.chat.service;

import com.socialapp.chat.document.ChatRequest;
import com.socialapp.chat.document.ChatRequestStatus;
import com.socialapp.chat.document.Conversation;
import com.socialapp.chat.repository.ChatRequestRepository;
import com.socialapp.chat.repository.ChatRequestStore;
import com.socialapp.common.event.ChatRequestEvent;
import com.socialapp.common.event.KafkaTopics;
import com.socialapp.common.exception.BadRequestException;
import com.socialapp.common.exception.ConflictException;
import com.socialapp.common.exception.ResourceNotFoundException;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

/**
 * PB-34: chat requests from strangers and Official Fanpages. A request must be ACCEPTED by its
 * recipient before a direct conversation exists or any message can be sent. Accept and reject are
 * single atomic PENDING → decided writes, so concurrent or repeated calls produce one outcome and
 * at most one conversation.
 */
@Slf4j
@Service
public class ChatRequestService {

    public static final String UPDATES_DESTINATION = "/queue/chat-requests";

    private final ChatRequestRepository requests;
    private final ChatRequestStore store;
    private final DirectChatAccess access;
    private final ChatService chatService;
    private final KafkaTemplate<String, Object> kafkaTemplate;
    private final SimpMessagingTemplate messagingTemplate;
    private final Clock clock;

    @Autowired
    public ChatRequestService(ChatRequestRepository requests, ChatRequestStore store, DirectChatAccess access,
                              ChatService chatService, KafkaTemplate<String, Object> kafkaTemplate,
                              SimpMessagingTemplate messagingTemplate) {
        this(requests, store, access, chatService, kafkaTemplate, messagingTemplate, Clock.systemUTC());
    }

    ChatRequestService(ChatRequestRepository requests, ChatRequestStore store, DirectChatAccess access,
                       ChatService chatService, KafkaTemplate<String, Object> kafkaTemplate,
                       SimpMessagingTemplate messagingTemplate, Clock clock) {
        this.requests = requests;
        this.store = store;
        this.access = access;
        this.chatService = chatService;
        this.kafkaTemplate = kafkaTemplate;
        this.messagingTemplate = messagingTemplate;
        this.clock = clock;
    }

    /**
     * What a participant sees. The recipient of a Fanpage request sees the Fanpage, not the
     * personal account of the manager who sent it.
     */
    public record View(String id, String senderId, String fanpageId, String recipientId, ChatRequestStatus status,
                       String conversationId, Instant createdAt, Instant respondedAt) {
        static View of(ChatRequest request, String viewerId) {
            boolean hideManager = request.getFanpageId() != null && !viewerId.equals(request.getSenderId());
            return new View(request.getId(), hideManager ? null : request.getSenderId(), request.getFanpageId(),
                    request.getRecipientId(), request.getStatus(), request.getConversationId(),
                    request.getCreatedAt(), request.getRespondedAt());
        }
    }

    public record SendResult(View request, boolean created) {}

    public SendResult send(String senderId, String recipientId, String fanpageId) {
        if (recipientId == null || recipientId.isBlank() || recipientId.length() > 128) {
            throw new BadRequestException("recipientId is required and must be at most 128 characters");
        }
        String page = fanpageId == null || fanpageId.isBlank() ? null : fanpageId;
        if (page != null && page.length() > 128) {
            throw new BadRequestException("fanpageId must be at most 128 characters");
        }
        if (senderId.equals(recipientId)) {
            throw new BadRequestException("You cannot send a chat request to yourself");
        }
        if (page != null) {
            access.requireFanpageSender(page, senderId);
        }
        boolean friends = access.requireNotBlocked(senderId, recipientId).friends();
        if (page == null && friends) {
            throw new ConflictException("You are friends already; open the conversation directly", "ALREADY_FRIENDS");
        }
        String senderKey = ChatRequest.senderKey(senderId, page);
        boolean alreadyOpen = page == null
                ? requests.existsPersonalBetween(senderId, recipientId, ChatRequestStatus.ACCEPTED)
                : requests.findFirstBySenderKeyAndRecipientIdAndStatus(senderKey, recipientId, ChatRequestStatus.ACCEPTED).isPresent();
        if (alreadyOpen) {
            throw new ConflictException("A chat request between you was already accepted", "CHAT_ALREADY_OPEN");
        }
        Optional<ChatRequest> pending = requests.findFirstBySenderKeyAndRecipientIdAndStatus(
                senderKey, recipientId, ChatRequestStatus.PENDING);
        if (pending.isPresent()) {
            return new SendResult(View.of(pending.get(), senderId), false);
        }
        ChatRequest request = ChatRequest.builder()
                .senderId(senderId)
                .fanpageId(page)
                .senderKey(senderKey)
                .recipientId(recipientId)
                .status(ChatRequestStatus.PENDING)
                .createdAt(clock.instant())
                .build();
        ChatRequest saved;
        try {
            saved = requests.insert(request);
        } catch (DuplicateKeyException concurrentDuplicate) {
            // The partial unique index allows one PENDING request per sender and recipient.
            ChatRequest existing = requests.findFirstBySenderKeyAndRecipientIdAndStatus(
                    senderKey, recipientId, ChatRequestStatus.PENDING).orElseThrow(() -> concurrentDuplicate);
            return new SendResult(View.of(existing, senderId), false);
        }
        publish(saved);
        push(saved.getRecipientId(), saved);
        return new SendResult(View.of(saved, senderId), true);
    }

    public List<View> incoming(String userId) {
        return requests.findByRecipientIdAndStatusOrderByCreatedAtDesc(userId, ChatRequestStatus.PENDING)
                .stream().map(request -> View.of(request, userId)).toList();
    }

    public List<View> outgoing(String userId) {
        return requests.findBySenderIdAndStatusOrderByCreatedAtDesc(userId, ChatRequestStatus.PENDING)
                .stream().map(request -> View.of(request, userId)).toList();
    }

    public View get(String requestId, String userId) {
        ChatRequest request = requests.findById(requestId)
                .filter(found -> userId.equals(found.getRecipientId()) || userId.equals(found.getSenderId()))
                .orElseThrow(() -> new ResourceNotFoundException("Chat request not found: " + requestId));
        return View.of(request, userId);
    }

    /**
     * Opens the conversation. Repeating an accept returns the same conversation; accepting a
     * rejected request is refused. Block and the Fanpage's Official status are checked again at this
     * point, so an old request cannot open a channel that is no longer allowed. A Fanpage request
     * opens the Fanpage's conversation, which its current managers take over.
     */
    public View accept(String requestId, String recipientId) {
        ChatRequest request = forRecipient(requestId, recipientId);
        if (request.getStatus() == ChatRequestStatus.REJECTED) {
            throw new ConflictException("This chat request was rejected", "CHAT_REQUEST_REJECTED");
        }
        access.requireNotBlocked(request.getSenderId(), recipientId);
        if (request.getFanpageId() != null) {
            access.requireOfficialFanpage(request.getFanpageId(), request.getSenderId());
        }
        boolean decidedNow = false;
        if (request.getStatus() == ChatRequestStatus.PENDING) {
            Optional<ChatRequest> decided = store.decide(requestId, recipientId, ChatRequestStatus.ACCEPTED, clock.instant());
            if (decided.isPresent()) {
                request = decided.get();
                decidedNow = true;
            } else {
                request = forRecipient(requestId, recipientId);
                if (request.getStatus() == ChatRequestStatus.REJECTED) {
                    throw new ConflictException("This chat request was rejected", "CHAT_REQUEST_REJECTED");
                }
            }
        }
        Conversation conversation = request.getFanpageId() == null
                ? chatService.openPrivate(request.getSenderId(), recipientId)
                : chatService.openFanpage(request.getFanpageId(), recipientId, request.getId());
        store.attachConversation(request.getId(), conversation.getId());
        request.setConversationId(conversation.getId());
        if (decidedNow) {
            publish(request);
            push(request.getSenderId(), request);
        }
        return View.of(request, recipientId);
    }

    /** Rejecting twice is harmless; rejecting an accepted request is refused. No conversation is created. */
    public View reject(String requestId, String recipientId) {
        ChatRequest request = forRecipient(requestId, recipientId);
        if (request.getStatus() == ChatRequestStatus.PENDING) {
            request = store.decide(requestId, recipientId, ChatRequestStatus.REJECTED, clock.instant())
                    .orElseGet(() -> forRecipient(requestId, recipientId));
        }
        if (request.getStatus() == ChatRequestStatus.ACCEPTED) {
            throw new ConflictException("This chat request was already accepted", "CHAT_REQUEST_ACCEPTED");
        }
        return View.of(request, recipientId);
    }

    /** Requests addressed to someone else look like missing ones, so ids cannot be probed. */
    private ChatRequest forRecipient(String requestId, String recipientId) {
        return requests.findById(requestId)
                .filter(found -> recipientId.equals(found.getRecipientId()))
                .orElseThrow(() -> new ResourceNotFoundException("Chat request not found: " + requestId));
    }

    /** Only new and accepted requests are announced; a rejection is not reported to the sender. */
    private void publish(ChatRequest request) {
        ChatRequestEvent event = new ChatRequestEvent(request.getId() + ":" + request.getStatus(), request.getId(),
                request.getSenderId(), request.getFanpageId(), request.getRecipientId(), request.getStatus().name(),
                request.getConversationId(), clock.instant());
        try {
            kafkaTemplate.send(KafkaTopics.CHAT_REQUEST, request.getRecipientId(), event);
        } catch (RuntimeException failure) {
            log.warn("Could not publish chat request event {}", event.eventId(), failure);
        }
    }

    private void push(String userId, ChatRequest request) {
        try {
            messagingTemplate.convertAndSendToUser(userId, UPDATES_DESTINATION, View.of(request, userId));
        } catch (RuntimeException failure) {
            log.warn("Could not push chat request {} to {}", request.getId(), userId, failure);
        }
    }
}
