package com.socialapp.chat.service;

import com.socialapp.chat.document.Conversation;
import com.socialapp.chat.document.ConversationType;
import com.socialapp.chat.document.Message;
import com.socialapp.chat.repository.ConversationRepository;
import com.socialapp.chat.repository.MessageRepository;
import com.socialapp.common.exception.ForbiddenException;
import com.socialapp.common.exception.ResourceNotFoundException;
import com.socialapp.common.security.CurrentUserContext;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.Pageable;
import org.springframework.data.redis.core.StringRedisTemplate;

import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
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
 * Unit tests for ChatService — conversation creation/dedup, membership-gated
 * message history and read receipts. Repositories and the Redis presence
 * template are mocked, so these exercise only ChatService's own decisions.
 */
@ExtendWith(MockitoExtension.class)
class ChatServiceTest {

    @Mock
    private ConversationRepository conversationRepository;
    @Mock
    private MessageRepository messageRepository;
    @Mock
    private DirectChatAccess access;

    @Test
    void pb54_createPrivateConversationAcrossBlock_isRejectedButHistoryStaysReadable() {
        CurrentUserContext.setForTests("bob", List.of("USER"));
        org.mockito.Mockito.doThrow(new ForbiddenException("blocked")).when(access).requireCanOpenPersonal(anyString(), anyString());

        assertThatThrownBy(() -> chatService.createConversation(List.of("alice")))
                .isInstanceOf(ForbiddenException.class);
        verify(conversationRepository, never()).save(any());
        verify(conversationRepository, never()).insert(any(Conversation.class));

        Conversation old = conversation("conv-1", ConversationType.PRIVATE, List.of("alice", "bob"));
        when(conversationRepository.findById("conv-1")).thenReturn(Optional.of(old));
        when(messageRepository.findByConversationIdOrderBySentAtDesc(eq("conv-1"), any()))
                .thenReturn(new org.springframework.data.domain.PageImpl<>(List.of()));
        assertThat(chatService.getMessages("conv-1", "bob", org.springframework.data.domain.PageRequest.of(0, 20))).isNotNull();
        verify(messageRepository, never()).delete(any());
    }

    private StringRedisTemplate redisTemplate;
    private ChatService chatService;

    @BeforeEach
    void setUp() {
        redisTemplate = mock(StringRedisTemplate.class);
        chatService = new ChatService(conversationRepository, messageRepository, redisTemplate, access);
        org.mockito.Mockito.lenient().when(access.requireMember(any(), anyString()))
                .thenAnswer(ChatServiceTest::participantOnly);
        org.mockito.Mockito.lenient().when(access.isReadReceiptsEnabled(anyString())).thenReturn(true);
    }

    /** Default membership rule of the mocked access check: participants act as themselves. */
    static Object participantOnly(org.mockito.invocation.InvocationOnMock call) {
        Conversation conversation = call.getArgument(0);
        String userId = call.getArgument(1);
        if (!conversation.getParticipantIds().contains(userId)) {
            throw new ForbiddenException("Not a participant of this conversation");
        }
        return userId;
    }

    @AfterEach
    void clearUser() {
        CurrentUserContext.clearForTests();
    }

    private Conversation conversation(String id, ConversationType type, List<String> participantIds) {
        return Conversation.builder()
                .id(id)
                .type(type)
                .participantIds(new ArrayList<>(participantIds))
                .createdAt(Instant.now())
                .build();
    }

    @Test
    void createConversation_existingPrivateConversation_returnsExistingWithoutSavingAgain() {
        CurrentUserContext.setForTests("alice", List.of("USER"));
        Conversation existing = conversation("conv-1", ConversationType.PRIVATE, List.of("alice", "bob"));
        when(conversationRepository.findPrivateConversation(anyString(), anyString())).thenReturn(Optional.of(existing));

        Conversation result = chatService.createConversation(List.of("bob"));

        assertThat(result).isSameAs(existing);
        verify(conversationRepository, never()).save(any());
    }

