package com.socialapp.notification.event;

import com.socialapp.common.event.CommentCreatedEvent;
import com.socialapp.common.event.FollowEvent;
import com.socialapp.common.event.FriendRequestEvent;
import com.socialapp.common.event.MessageEvent;
import com.socialapp.common.event.PlaceProposalNotificationEvent;
import com.socialapp.common.event.PostTaggedEvent;
import com.socialapp.common.event.ReactionEvent;
import com.socialapp.notification.document.Notification;
import com.socialapp.notification.document.NotificationType;
import com.socialapp.notification.repository.NotificationRepository;
import com.socialapp.notification.service.NotificationAudience;
import com.socialapp.notification.service.NotificationService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.messaging.simp.SimpMessagingTemplate;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Unit tests for NotificationEventListener's six @KafkaListener methods,
 * invoked directly (no real Kafka broker). Wraps a real NotificationService
 * around a mocked repository + SimpMessagingTemplate so both the "was a
 * notification created" outcome and its exact recipient/actor/type/message
 * are verified, alongside every documented skip condition.
 */
@ExtendWith(MockitoExtension.class)
class NotificationEventListenerTest {

    @Mock
    private NotificationRepository notificationRepository;

    private SimpMessagingTemplate messagingTemplate;
    private NotificationEventListener listener;
    private NotificationAudience audience;

    @BeforeEach
    void setUp() {
        messagingTemplate = mock(SimpMessagingTemplate.class);
        audience = mock(NotificationAudience.class);
        org.mockito.Mockito.lenient().when(audience.decide(any(), any(), any()))
                .thenReturn(NotificationAudience.Decision.VISIBLE);
        NotificationService notificationService = new NotificationService(notificationRepository, messagingTemplate);
        listener = new NotificationEventListener(notificationService, audience);
    }

    private Notification savedNotification() {
        ArgumentCaptor<Notification> captor = ArgumentCaptor.forClass(Notification.class);
        verify(notificationRepository).save(captor.capture());
        return captor.getValue();
    }

    // ---- PB-65 ----

    @Test
    void pb65_ac2_redeliveredCommentEventCreatesOneNotification() {
        stubSaveEcho();
        CommentCreatedEvent event = new CommentCreatedEvent("c1", "POST", "post-1", "alice", "bob", null, Instant.now());

        listener.onCommentCreated(event);
        Notification first = savedNotification();
        assertThat(first.getSourceEventId()).isEqualTo("comment:c1:owner");
        when(notificationRepository.findBySourceEventId("comment:c1:owner")).thenReturn(java.util.Optional.of(first));
        listener.onCommentCreated(event);

        verify(notificationRepository, times(1)).save(any(Notification.class));
        verify(messagingTemplate, times(1)).convertAndSendToUser(eq("bob"), eq("/queue/notifications"), any());
    }

    @Test
    void pb65_ac2_everyListenerUsesAStableEventId() {
        stubSaveEcho();
        Instant at = Instant.ofEpochMilli(1_700_000_000_000L);
        listener.onReaction(new ReactionEvent("r1", "POST", "post-1", "bob", "alice", "LIKE", false, at));
        listener.onMessage(new MessageEvent("m1", "conv-1", "alice", "bob", "hi", at));
        listener.onPostTagged(new PostTaggedEvent("post-1", "alice", "bob", at));
        listener.onFollow(new FollowEvent("alice", "bob", at));
        listener.onFriendRequest(new FriendRequestEvent("alice", "bob", "PENDING", at));

        ArgumentCaptor<Notification> captor = ArgumentCaptor.forClass(Notification.class);
        verify(notificationRepository, times(5)).save(captor.capture());
        assertThat(captor.getAllValues()).extracting(Notification::getSourceEventId).containsExactly(
                "reaction:r1", "message:m1", "tag:post-1:bob", "follow:alice:bob:1700000000000",
                "friend-request:alice:bob:PENDING:1700000000000");
    }

