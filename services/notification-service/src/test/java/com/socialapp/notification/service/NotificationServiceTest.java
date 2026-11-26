package com.socialapp.notification.service;

import com.socialapp.common.exception.ResourceNotFoundException;
import com.socialapp.notification.document.Notification;
import com.socialapp.notification.document.NotificationType;
import com.socialapp.notification.repository.NotificationRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.Pageable;
import org.springframework.messaging.simp.SimpMessagingTemplate;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Unit tests for NotificationService — persistence + WebSocket push on
 * creation, and the REST-facing read/mark-read/unread-count operations,
 * including the ownership check on markRead. The repository and
 * SimpMessagingTemplate are mocked.
 */
@ExtendWith(MockitoExtension.class)
class NotificationServiceTest {

    @Mock
    private NotificationRepository notificationRepository;

    private SimpMessagingTemplate messagingTemplate;
    private NotificationService notificationService;

    @BeforeEach
    void setUp() {
        messagingTemplate = mock(SimpMessagingTemplate.class);
        notificationService = new NotificationService(notificationRepository, messagingTemplate);
    }

    @Test
    void createAndPushOnce_savesNotificationAndPushesToRecipientQueue() {
        when(notificationRepository.save(any(Notification.class))).thenAnswer(inv -> inv.getArgument(0));

        Notification result = notificationService.createAndPushOnce("evt-new",
                "bob", "alice", NotificationType.FRIEND_REQUEST, null, null, "Someone sent you a friend request", null, null);

        assertThat(result.getRecipientId()).isEqualTo("bob");
        assertThat(result.getActorId()).isEqualTo("alice");
        assertThat(result.getType()).isEqualTo(NotificationType.FRIEND_REQUEST);
        assertThat(result.isRead()).isFalse();

        ArgumentCaptor<Notification> captor = ArgumentCaptor.forClass(Notification.class);
        verify(messagingTemplate).convertAndSendToUser(eq("bob"), eq("/queue/notifications"), captor.capture());
        assertThat(captor.getValue()).isSameAs(result);
    }

    @Test
    void getMyNotifications_delegatesToRepositoryForCurrentUser() {
        Pageable pageable = org.springframework.data.domain.PageRequest.of(0, 20);
        Page<Notification> expected = new PageImpl<>(List.of(mock(Notification.class)));
        when(notificationRepository.findByRecipientIdOrderByCreatedAtDesc("alice", pageable)).thenReturn(expected);

        Page<Notification> result = notificationService.getMyNotifications("alice", pageable);

        assertThat(result).isSameAs(expected);
    }

    @Test
    void markRead_owner_marksReadAndSaves() {
        Notification notification = Notification.builder()
                .id("notif-1").recipientId("alice").actorId("bob")
                .type(NotificationType.MESSAGE).read(false).createdAt(Instant.now()).build();
        when(notificationRepository.findByIdAndRecipientId("notif-1", "alice")).thenReturn(Optional.of(notification));
        when(notificationRepository.save(any(Notification.class))).thenAnswer(inv -> inv.getArgument(0));

        Notification result = notificationService.markRead("notif-1", "alice");

        assertThat(result.isRead()).isTrue();
        verify(notificationRepository).save(notification);
        // AC4: the other tabs of this account are told to reload.
        verify(messagingTemplate).convertAndSendToUser(eq("alice"), eq("/queue/notifications"),
                eq(new NotificationService.ReadSync("READ_SYNC", List.of("notif-1"))));
    }

    @Test
    void pb65_markReadTwiceChangesNothingTheSecondTime() {
        Notification notification = Notification.builder()
                .id("notif-1").recipientId("alice").read(true).createdAt(Instant.now()).build();
        when(notificationRepository.findByIdAndRecipientId("notif-1", "alice")).thenReturn(Optional.of(notification));

        assertThat(notificationService.markRead("notif-1", "alice").isRead()).isTrue();

        verify(notificationRepository, never()).save(any());
        verify(messagingTemplate, never()).convertAndSendToUser(any(), any(), any());
    }

    @Test
    void pb65_missingUserIsRejectedBeforeAnyLookup() {
        assertThatThrownBy(() -> notificationService.getMyNotifications(null, org.springframework.data.domain.PageRequest.of(0, 20)))
                .isInstanceOf(com.socialapp.common.exception.UnauthorizedException.class);
        assertThatThrownBy(() -> notificationService.unreadCount(" "))
                .isInstanceOf(com.socialapp.common.exception.UnauthorizedException.class);
        verify(notificationRepository, never()).findByRecipientIdOrderByCreatedAtDesc(any(), any());
    }

    @Test
    void markRead_notOwner_looksLikeNotFoundAndNeverSaves() {
        Notification notification = Notification.builder()
                .id("notif-1").recipientId("alice").actorId("bob")
                .type(NotificationType.MESSAGE).read(false).createdAt(Instant.now()).build();
        when(notificationRepository.findByIdAndRecipientId("notif-1", "eve")).thenReturn(Optional.empty());

        // AC1: a notification of another account looks exactly like a missing one.
        assertThatThrownBy(() -> notificationService.markRead("notif-1", "eve"))
                .isInstanceOf(ResourceNotFoundException.class);

        verify(notificationRepository, never()).save(any());
    }