    @Test
    void createConversation_noExistingPrivateConversation_createsNewOne() {
        CurrentUserContext.setForTests("alice", List.of("USER"));
        when(conversationRepository.findPrivateConversation(anyString(), anyString())).thenReturn(Optional.empty());
        when(conversationRepository.insert(any(Conversation.class))).thenAnswer(inv -> inv.getArgument(0));

        Conversation result = chatService.createConversation(List.of("bob"));

        assertThat(result.getType()).isEqualTo(ConversationType.PRIVATE);
        assertThat(result.getParticipantIds()).containsExactlyInAnyOrder("alice", "bob");
        assertThat(result.getId()).isEqualTo("dm:alice:bob");
        verify(access).requireCanOpenPersonal("alice", "bob");
        verify(conversationRepository).insert(any(Conversation.class));
    }

    @Test
    void createConversation_threeOrMoreDistinctParticipants_createsGroupConversation() {
        CurrentUserContext.setForTests("alice", List.of("USER"));
        when(conversationRepository.save(any(Conversation.class))).thenAnswer(inv -> inv.getArgument(0));

        Conversation result = chatService.createConversation(List.of("bob", "carol"));

        assertThat(result.getType()).isEqualTo(ConversationType.GROUP);
        assertThat(result.getParticipantIds()).containsExactlyInAnyOrder("alice", "bob", "carol");
        verify(conversationRepository, never()).findPrivateConversation(anyString(), anyString());
        verify(access).requireFriends("alice", "bob");
        verify(access).requireFriends("alice", "carol");
        verify(conversationRepository).save(any(Conversation.class));
    }

    @Test
    void createConversation_callerOmittedFromRequest_isStillIncludedAsParticipant() {
        CurrentUserContext.setForTests("alice", List.of("USER"));
        when(conversationRepository.findPrivateConversation(anyString(), anyString())).thenReturn(Optional.empty());
        when(conversationRepository.insert(any(Conversation.class))).thenAnswer(inv -> inv.getArgument(0));

        // Request lists only "bob" — caller "alice" must still end up a participant.
        Conversation result = chatService.createConversation(List.of("bob"));

        assertThat(result.getParticipantIds()).contains("alice");
    }

    @Test
    void getConversations_sortsByLastMessageAtOrCreatedAtDescending() {
        Instant now = Instant.now();
        Conversation older = conversation("conv-old", ConversationType.PRIVATE, List.of("alice", "bob"));
        older.setCreatedAt(now.minusSeconds(100));
        older.setLastMessageAt(now.minusSeconds(50));

        Conversation newer = conversation("conv-new", ConversationType.PRIVATE, List.of("alice", "carol"));
        newer.setCreatedAt(now.minusSeconds(200));
        newer.setLastMessageAt(now.minusSeconds(10));

        Conversation noMessagesYet = conversation("conv-nomsg", ConversationType.PRIVATE, List.of("alice", "dave"));
        noMessagesYet.setCreatedAt(now);
        noMessagesYet.setLastMessageAt(null);

        when(conversationRepository.findByParticipantIdsContaining("alice"))
                .thenReturn(new ArrayList<>(List.of(older, newer, noMessagesYet)));

        List<com.socialapp.chat.dto.ConversationSummaryDto> result = chatService.getConversations("alice");

        assertThat(result).extracting(com.socialapp.chat.dto.ConversationSummaryDto::id)
                .containsExactly("conv-nomsg", "conv-new", "conv-old");
    }

    @Test
    void getMessages_participant_returnsPage() {
        Conversation conv = conversation("conv-1", ConversationType.PRIVATE, List.of("alice", "bob"));
        when(conversationRepository.findById("conv-1")).thenReturn(Optional.of(conv));
        Page<Message> page = new PageImpl<>(List.of(mock(Message.class)));
        Pageable pageable = org.springframework.data.domain.PageRequest.of(0, 20);
        when(messageRepository.findByConversationIdOrderBySentAtDesc("conv-1", pageable)).thenReturn(page);

        Page<Message> result = chatService.getMessages("conv-1", "alice", pageable);

        assertThat(result).isSameAs(page);
    }

    @Test
    void getMessages_notParticipant_throwsForbidden() {
        Conversation conv = conversation("conv-1", ConversationType.PRIVATE, List.of("alice", "bob"));
        when(conversationRepository.findById("conv-1")).thenReturn(Optional.of(conv));
        Pageable pageable = org.springframework.data.domain.PageRequest.of(0, 20);

        assertThatThrownBy(() -> chatService.getMessages("conv-1", "eve", pageable))
                .isInstanceOf(ForbiddenException.class);

        verify(messageRepository, never()).findByConversationIdOrderBySentAtDesc(anyString(), any());
    }