    @Test
    void pb65_ac6_tagOnAPostTheRecipientCannotReadCreatesNothing() {
        when(audience.decide("bob", "POST", "pending-post")).thenReturn(NotificationAudience.Decision.HIDDEN);

        listener.onPostTagged(new PostTaggedEvent("pending-post", "alice", "bob", Instant.now()));

        verify(notificationRepository, never()).save(any());
        verify(messagingTemplate, never()).convertAndSendToUser(any(), any(), any());
    }

    @Test
    void pb65_ac7_anonymousReaderNeverLearnsTheActor() {
        stubSaveEcho();
        when(audience.decide("outsider", "POST", "friends-review")).thenReturn(NotificationAudience.Decision.ANONYMOUS);

        listener.onPostTagged(new PostTaggedEvent("friends-review", "author", "outsider", Instant.now()));

        Notification saved = savedNotification();
        assertThat(saved.getRecipientId()).isEqualTo("outsider");
        assertThat(saved.getActorId()).isNull();
    }

    @Test
    void pb65_ac5_failedAccessLookupIsRetriedWithoutStoringAnything() {
        when(audience.decide("bob", "POST", "post-1")).thenThrow(new IllegalStateException("post-service down"));

        org.assertj.core.api.Assertions.assertThatThrownBy(() -> listener.onCommentCreated(
                        new CommentCreatedEvent("c1", "POST", "post-1", "alice", "bob", null, Instant.now())))
                .isInstanceOf(IllegalStateException.class);
        verify(notificationRepository, never()).save(any());
    }

    @Test
    void pb65_ac2_replyNotifiesTheParentAuthorOnce() {
        stubSaveEcho();
        listener.onCommentCreated(new CommentCreatedEvent("c2", "POST", "post-1", "carol", "bob", "c1", Instant.now(), "alice"));

        ArgumentCaptor<Notification> captor = ArgumentCaptor.forClass(Notification.class);
        verify(notificationRepository, times(2)).save(captor.capture());
        assertThat(captor.getAllValues()).extracting(Notification::getRecipientId).containsExactly("bob", "alice");
        assertThat(captor.getAllValues().get(1).getSourceEventId()).isEqualTo("comment:c2:reply");
    }

    @Test
    void pb65_replyToTheOwnerOrBySelfIsNotDoubled() {
        stubSaveEcho();
        // Parent written by the Post owner: the owner already gets the comment notification.
        listener.onCommentCreated(new CommentCreatedEvent("c3", "POST", "post-1", "carol", "bob", "c1", Instant.now(), "bob"));
        // Replying to your own comment notifies nobody but the owner.
        listener.onCommentCreated(new CommentCreatedEvent("c4", "POST", "post-1", "carol", "bob", "c1", Instant.now(), "carol"));

        ArgumentCaptor<Notification> captor = ArgumentCaptor.forClass(Notification.class);
        verify(notificationRepository, times(2)).save(captor.capture());
        assertThat(captor.getAllValues()).extracting(Notification::getRecipientId).containsExactly("bob", "bob");
    }

    @Test
    void pb65_ac2_chatRequestsNotifyRecipientThenSenderAndHideTheFanpageManager() {
        stubSaveEcho();
        listener.onChatRequest(new com.socialapp.common.event.ChatRequestEvent(
                "req-1:PENDING", "req-1", "stranger", null, "bob", "PENDING", null, Instant.now()));
        listener.onChatRequest(new com.socialapp.common.event.ChatRequestEvent(
                "req-2:PENDING", "req-2", "manager", "page-1", "bob", "PENDING", null, Instant.now()));
        listener.onChatRequest(new com.socialapp.common.event.ChatRequestEvent(
                "req-1:ACCEPTED", "req-1", "stranger", null, "bob", "ACCEPTED", "dm:bob:stranger", Instant.now()));
        listener.onChatRequest(new com.socialapp.common.event.ChatRequestEvent(
                "req-3:REJECTED", "req-3", "stranger", null, "bob", "REJECTED", null, Instant.now()));

        ArgumentCaptor<Notification> captor = ArgumentCaptor.forClass(Notification.class);
        verify(notificationRepository, times(3)).save(captor.capture());
        List<Notification> saved = captor.getAllValues();
        assertThat(saved.get(0)).extracting(Notification::getRecipientId, Notification::getActorId, Notification::getType)
                .containsExactly("bob", "stranger", NotificationType.CHAT_REQUEST);
        assertThat(saved.get(1)).extracting(Notification::getRecipientId, Notification::getActorId)
                .containsExactly("bob", null);
        assertThat(saved.get(2)).extracting(Notification::getRecipientId, Notification::getActorId, Notification::getType,
                        Notification::getTargetId)
                .containsExactly("stranger", "bob", NotificationType.CHAT_REQUEST_ACCEPTED, "dm:bob:stranger");
    }