    @Test
    void markRead_notFound_throwsResourceNotFound() {
        when(notificationRepository.findByIdAndRecipientId("missing", "alice")).thenReturn(Optional.empty());

        assertThatThrownBy(() -> notificationService.markRead("missing", "alice"))
                .isInstanceOf(ResourceNotFoundException.class);
    }

    @Test
    void markAllRead_marksEveryUnreadNotificationForUserAndSavesAll() {
        Notification n1 = Notification.builder().id("n1").recipientId("alice").read(false).createdAt(Instant.now()).build();
        Notification n2 = Notification.builder().id("n2").recipientId("alice").read(false).createdAt(Instant.now()).build();
        when(notificationRepository.findByRecipientIdAndReadFalse("alice")).thenReturn(List.of(n1, n2));

        notificationService.markAllRead("alice");

        assertThat(n1.isRead()).isTrue();
        assertThat(n2.isRead()).isTrue();
        verify(notificationRepository).saveAll(List.of(n1, n2));
        verify(messagingTemplate).convertAndSendToUser(eq("alice"), eq("/queue/notifications"),
                eq(new NotificationService.ReadSync("READ_SYNC", List.of("n1", "n2"))));
    }

    @Test
    void unreadCount_delegatesToRepositoryForCurrentUser() {
        when(notificationRepository.countByRecipientIdAndReadFalse("alice")).thenReturn(5L);

        long count = notificationService.unreadCount("alice");

        assertThat(count).isEqualTo(5L);
    }

    @Test
    void delete_owner_deletes() {
        Notification notification = Notification.builder()
                .id("notif-1").recipientId("alice").actorId("bob")
                .type(NotificationType.MESSAGE).read(false).createdAt(Instant.now()).build();
        when(notificationRepository.findByIdAndRecipientId("notif-1", "alice")).thenReturn(Optional.of(notification));

        notificationService.delete("notif-1", "alice");

        verify(notificationRepository).delete(notification);
    }

    @Test
    void delete_notOwner_looksLikeNotFoundAndNeverDeletes() {
        Notification notification = Notification.builder()
                .id("notif-1").recipientId("alice").actorId("bob")
                .type(NotificationType.MESSAGE).read(false).createdAt(Instant.now()).build();
        when(notificationRepository.findByIdAndRecipientId("notif-1", "eve")).thenReturn(Optional.empty());

        assertThatThrownBy(() -> notificationService.delete("notif-1", "eve"))
                .isInstanceOf(ResourceNotFoundException.class);

        verify(notificationRepository, never()).delete(any(Notification.class));
    }

    @Test
    void delete_notFound_throwsResourceNotFound() {
        when(notificationRepository.findByIdAndRecipientId("missing", "alice")).thenReturn(Optional.empty());

        assertThatThrownBy(() -> notificationService.delete("missing", "alice"))
                .isInstanceOf(ResourceNotFoundException.class);
    }

    @Test
    void createAndPushOnce_skipsDuplicateSourceEventId() {
        Notification existing = Notification.builder()
                .id("n-existing").sourceEventId("evt-1").recipientId("alice")
                .type(NotificationType.PLACE_PROPOSAL_APPROVED).read(false).createdAt(Instant.now()).build();
        when(notificationRepository.findBySourceEventId("evt-1")).thenReturn(Optional.of(existing));

        Notification result = notificationService.createAndPushOnce(
                "evt-1", "alice", "admin", NotificationType.PLACE_PROPOSAL_APPROVED,
                "PLACE", "place-1", "Approved", null, null);

        assertThat(result).isSameAs(existing);
        verify(notificationRepository, never()).save(any());
        verify(messagingTemplate, never()).convertAndSendToUser(any(), any(), any());
    }

    @Test
    void pb65_aFailedPushDoesNotFailTheStoredNotification() {
        when(notificationRepository.save(any(Notification.class))).thenAnswer(inv -> inv.getArgument(0));
        org.mockito.Mockito.doThrow(new RuntimeException("broker down"))
                .when(messagingTemplate).convertAndSendToUser(any(), any(), any());

        Notification stored = notificationService.createAndPushOnce("evt-2", "alice", "bob", NotificationType.COMMENT,
                "POST", "post-1", "Someone commented on your post", null, null);

        assertThat(stored.getSourceEventId()).isEqualTo("evt-2");
    }

    @Test
    void pb65_concurrentRedeliveryLosingTheUniqueIndexReturnsTheStoredOne() {
        Notification winner = Notification.builder().id("n-win").sourceEventId("evt-3").recipientId("alice").build();
        when(notificationRepository.findBySourceEventId("evt-3")).thenReturn(Optional.empty(), Optional.of(winner));
        when(notificationRepository.save(any(Notification.class)))
                .thenThrow(new org.springframework.dao.DuplicateKeyException("sourceEventId"));

        Notification result = notificationService.createAndPushOnce("evt-3", "alice", "bob", NotificationType.COMMENT,
                "POST", "post-1", "Someone commented on your post", null, null);

        assertThat(result).isSameAs(winner);
        verify(messagingTemplate, never()).convertAndSendToUser(any(), any(), any());
    }
}