    @Test
    void getMessages_conversationNotFound_throwsResourceNotFound() {
        when(conversationRepository.findById("missing")).thenReturn(Optional.empty());
        Pageable pageable = org.springframework.data.domain.PageRequest.of(0, 20);

        assertThatThrownBy(() -> chatService.getMessages("missing", "alice", pageable))
                .isInstanceOf(ResourceNotFoundException.class);
    }

    @Test
    void markRead_participant_addsUserToReadByAndSavesOnlyChangedMessages() {
        Conversation conv = conversation("conv-1", ConversationType.PRIVATE, List.of("alice", "bob"));
        when(conversationRepository.findById("conv-1")).thenReturn(Optional.of(conv));

        Message unread = Message.builder().id("m1").conversationId("conv-1").readBy(new HashSet<>()).build();
        Message alreadyRead = Message.builder().id("m2").conversationId("conv-1").readBy(new HashSet<>(List.of("alice"))).build();
        when(messageRepository.findByConversationId("conv-1")).thenReturn(List.of(unread, alreadyRead));

        chatService.markRead("conv-1", "alice");

        ArgumentCaptor<Message> captor = ArgumentCaptor.forClass(Message.class);
        verify(messageRepository, org.mockito.Mockito.times(1)).save(captor.capture());
        assertThat(captor.getValue().getId()).isEqualTo("m1");
        assertThat(unread.getReadBy()).contains("alice");
    }

    @Test
    void markRead_notParticipant_throwsForbidden() {
        Conversation conv = conversation("conv-1", ConversationType.PRIVATE, List.of("alice", "bob"));
        when(conversationRepository.findById("conv-1")).thenReturn(Optional.of(conv));

        assertThatThrownBy(() -> chatService.markRead("conv-1", "eve"))
                .isInstanceOf(ForbiddenException.class);

        verify(messageRepository, never()).findByConversationId(anyString());
    }

    @Test
    void isOnline_presenceKeyExists_returnsTrue() {
        when(redisTemplate.hasKey("presence:alice")).thenReturn(true);

        assertThat(chatService.isOnline("alice")).isTrue();
    }

    @Test
    void isOnline_presenceKeyMissing_returnsFalse() {
        when(redisTemplate.hasKey("presence:alice")).thenReturn(false);

        assertThat(chatService.isOnline("alice")).isFalse();
    }

    @Test
    void onlineStatuses_mixedPresence_returnsPerUserMap() {
        when(redisTemplate.hasKey("presence:alice")).thenReturn(true);
        when(redisTemplate.hasKey("presence:bob")).thenReturn(false);

        var result = chatService.onlineStatuses(List.of("alice", "bob"));

        assertThat(result).containsEntry("alice", true).containsEntry("bob", false);
    }

    @Test
    void getConversationOrThrow_missing_throwsResourceNotFound() {
        when(conversationRepository.findById("missing")).thenReturn(Optional.empty());

        assertThatThrownBy(() -> chatService.getConversationOrThrow("missing"))
                .isInstanceOf(ResourceNotFoundException.class);
    }

    // ---------- deleteMessage ----------

    @Test
    void deleteMessage_bySender_scrubsContentAndMarksDeleted() {
        Message message = Message.builder().id("m1").conversationId("conv-1").senderId("alice")
                .content("secret").mediaUrl("http://media/1.png").sentAt(Instant.now()).build();
        when(messageRepository.findById("m1")).thenReturn(Optional.of(message));
        when(messageRepository.save(any(Message.class))).thenAnswer(inv -> inv.getArgument(0));

        Message result = chatService.deleteMessage("m1", "alice");

        assertThat(result.isDeleted()).isTrue();
        assertThat(result.getContent()).isNull();
        assertThat(result.getMediaUrl()).isNull();
    }

    @Test
    void deleteMessage_byNonSender_throwsForbiddenAndNeverSaves() {
        Message message = Message.builder().id("m1").conversationId("conv-1").senderId("alice")
                .content("secret").sentAt(Instant.now()).build();
        when(messageRepository.findById("m1")).thenReturn(Optional.of(message));

        assertThatThrownBy(() -> chatService.deleteMessage("m1", "bob"))
                .isInstanceOf(ForbiddenException.class);

        verify(messageRepository, never()).save(any());
    }