    private void stubSaveEcho() {
        when(notificationRepository.save(any(Notification.class))).thenAnswer(inv -> inv.getArgument(0));
    }

    // ---- FriendRequestEvent ----

    @Test
    void onFriendRequest_pending_notifiesTargetUserFromRequester() {
        stubSaveEcho();
        FriendRequestEvent event = new FriendRequestEvent("alice", "bob", "PENDING", Instant.now());

        listener.onFriendRequest(event);

        ArgumentCaptor<Notification> captor = ArgumentCaptor.forClass(Notification.class);
        verify(notificationRepository).save(captor.capture());
        assertThat(captor.getValue().getRecipientId()).isEqualTo("bob");
        assertThat(captor.getValue().getActorId()).isEqualTo("alice");
        assertThat(captor.getValue().getType()).isEqualTo(NotificationType.FRIEND_REQUEST);
        assertThat(captor.getValue().getMessage()).isEqualTo("Someone sent you a friend request");
    }

    @Test
    void onFriendRequest_accepted_notifiesOriginalRequesterFromTarget() {
        stubSaveEcho();
        FriendRequestEvent event = new FriendRequestEvent("alice", "bob", "ACCEPTED", Instant.now());

        listener.onFriendRequest(event);

        ArgumentCaptor<Notification> captor = ArgumentCaptor.forClass(Notification.class);
        verify(notificationRepository).save(captor.capture());
        assertThat(captor.getValue().getRecipientId()).isEqualTo("alice");
        assertThat(captor.getValue().getActorId()).isEqualTo("bob");
        assertThat(captor.getValue().getMessage()).isEqualTo("Your friend request was accepted");
    }

    @Test
    void onFriendRequest_declined_noNotificationCreated() {
        FriendRequestEvent event = new FriendRequestEvent("alice", "bob", "DECLINED", Instant.now());

        listener.onFriendRequest(event);

        verify(notificationRepository, never()).save(any());
    }

    // ---- CommentCreatedEvent ----

    @Test
    void onCommentCreated_authorNotOwner_notifiesPostOwner() {
        stubSaveEcho();
        CommentCreatedEvent event = new CommentCreatedEvent("c1", "POST", "post-1", "alice", "bob", null, Instant.now());

        listener.onCommentCreated(event);

        ArgumentCaptor<Notification> captor = ArgumentCaptor.forClass(Notification.class);
        verify(notificationRepository).save(captor.capture());
        assertThat(captor.getValue().getRecipientId()).isEqualTo("bob");
        assertThat(captor.getValue().getActorId()).isEqualTo("alice");
        assertThat(captor.getValue().getType()).isEqualTo(NotificationType.COMMENT);
        assertThat(captor.getValue().getTargetType()).isEqualTo("POST");
        assertThat(captor.getValue().getTargetId()).isEqualTo("post-1");
    }

    @Test
    void onCommentCreated_authorIsOwner_selfCommentSkipped() {
        CommentCreatedEvent event = new CommentCreatedEvent("c1", "POST", "post-1", "alice", "alice", null, Instant.now());

        listener.onCommentCreated(event);

        verify(notificationRepository, never()).save(any());
    }

    // ---- ReactionEvent ----

    @Test
    void onReaction_notRemovedAndNotSelf_notifiesTargetOwner() {
        stubSaveEcho();
        ReactionEvent event = new ReactionEvent("r1", "POST", "post-1", "bob", "alice", "LIKE", false, Instant.now());

        listener.onReaction(event);

        ArgumentCaptor<Notification> captor = ArgumentCaptor.forClass(Notification.class);
        verify(notificationRepository).save(captor.capture());
        assertThat(captor.getValue().getRecipientId()).isEqualTo("bob");
        assertThat(captor.getValue().getActorId()).isEqualTo("alice");
        assertThat(captor.getValue().getType()).isEqualTo(NotificationType.REACTION);
        assertThat(captor.getValue().getMessage()).isEqualTo("Someone reacted to your post");
    }

