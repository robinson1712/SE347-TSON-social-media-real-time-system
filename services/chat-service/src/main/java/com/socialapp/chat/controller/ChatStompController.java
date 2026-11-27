package com.socialapp.chat.controller;

import com.socialapp.chat.document.Conversation;
import com.socialapp.chat.document.ConversationType;
import com.socialapp.chat.document.Message;
import com.socialapp.chat.dto.ChatSendError;
import com.socialapp.chat.dto.ChatSendRequest;
import com.socialapp.chat.service.DirectChatAccess;
import com.socialapp.chat.repository.ConversationRepository;
import com.socialapp.chat.repository.MessageRepository;
import com.socialapp.common.event.KafkaTopics;
import com.socialapp.common.event.MessageEvent;
import com.socialapp.common.exception.ApiException;
import com.socialapp.common.exception.ForbiddenException;
import com.socialapp.common.exception.BadRequestException;
import com.socialapp.common.exception.ResourceNotFoundException;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.messaging.handler.annotation.MessageMapping;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.stereotype.Controller;

import java.security.Principal;
import java.time.Instant;

@Slf4j
@Controller
@RequiredArgsConstructor
public class ChatStompController {

    private static final int PREVIEW_MAX_LENGTH = 100;
    public static final String ERRORS_DESTINATION = "/queue/errors";

    private final ConversationRepository conversationRepository;
    private final MessageRepository messageRepository;
    private final SimpMessagingTemplate messagingTemplate;
    private final KafkaTemplate<String, Object> kafkaTemplate;
    private final DirectChatAccess access;

    /**
     * A refused message is never stored or broadcast. The sender gets the reason on
     * /user/queue/errors so the UI can keep the draft instead of showing it as sent (PB-34/PB-35).
     */
    @MessageMapping("/chat.send")
    public void sendMessage(ChatSendRequest request, Principal principal) {
        String senderId = principal.getName();
        try {
            send(request, senderId);
        } catch (ApiException refused) {
            messagingTemplate.convertAndSendToUser(senderId, ERRORS_DESTINATION, new ChatSendError(
                    request == null ? null : request.conversationId(),
                    request == null ? null : request.clientMessageId(),
                    refused.getStatus().value(), refused.getCode(), refused.getMessage()));
            throw refused;
        }
    }

    private void send(ChatSendRequest request, String senderId) {

        if (request == null || request.conversationId() == null || request.conversationId().isBlank()
                || request.conversationId().length() > 128) {
            throw new BadRequestException("conversationId is required and must be at most 128 characters");
        }
        boolean hasContent = request.content() != null && !request.content().isBlank();
        boolean hasMedia = request.mediaUrl() != null && !request.mediaUrl().isBlank();
        if (!hasContent && !hasMedia) {
            throw new BadRequestException("A message requires text or an attachment");
        }
        if (request.content() != null && request.content().length() > 20_000) {
            throw new BadRequestException("Message text exceeds the 20000 character limit");
        }
        if (lengthExceeds(request.mediaUrl(), 2048)) {
            throw new BadRequestException("Message attachment metadata exceeds the configured limit");
        }

        Conversation conversation = conversationRepository.findById(request.conversationId())
                .orElseThrow(() -> new ResourceNotFoundException("Conversation not found: " + request.conversationId()));

        // Membership, PB-54 Block and PB-34 chat-request rules, checked before anything is stored or
        // broadcast. A Fanpage manager writes as the Fanpage, so the other side never sees their own id.
        String identity = access.requireCanSend(conversation, senderId);

        Message message = Message.builder()
                .conversationId(conversation.getId())
                .senderId(identity)
                .actingUserId(identity.equals(senderId) ? null : senderId)
                .content(request.content())
                .mediaUrl(request.mediaUrl())
                .sentAt(Instant.now())
                .build();
        Message saved = messageRepository.save(message);

        String preview = request.content() == null || request.content().isBlank()
                ? (request.mediaUrl() != null ? "Đã gửi tệp đính kèm" : null)
                : truncate(request.content());
        conversation.setLastMessagePreview(preview);
        conversation.setLastMessageAt(saved.getSentAt());
        conversationRepository.save(conversation);

        String recipientId = null;
        if (conversation.getType() == ConversationType.PRIVATE) {
            recipientId = conversation.getParticipantIds().stream()
                    .filter(id -> !id.equals(identity))
                    .findFirst()
                    .orElse(null);
            if (recipientId != null && recipientId.equals(conversation.getFanpageId())) {
                // Written to a Fanpage: there is no personal recipient to notify.
                recipientId = null;
            }
        }

        MessageEvent event = new MessageEvent(saved.getId(), conversation.getId(), identity, recipientId, preview, Instant.now());
        kafkaTemplate.send(KafkaTopics.MESSAGE, conversation.getId(), event);

        // Fanpage conversations go to the current managers only; a removed manager gets nothing new.
        for (String targetId : access.deliveryTargets(conversation)) {
            messagingTemplate.convertAndSendToUser(targetId, "/queue/messages", saved);
        }
    }

    private boolean lengthExceeds(String value, int limit) {
        return value != null && value.length() > limit;
    }

    private String truncate(String content) {
        if (content == null) {
            return null;
        }
        return content.length() > PREVIEW_MAX_LENGTH ? content.substring(0, PREVIEW_MAX_LENGTH) : content;
    }
}