    @Test
    void deleteMessage_missing_throwsResourceNotFound() {
        when(messageRepository.findById("missing")).thenReturn(Optional.empty());

        assertThatThrownBy(() -> chatService.deleteMessage("missing", "alice"))
                .isInstanceOf(ResourceNotFoundException.class);
    }

    @Test
    void deleteMessage_recallingLatestMessage_scrubsConversationLastMessagePreview() {
        Instant sentAt = Instant.parse("2026-12-01T10:00:00Z");
        Conversation conv = conversation("dm:alice:bob", ConversationType.PRIVATE, List.of("alice", "bob"));
        conv.setLastMessagePreview("Top secret");
        conv.setLastMessageAt(sentAt);
        Message msg = Message.builder()
                .id("m-last").conversationId("dm:alice:bob").senderId("alice")
                .content("Top secret").sentAt(sentAt).build();
        when(messageRepository.findById("m-last")).thenReturn(Optional.of(msg));
        when(messageRepository.save(any(Message.class))).thenAnswer(inv -> inv.getArgument(0));
        when(conversationRepository.findById("dm:alice:bob")).thenReturn(Optional.of(conv));
        when(messageRepository.findTopByConversationIdOrderBySentAtDesc("dm:alice:bob")).thenReturn(Optional.of(msg));

        chatService.deleteMessage("m-last", "alice");

        assertThat(conv.getLastMessagePreview()).isEqualTo(ChatService.RECALLED_MESSAGE_PREVIEW);
        verify(conversationRepository).save(conv);
    }

    @Test
    void deleteMessage_recallingOlderMessage_preservesLatestPreview() {
        Conversation conv = conversation("dm:alice:bob", ConversationType.PRIVATE, List.of("alice", "bob"));
        conv.setLastMessagePreview("Latest visible");
        conv.setLastMessageAt(Instant.parse("2026-12-01T10:05:00Z"));
        Message older = Message.builder()
                .id("m-old").conversationId("dm:alice:bob").senderId("alice")
                .content("Old secret").sentAt(Instant.parse("2026-12-01T10:00:00Z")).build();
        Message newer = Message.builder()
                .id("m-new").conversationId("dm:alice:bob").senderId("bob")
                .content("Latest visible").sentAt(Instant.parse("2026-12-01T10:05:00Z")).build();
        when(messageRepository.findById("m-old")).thenReturn(Optional.of(older));
        when(messageRepository.save(any(Message.class))).thenAnswer(inv -> inv.getArgument(0));
        when(conversationRepository.findById("dm:alice:bob")).thenReturn(Optional.of(conv));
        when(messageRepository.findTopByConversationIdOrderBySentAtDesc("dm:alice:bob")).thenReturn(Optional.of(newer));

        chatService.deleteMessage("m-old", "alice");

        assertThat(conv.getLastMessagePreview()).isEqualTo("Latest visible");
        verify(conversationRepository, never()).save(conv);
    }

    @Test
    void markRead_skipsOwnAndDeletedMessages() {
        Conversation conv = conversation("dm:alice:bob", ConversationType.PRIVATE, List.of("alice", "bob"));
        Message ownMsg = Message.builder()
                .id("m-own").conversationId("dm:alice:bob").senderId("alice")
                .content("mine").sentAt(Instant.now()).readBy(new HashSet<>()).build();
        Message deletedMsg = Message.builder()
                .id("m-del").conversationId("dm:alice:bob").senderId("bob")
                .deleted(true).content(null).sentAt(Instant.now()).readBy(new HashSet<>()).build();
        when(conversationRepository.findById("dm:alice:bob")).thenReturn(Optional.of(conv));
        when(messageRepository.findByConversationId("dm:alice:bob")).thenReturn(List.of(ownMsg, deletedMsg));

        chatService.markRead("dm:alice:bob", "alice");

        verify(messageRepository, never()).save(any(Message.class));
        assertThat(ownMsg.getReadBy()).isEmpty();
        assertThat(deletedMsg.getReadBy()).isEmpty();
    }