    @Test
    void onReaction_removed_skipped() {
        ReactionEvent event = new ReactionEvent("r1", "POST", "post-1", "bob", "alice", "LIKE", true, Instant.now());

        listener.onReaction(event);

        verify(notificationRepository, never()).save(any());
    }

    @Test
    void onReaction_typeChangedLikeToLove_doesNotNotifyAgain() {
        ReactionEvent event = new ReactionEvent("r1", "POST", "post-1", "bob", "alice", "LOVE", false, Instant.now(),
                ReactionEvent.TYPE_CHANGED, 1L);

        listener.onReaction(event);

        verify(notificationRepository, never()).save(any());
    }

    @Test
    void onReaction_selfReaction_skipped() {
        ReactionEvent event = new ReactionEvent("r1", "POST", "post-1", "alice", "alice", "LIKE", false, Instant.now());

        listener.onReaction(event);

        verify(notificationRepository, never()).save(any());
    }

    // ---- MessageEvent ----

    @Test
    void onMessage_hasRecipient_notifiesRecipientWithPreview() {
        stubSaveEcho();
        MessageEvent event = new MessageEvent("m1", "conv-1", "alice", "bob", "hey there!", Instant.now());

        listener.onMessage(event);

        ArgumentCaptor<Notification> captor = ArgumentCaptor.forClass(Notification.class);
        verify(notificationRepository).save(captor.capture());
        assertThat(captor.getValue().getRecipientId()).isEqualTo("bob");
        assertThat(captor.getValue().getActorId()).isEqualTo("alice");
        assertThat(captor.getValue().getType()).isEqualTo(NotificationType.MESSAGE);
        assertThat(captor.getValue().getTargetType()).isEqualTo("CONVERSATION");
        assertThat(captor.getValue().getTargetId()).isEqualTo("conv-1");
        assertThat(captor.getValue().getMessage()).isEqualTo("New message: hey there!");
    }

    @Test
    void onMessage_previewLongerThan60Chars_isTruncatedWithEllipsis() {
        stubSaveEcho();
        String longPreview = "x".repeat(80);
        MessageEvent event = new MessageEvent("m1", "conv-1", "alice", "bob", longPreview, Instant.now());

        listener.onMessage(event);

        ArgumentCaptor<Notification> captor = ArgumentCaptor.forClass(Notification.class);
        verify(notificationRepository).save(captor.capture());
        String expectedTruncated = "x".repeat(60) + "...";
        assertThat(captor.getValue().getMessage()).isEqualTo("New message: " + expectedTruncated);
    }

    @Test
    void onMessage_nullRecipient_skipped() {
        MessageEvent event = new MessageEvent("m1", "conv-1", "alice", null, "hey", Instant.now());

        listener.onMessage(event);

        verify(notificationRepository, never()).save(any());
    }

    // ---- PostTaggedEvent ----

    @Test
    void onPostTagged_authorNotTaggedUser_notifiesTaggedUser() {
        stubSaveEcho();
        PostTaggedEvent event = new PostTaggedEvent("post-1", "alice", "bob", Instant.now());

        listener.onPostTagged(event);

        ArgumentCaptor<Notification> captor = ArgumentCaptor.forClass(Notification.class);
        verify(notificationRepository).save(captor.capture());
        assertThat(captor.getValue().getRecipientId()).isEqualTo("bob");
        assertThat(captor.getValue().getActorId()).isEqualTo("alice");
        assertThat(captor.getValue().getType()).isEqualTo(NotificationType.TAG);
        assertThat(captor.getValue().getTargetType()).isEqualTo("POST");
        assertThat(captor.getValue().getTargetId()).isEqualTo("post-1");
    }

    @Test
    void onPostTagged_authorTaggedSelf_skipped() {
        PostTaggedEvent event = new PostTaggedEvent("post-1", "alice", "alice", Instant.now());

        listener.onPostTagged(event);

        verify(notificationRepository, never()).save(any());
    }

