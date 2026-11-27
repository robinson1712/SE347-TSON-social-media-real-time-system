package com.socialapp.chat.security;

import com.socialapp.chat.client.ChatFanpageClient;
import com.socialapp.chat.client.ChatRelationshipClient;
import com.socialapp.chat.controller.ChatStompController;
import com.socialapp.chat.document.ChatRequest;
import com.socialapp.chat.document.ChatRequestStatus;
import com.socialapp.chat.document.Conversation;
import com.socialapp.chat.document.ConversationType;
import com.socialapp.chat.dto.ChatSendError;
import com.socialapp.chat.dto.ChatSendRequest;
import com.socialapp.chat.repository.ChatRequestRepository;
import com.socialapp.chat.repository.ConversationRepository;
import com.socialapp.chat.repository.MessageRepository;
import com.socialapp.chat.service.DirectChatAccess;
import com.socialapp.common.exception.ForbiddenException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.HttpHeaders;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.messaging.Message;
import org.springframework.messaging.MessageDeliveryException;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.messaging.simp.stomp.StompCommand;
import org.springframework.messaging.simp.stomp.StompHeaderAccessor;
import org.springframework.messaging.support.MessageBuilder;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.socket.WebSocketHandler;

import java.security.Principal;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * PB-37 (Issue #81) AC3 & AC4 CI-safe WebSocket/STOMP security guard suite (no MongoDB required):
 * verifies handshake rejection without gateway X-User-Id, STOMP inbound guard isolation
 * (cross-user queue subscription, duplicate subscribe, reconnect slot release), and server-side
 * Block / unaccepted-stranger / revoked-manager rejection before persistence or broadcast.
 */
class Pb37ChatWebSocketSecurityGuardTest {

    private UserHandshakeInterceptor handshakeInterceptor;
    private ChatStompInboundGuard inboundGuard;

    private ConversationRepository conversationRepository;
    private MessageRepository messageRepository;
    private ChatRequestRepository chatRequestRepository;
    private ChatRelationshipClient relationshipClient;
    private ChatFanpageClient fanpageClient;
    private SimpMessagingTemplate messagingTemplate;
    private KafkaTemplate<String, Object> kafkaTemplate;
    private ChatStompController stompController;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        handshakeInterceptor = new UserHandshakeInterceptor();
        inboundGuard = new ChatStompInboundGuard();

        conversationRepository = mock(ConversationRepository.class);
        messageRepository = mock(MessageRepository.class);
        chatRequestRepository = mock(ChatRequestRepository.class);
        relationshipClient = mock(ChatRelationshipClient.class);
        fanpageClient = mock(ChatFanpageClient.class);
        messagingTemplate = mock(SimpMessagingTemplate.class);
        kafkaTemplate = mock(KafkaTemplate.class);

        DirectChatAccess access = new DirectChatAccess(relationshipClient, fanpageClient, chatRequestRepository);
        stompController = new ChatStompController(conversationRepository, messageRepository,
                messagingTemplate, kafkaTemplate, access);
    }

    @Test
    void ac4_handshakeRejectsMissingOrBlankUserIdHeader() {
        ServerHttpRequest missingHeader = mock(ServerHttpRequest.class);
        when(missingHeader.getHeaders()).thenReturn(new HttpHeaders());
        Map<String, Object> attrs1 = new HashMap<>();
        assertThat(handshakeInterceptor.beforeHandshake(
                missingHeader, mock(ServerHttpResponse.class), mock(WebSocketHandler.class), attrs1)).isFalse();
        assertThat(attrs1).isEmpty();

        HttpHeaders blankHeaders = new HttpHeaders();
        blankHeaders.add("X-User-Id", "   ");
        ServerHttpRequest blankHeader = mock(ServerHttpRequest.class);
        when(blankHeader.getHeaders()).thenReturn(blankHeaders);
        Map<String, Object> attrs2 = new HashMap<>();
        assertThat(handshakeInterceptor.beforeHandshake(
                blankHeader, mock(ServerHttpResponse.class), mock(WebSocketHandler.class), attrs2)).isFalse();
        assertThat(attrs2).isEmpty();

        HttpHeaders validHeaders = new HttpHeaders();
        validHeaders.add("X-User-Id", "alice");
        ServerHttpRequest validRequest = mock(ServerHttpRequest.class);
        when(validRequest.getHeaders()).thenReturn(validHeaders);
        Map<String, Object> attrs3 = new HashMap<>();
        assertThat(handshakeInterceptor.beforeHandshake(
                validRequest, mock(ServerHttpResponse.class), mock(WebSocketHandler.class), attrs3)).isTrue();
        assertThat(attrs3).containsEntry("userId", "alice");
    }

    @Test
    void ac4_inboundGuardBlocksCrossUserQueuesUnauthenticatedFramesAndSpoofedSessionOwner() {
        // Unauthenticated CONNECT / SEND / SUBSCRIBE all rejected.
        assertThatThrownBy(() -> inboundGuard.preSend(frame(StompCommand.CONNECT, "s-anon", null, null, null), null))
                .isInstanceOf(MessageDeliveryException.class);
        assertThatThrownBy(() -> inboundGuard.preSend(frame(StompCommand.SEND, "s-anon", null, "/app/chat.send", null), null))
                .isInstanceOf(MessageDeliveryException.class);

        // Authenticated alice connects on s1.
        inboundGuard.preSend(frame(StompCommand.CONNECT, "s1", "alice", null, null), null);

        // Alice cannot subscribe to bob's queues or broadcast /topic/** destinations.
        for (String forbiddenDest : List.of(
                "/user/bob/queue/messages",
                "/user/bob/queue/errors",
                "/user/bob/queue/chat-requests",
                "/topic/chat",
                "/queue/messages")) {
            assertThatThrownBy(() -> inboundGuard.preSend(
                    frame(StompCommand.SUBSCRIBE, "s1", "alice", forbiddenDest, "sub-x"), null))
                    .isInstanceOf(MessageDeliveryException.class);
        }

        // Another principal trying to reuse alice's session id is rejected.
        assertThatThrownBy(() -> inboundGuard.preSend(
                frame(StompCommand.SEND, "s1", "bob", "/app/chat.send", null), null))
                .isInstanceOf(MessageDeliveryException.class);

        // Duplicate subscription to /user/queue/messages on same connection is rejected (prevents duplicate frame delivery).
        inboundGuard.preSend(frame(StompCommand.SUBSCRIBE, "s1", "alice", "/user/queue/messages", "sub-1"), null);
        assertThatThrownBy(() -> inboundGuard.preSend(
                frame(StompCommand.SUBSCRIBE, "s1", "alice", "/user/queue/messages", "sub-2"), null))
                .isInstanceOf(MessageDeliveryException.class);
    }

    @Test
    void ac3_disconnectCleanlyReleasesConnectionSlotForReconnect() {
        ReflectionTestUtils.setField(inboundGuard, "maxConnectionsPerUser", 1);
        inboundGuard.preSend(frame(StompCommand.CONNECT, "s-old", "alice", null, null), null);
        inboundGuard.preSend(frame(StompCommand.SUBSCRIBE, "s-old", "alice", "/user/queue/messages", "sub-1"), null);

        assertThatThrownBy(() -> inboundGuard.preSend(frame(StompCommand.CONNECT, "s-new", "alice", null, null), null))
                .isInstanceOf(MessageDeliveryException.class);

        // Disconnect releases session and subscription registry -> reconnect succeeds cleanly.
        inboundGuard.preSend(frame(StompCommand.DISCONNECT, "s-old", "alice", null, null), null);
        assertThat(inboundGuard.preSend(frame(StompCommand.CONNECT, "s-new", "alice", null, null), null)).isNotNull();
        assertThat(inboundGuard.preSend(frame(StompCommand.SUBSCRIBE, "s-new", "alice", "/user/queue/messages", "sub-1"), null))
                .isNotNull();
    }

    @Test
    void ac4_stompControllerEnforcesBlockAndRevokedFanpageBeforeSavingOrBroadcasting() {
        // 1. Blocked personal conversation -> BLOCKED on /user/queue/errors, 0 saved, 0 broadcast to recipient.
        Conversation personal = Conversation.builder()
                .id("dm:alice:bob")
                .type(ConversationType.PRIVATE)
                .participantIds(new ArrayList<>(List.of("alice", "bob")))
                .build();
        when(conversationRepository.findById("dm:alice:bob")).thenReturn(Optional.of(personal));
        when(relationshipClient.get("alice", "bob")).thenReturn(new ChatRelationshipClient.Relationship(true, false));

        assertThatThrownBy(() -> stompController.sendMessage(
                new ChatSendRequest("dm:alice:bob", "blocked msg", null, "cid-blocked"), new StompPrincipal("alice")))
                .isInstanceOf(ForbiddenException.class);

        ArgumentCaptor<Object> errorCaptor = ArgumentCaptor.forClass(Object.class);
        verify(messagingTemplate).convertAndSendToUser(eq("alice"), eq(ChatStompController.ERRORS_DESTINATION), errorCaptor.capture());
        assertThat(errorCaptor.getValue()).isInstanceOfSatisfying(ChatSendError.class, err -> {
            assertThat(err.code()).isEqualTo("BLOCKED");
            assertThat(err.status()).isEqualTo(403);
            assertThat(err.clientMessageId()).isEqualTo("cid-blocked");
        });
        verify(messageRepository, never()).save(any());
        verify(messagingTemplate, never()).convertAndSendToUser(eq("bob"), eq("/queue/messages"), any());

        // 2. Revoked Fanpage manager cannot send via STOMP even with accepted Fanpage conversation.
        Conversation pageConv = Conversation.builder()
                .id("dm-page:page-a:cust")
                .type(ConversationType.PRIVATE)
                .fanpageId("page-a")
                .chatRequestId("req-1")
                .participantIds(new ArrayList<>(List.of("page-a", "cust")))
                .build();
        when(conversationRepository.findById("dm-page:page-a:cust")).thenReturn(Optional.of(pageConv));
        when(chatRequestRepository.findById("req-1")).thenReturn(Optional.of(
                ChatRequest.builder().id("req-1").fanpageId("page-a").recipientId("cust")
                        .status(ChatRequestStatus.ACCEPTED).build()));
        when(fanpageClient.chatAccess("page-a", "ex-manager")).thenReturn(new ChatFanpageClient.ChatAccess(true, false));

        assertThatThrownBy(() -> stompController.sendMessage(
                new ChatSendRequest("dm-page:page-a:cust", "still here", null, "cid-revoked"),
                new StompPrincipal("ex-manager")))
                .isInstanceOf(ForbiddenException.class);
        verify(messageRepository, never()).save(any());
        verify(messagingTemplate, never()).convertAndSendToUser(eq("cust"), eq("/queue/messages"), any());
    }

    private static Message<byte[]> frame(StompCommand command, String sessionId, String userId,
                                         String destination, String subscriptionId) {
        StompHeaderAccessor accessor = StompHeaderAccessor.create(command);
        accessor.setSessionId(sessionId);
        if (userId != null) {
            accessor.setUser((Principal) () -> userId);
        }
        accessor.setDestination(destination);
        accessor.setSubscriptionId(subscriptionId);
        accessor.setLeaveMutable(true);
        return MessageBuilder.createMessage(new byte[0], accessor.getMessageHeaders());
    }
}