    @Test
    void markRead_pushesStompReadReceiptToPeer() {
        org.springframework.messaging.simp.SimpMessagingTemplate stomp =
                org.mockito.Mockito.mock(org.springframework.messaging.simp.SimpMessagingTemplate.class);
        ChatService serviceWithStomp = new ChatService(conversationRepository, messageRepository, redisTemplate, access, stomp);
        Conversation conv = conversation("dm:alice:bob", ConversationType.PRIVATE, List.of("alice", "bob"));
        Message unread = Message.builder()
                .id("m-1").conversationId("dm:alice:bob").senderId("bob")
                .content("hello").sentAt(Instant.now()).readBy(new HashSet<>()).build();
        when(conversationRepository.findById("dm:alice:bob")).thenReturn(Optional.of(conv));
        when(access.deliveryTargets(conv)).thenReturn(List.of("alice", "bob"));
        when(messageRepository.findByConversationId("dm:alice:bob")).thenReturn(List.of(unread));
        when(messageRepository.save(any(Message.class))).thenAnswer(inv -> inv.getArgument(0));

        serviceWithStomp.markRead("dm:alice:bob", "alice");

        verify(stomp).convertAndSendToUser(
                eq("bob"),
                eq(ChatService.READ_RECEIPTS_DESTINATION),
                any(com.socialapp.chat.dto.ChatReadReceiptEvent.class));
        verify(stomp, never()).convertAndSendToUser(eq("alice"), anyString(), any());
    }

    @Test
    void markRead_whenStompBroadcastThrows_stillSucceedsWithout500() {
        org.springframework.messaging.simp.SimpMessagingTemplate stomp =
                org.mockito.Mockito.mock(org.springframework.messaging.simp.SimpMessagingTemplate.class);
        org.mockito.Mockito.doThrow(new RuntimeException("broker down"))
                .when(stomp).convertAndSendToUser(anyString(), anyString(), any());
        ChatService serviceWithStomp = new ChatService(conversationRepository, messageRepository, redisTemplate, access, stomp);
        Conversation conv = conversation("dm:alice:bob", ConversationType.PRIVATE, List.of("alice", "bob"));
        Message unread = Message.builder()
                .id("m-2").conversationId("dm:alice:bob").senderId("bob")
                .content("hello").sentAt(Instant.now()).readBy(new HashSet<>()).build();
        when(conversationRepository.findById("dm:alice:bob")).thenReturn(Optional.of(conv));
        when(access.deliveryTargets(conv)).thenReturn(List.of("alice", "bob"));
        when(messageRepository.findByConversationId("dm:alice:bob")).thenReturn(List.of(unread));
        when(messageRepository.save(any(Message.class))).thenAnswer(inv -> inv.getArgument(0));

        serviceWithStomp.markRead("dm:alice:bob", "alice");

        verify(messageRepository).save(unread);
        assertThat(unread.getReadBy()).contains("alice");
    }

    @Test
    void markRead_whenReadReceiptsDisabled_updatesLocalWatermarkOnlyAndSkipsStomp() {
        org.springframework.messaging.simp.SimpMessagingTemplate stomp =
                org.mockito.Mockito.mock(org.springframework.messaging.simp.SimpMessagingTemplate.class);
        ChatService serviceWithStomp = new ChatService(conversationRepository, messageRepository, redisTemplate, access, stomp);
        Conversation conv = conversation("dm:alice:bob", ConversationType.PRIVATE, List.of("alice", "bob"));
        when(conversationRepository.findById("dm:alice:bob")).thenReturn(Optional.of(conv));
        when(access.isReadReceiptsEnabled("alice")).thenReturn(false);

        serviceWithStomp.markRead("dm:alice:bob", "alice");

        verify(messageRepository, never()).findByConversationId(anyString());
        verify(conversationRepository).save(conv);
        assertThat(conv.lastReadAtFor("alice")).isNotNull();
        verify(stomp, never()).convertAndSendToUser(anyString(), anyString(), any());
    }

    @Test
    void canViewMedia_grantsOnlyConversationParticipantsAndBlocksNonMembers() {
        Conversation conv = conversation("dm:alice:bob", ConversationType.PRIVATE, List.of("alice", "bob"));
        Message msg = Message.builder()
                .id("m-img").conversationId("dm:alice:bob").senderId("alice")
                .mediaUrl("/api/media/media-123/content/media.jpg").deleted(false).build();
        when(messageRepository.findActiveByMediaUrlRegex("media-123")).thenReturn(List.of(msg));
        when(conversationRepository.findById("dm:alice:bob")).thenReturn(Optional.of(conv));

        assertThat(chatService.canViewMedia("media-123", "bob")).isTrue();
        assertThat(chatService.canViewMedia("media-123", "eve")).isFalse();
        assertThat(chatService.canViewMedia("", "bob")).isFalse();
    }
}