    // ---- FollowEvent ----

    @Test
    void onFollow_notifiesFollowee() {
        stubSaveEcho();
        FollowEvent event = new FollowEvent("alice", "bob", Instant.now());

        listener.onFollow(event);

        ArgumentCaptor<Notification> captor = ArgumentCaptor.forClass(Notification.class);
        verify(notificationRepository).save(captor.capture());
        assertThat(captor.getValue().getRecipientId()).isEqualTo("bob");
        assertThat(captor.getValue().getActorId()).isEqualTo("alice");
        assertThat(captor.getValue().getType()).isEqualTo(NotificationType.FOLLOW);
        assertThat(captor.getValue().getTargetType()).isEqualTo("USER");
        assertThat(captor.getValue().getTargetId()).isEqualTo("alice");
    }

    // ---- PlaceProposalNotificationEvent (PB-15) ----

    @Test
    void onPlaceProposalNotification_approved_notifiesProposerOnceAndDeduplicatesReplay() {
        stubSaveEcho();
        PlaceProposalNotificationEvent event = new PlaceProposalNotificationEvent(
                "evt-approve-1", "alice", "admin", "PLACE_PROPOSAL_APPROVED",
                "PLACE", "place-1", "prop-1", "place-1", null, null, null, null, Instant.now());

        when(notificationRepository.findBySourceEventId("evt-approve-1")).thenReturn(Optional.empty());
        listener.onPlaceProposalNotification(event);

        ArgumentCaptor<Notification> captor = ArgumentCaptor.forClass(Notification.class);
        verify(notificationRepository, times(1)).save(captor.capture());
        Notification saved = captor.getValue();
        assertThat(saved.getSourceEventId()).isEqualTo("evt-approve-1");
        assertThat(saved.getRecipientId()).isEqualTo("alice");
        assertThat(saved.getActorId()).isEqualTo("admin");
        assertThat(saved.getType()).isEqualTo(NotificationType.PLACE_PROPOSAL_APPROVED);
        assertThat(saved.getTargetType()).isEqualTo("PLACE");
        assertThat(saved.getTargetId()).isEqualTo("place-1");
        verify(messagingTemplate, times(1)).convertAndSendToUser("alice", "/queue/notifications", saved);

        // Replayed event with the same eventId must not save or push a second time.
        when(notificationRepository.findBySourceEventId("evt-approve-1")).thenReturn(Optional.of(saved));
        listener.onPlaceProposalNotification(event);
        verify(notificationRepository, times(1)).save(any());
        verify(messagingTemplate, times(1)).convertAndSendToUser("alice", "/queue/notifications", saved);
    }

    @Test
    void onPlaceProposalNotification_fanpageTakeover_namesFanpageAndPlaceOnly() {
        stubSaveEcho();
        PlaceProposalNotificationEvent event = new PlaceProposalNotificationEvent(
                "evt-56", "alice", null, "FANPAGE_TAKEOVER",
                "PLACE", "place-a", null, "place-a", null, null, "Highlands Q1", null, Instant.now());
        when(notificationRepository.findBySourceEventId("evt-56")).thenReturn(Optional.empty());

        listener.onPlaceProposalNotification(event);

        ArgumentCaptor<Notification> captor = ArgumentCaptor.forClass(Notification.class);
        verify(notificationRepository).save(captor.capture());
        Notification saved = captor.getValue();
        assertThat(saved.getType()).isEqualTo(NotificationType.FANPAGE_TAKEOVER);
        assertThat(saved.getRecipientId()).isEqualTo("alice");
        assertThat(saved.getActorId()).isNull();
        assertThat(saved.getTargetType()).isEqualTo("PLACE");
        assertThat(saved.getTargetId()).isEqualTo("place-a");
        assertThat(saved.getMessage()).contains("Highlands Q1").contains("vẫn thuộc về bạn");
    }

    @Test
    void onPlaceProposalNotification_discardedForCooldown_includesReasonAndRetryAt() {
        stubSaveEcho();
        Instant retryAt = Instant.parse("2026-12-01T10:00:00Z");
        PlaceProposalNotificationEvent event = new PlaceProposalNotificationEvent(
                "evt-cooldown-1", "alice", "admin", "PENDING_POST_DISCARDED",
                "POST", "post-1", "prop-q", "place-p", "post-1",
                "REVIEW_COOLDOWN", "Chưa đủ 30 ngày", retryAt, Instant.parse("2026-11-20T10:00:00Z"));
        when(notificationRepository.findBySourceEventId("evt-cooldown-1")).thenReturn(Optional.empty());

        listener.onPlaceProposalNotification(event);

        ArgumentCaptor<Notification> captor = ArgumentCaptor.forClass(Notification.class);
        verify(notificationRepository).save(captor.capture());
        Notification saved = captor.getValue();
        assertThat(saved.getType()).isEqualTo(NotificationType.PENDING_POST_DISCARDED);
        assertThat(saved.getReasonCode()).isEqualTo("REVIEW_COOLDOWN");
        assertThat(saved.getRetryAt()).isEqualTo(retryAt);
        assertThat(saved.getMessage()).contains("30 ngày").contains("2026-12-01T10:00:00Z");
    }

    @Test
    void onPlaceProposalNotification_rejectedAndDiscardedAndPublished_formatsExpectedMessages() {
        stubSaveEcho();
        when(notificationRepository.findBySourceEventId(any())).thenReturn(Optional.empty());

        listener.onPlaceProposalNotification(new PlaceProposalNotificationEvent(
                "evt-rej-prop", "alice", "admin", "PLACE_PROPOSAL_REJECTED",
                "PLACE_PROPOSAL", "prop-2", "prop-2", null, null,
                "PROPOSAL_REJECTED", "Ảnh mờ", null, Instant.now()));
        listener.onPlaceProposalNotification(new PlaceProposalNotificationEvent(
                "evt-rej-post", "alice", "admin", "PENDING_POST_DISCARDED",
                "POST", "post-2", "prop-2", null, "post-2",
                "PROPOSAL_REJECTED", "Ảnh mờ", null, Instant.now()));
        listener.onPlaceProposalNotification(new PlaceProposalNotificationEvent(
                "evt-pub-post", "alice", "admin", "PENDING_POST_PUBLISHED",
                "POST", "post-3", "prop-3", "place-3", "post-3",
                null, null, null, Instant.now()));

        ArgumentCaptor<Notification> captor = ArgumentCaptor.forClass(Notification.class);
        verify(notificationRepository, times(3)).save(captor.capture());
        assertThat(captor.getAllValues()).extracting(Notification::getType).containsExactly(
                NotificationType.PLACE_PROPOSAL_REJECTED,
                NotificationType.PENDING_POST_DISCARDED,
                NotificationType.PENDING_POST_PUBLISHED);
        assertThat(captor.getAllValues().get(0).getMessage()).contains("Ảnh mờ");
        assertThat(captor.getAllValues().get(1).getMessage()).contains("Ảnh mờ");
    }

    @Test
    void onPlaceProposalNotification_concurrentDuplicateKey_doesNotPushTwiceAndUnknownTypeIsIgnored() {
        Notification existing = Notification.builder()
                .id("existing-id").sourceEventId("evt-race").recipientId("alice")
                .type(NotificationType.PENDING_POST_PUBLISHED).build();
        when(notificationRepository.findBySourceEventId("evt-race"))
                .thenReturn(Optional.empty())
                .thenReturn(Optional.of(existing));
        when(notificationRepository.save(any(Notification.class))).thenThrow(new DuplicateKeyException("dup"));

        listener.onPlaceProposalNotification(new PlaceProposalNotificationEvent(
                "evt-race", "alice", "admin", "PENDING_POST_PUBLISHED",
                "POST", "post-race", "prop-1", "place-1", "post-race",
                null, null, null, Instant.now()));

        verify(messagingTemplate, never()).convertAndSendToUser(any(), any(), any());

        listener.onPlaceProposalNotification(new PlaceProposalNotificationEvent(
                "evt-bad", "alice", "admin", "UNKNOWN_TYPE",
                "POST", "post-x", "prop-1", null, null, null, null, null, Instant.now()));
        verify(notificationRepository, times(1)).save(any());
    }
}
