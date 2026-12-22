package com.socialapp.notification.event;

import com.socialapp.common.event.ChatRequestEvent;
import com.socialapp.common.event.CommentCreatedEvent;
import com.socialapp.common.event.FollowEvent;
import com.socialapp.common.event.FriendRequestEvent;
import com.socialapp.common.event.KafkaTopics;
import com.socialapp.common.event.MessageEvent;
import com.socialapp.common.event.PlaceProposalNotificationEvent;
import com.socialapp.common.event.PostTaggedEvent;
import com.socialapp.common.event.ReactionEvent;
import com.socialapp.notification.document.NotificationType;
import com.socialapp.notification.service.NotificationAudience;
import com.socialapp.notification.service.NotificationService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;

import java.time.Instant;

/**
 * Turns domain events into notifications. PB-65: every notification is created through
 * {@link NotificationService#createAndPushOnce} with an id derived from its source event, so a
 * redelivered or retried Kafka record never produces a second notification, and every notification
 * that points at a Post or comment is checked against what its recipient may read right now.
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class NotificationEventListener {

    private static final int MESSAGE_PREVIEW_MAX_LENGTH = 60;

    private final NotificationService notificationService;
    private final NotificationAudience audience;

    @KafkaListener(topics = KafkaTopics.FRIEND_REQUEST, groupId = "${spring.kafka.consumer.group-id}")
    public void onFriendRequest(FriendRequestEvent event) {
        String key = "friend-request:" + event.requesterId() + ":" + event.targetUserId() + ":" + event.status()
                + ":" + millis(event.occurredAt());
        if ("PENDING".equals(event.status())) {
            notify(key, event.targetUserId(), event.requesterId(), NotificationType.FRIEND_REQUEST,
                    null, null, "Someone sent you a friend request");
        } else if ("ACCEPTED".equals(event.status())) {
            notify(key, event.requesterId(), event.targetUserId(), NotificationType.FRIEND_REQUEST,
                    "USER", event.targetUserId(), "Your friend request was accepted");
        }
    }

    /** Notifies the content owner and, for a reply, the author of the parent comment. */
    @KafkaListener(topics = KafkaTopics.COMMENT_CREATED, groupId = "${spring.kafka.consumer.group-id}")
    public void onCommentCreated(CommentCreatedEvent event) {
        if ("POST".equalsIgnoreCase(event.targetType()) && !isBlank(event.commentId()) && !isBlank(event.targetId())) {
            notificationService.rememberCommentPost(event.commentId(), event.targetId());
        }
        String target = event.targetType() == null ? "content" : event.targetType().toLowerCase();
        notify("comment:" + event.commentId() + ":owner", event.targetOwnerId(), event.authorId(),
                NotificationType.COMMENT, event.targetType(), event.targetId(), "Someone commented on your " + target);
        String parentAuthorId = event.parentAuthorId();
        if (parentAuthorId != null && !parentAuthorId.equals(event.targetOwnerId())) {
            notify("comment:" + event.commentId() + ":reply", parentAuthorId, event.authorId(),
                    NotificationType.COMMENT, event.targetType(), event.targetId(), "Someone replied to your comment");
        }
    }

    @KafkaListener(topics = KafkaTopics.REACTION, groupId = "${spring.kafka.consumer.group-id}")
    public void onReaction(ReactionEvent event) {
        // Only a brand-new reaction notifies; switching LIKE -> LOVE or removing does not.
        if (!event.addsReaction()) {
            return;
        }
        String resolvedTargetType = event.targetType();
        String resolvedTargetId = event.targetId();
        if ("COMMENT".equalsIgnoreCase(event.targetType())) {
            var parentPostId = notificationService.findPostIdForComment(event.targetId());
            if (parentPostId.isPresent()) {
                resolvedTargetType = "POST";
                resolvedTargetId = parentPostId.get();
            }
        }
        String key = event.reactionId() != null ? "reaction:" + event.reactionId()
                : "reaction:" + event.userId() + ":" + event.targetType() + ":" + event.targetId() + ":" + millis(event.occurredAt());
        notify(key, event.targetOwnerId(), event.userId(), NotificationType.REACTION, resolvedTargetType, resolvedTargetId,
                "Someone reacted to your " + (event.targetType() == null ? "content" : event.targetType().toLowerCase()));
    }

    @KafkaListener(topics = KafkaTopics.MESSAGE, groupId = "${spring.kafka.consumer.group-id}")
    public void onMessage(MessageEvent event) {
        if (event == null || isBlank(event.recipientId()) || event.recipientId().equals(event.senderId())) {
            return;
        }
        String preview = event.preview();
        String truncated = (preview != null && preview.length() > MESSAGE_PREVIEW_MAX_LENGTH)
                ? preview.substring(0, MESSAGE_PREVIEW_MAX_LENGTH) + "..."
                : preview;
        String notificationId = isFanpageConversation(event.conversationId())
                ? "message:" + event.messageId() + ":" + event.recipientId()
                : "message:" + event.messageId();
        notify(notificationId, event.recipientId(), event.senderId(), NotificationType.MESSAGE,
                "CONVERSATION", event.conversationId(), "New message: " + truncated);
    }

    /** A tag on a Post that is not published yet (or that the tagged user cannot read) notifies nobody. */
    @KafkaListener(topics = KafkaTopics.POST_TAGGED, groupId = "${spring.kafka.consumer.group-id}")
    public void onPostTagged(PostTaggedEvent event) {
        notify("tag:" + event.postId() + ":" + event.taggedUserId(), event.taggedUserId(), event.authorId(),
                NotificationType.TAG, "POST", event.postId(), "Someone tagged you in a post");
    }

    /** Only published on an explicit follow — see FollowService — so there's no unfollow counterpart to filter out here. */
    @KafkaListener(topics = KafkaTopics.FOLLOW, groupId = "${spring.kafka.consumer.group-id}")
    public void onFollow(FollowEvent event) {
        notify("follow:" + event.followerId() + ":" + event.followeeId() + ":" + millis(event.occurredAt()),
                event.followeeId(), event.followerId(), NotificationType.FOLLOW,
                "USER", event.followerId(), "Someone started following you");
    }

    /**
     * New chat requests notify the recipient; an accepted one notifies the sender. A Fanpage request
     * is shown as coming from the Fanpage, never from the personal account of its manager.
     */
    @KafkaListener(topics = KafkaTopics.CHAT_REQUEST, groupId = "${spring.kafka.consumer.group-id}")
    public void onChatRequest(ChatRequestEvent event) {
        if (event == null || event.eventId() == null) {
            return;
        }
        if ("PENDING".equals(event.status())) {
            boolean fromFanpage = event.fanpageId() != null;
            notify(event.eventId(), event.recipientId(), fromFanpage ? null : event.senderId(),
                    NotificationType.CHAT_REQUEST, "CHAT_REQUEST", event.requestId(),
                    fromFanpage ? "Một Fanpage muốn nhắn tin với bạn" : "Bạn có một yêu cầu nhắn tin mới");
        } else if ("ACCEPTED".equals(event.status())) {
            notify(event.eventId(), event.senderId(), event.recipientId(), NotificationType.CHAT_REQUEST_ACCEPTED,
                    "CONVERSATION", event.conversationId(), "Yêu cầu nhắn tin của bạn đã được chấp nhận");
        }
    }

    @KafkaListener(topics = KafkaTopics.PLACE_PROPOSAL_NOTIFICATION, groupId = "${spring.kafka.consumer.group-id}")
    public void onPlaceProposalNotification(PlaceProposalNotificationEvent event) {
        if (event == null || event.recipientId() == null || event.recipientId().isBlank()
                || event.notificationType() == null || event.notificationType().isBlank()) {
            return;
        }
        final NotificationType type;
        try {
            type = NotificationType.valueOf(event.notificationType());
        } catch (IllegalArgumentException ex) {
            log.warn("Ignoring unknown place proposal notification type: {}", event.notificationType());
            return;
        }
        String message = formatProposalMessage(type, event);
        notificationService.createAndPushOnce(
                event.eventId(),
                event.recipientId(),
                event.actorId(),
                type,
                event.targetType(),
                event.targetId(),
                message,
                event.reasonCode(),
                event.retryAt());
    }

    /**
     * Self-notifications are skipped; content the recipient cannot read creates nothing; content
     * the recipient only reads anonymously is notified without its actor.
     */
    private void notify(String eventId, String recipientId, String actorId, NotificationType type,
                        String targetType, String targetId, String message) {
        if (recipientId == null || recipientId.isBlank() || recipientId.equals(actorId)) {
            return;
        }
        NotificationAudience.Decision decision = audience.decide(recipientId, targetType, targetId);
        if (decision == NotificationAudience.Decision.HIDDEN) {
            return;
        }
        String shownActor = decision == NotificationAudience.Decision.ANONYMOUS ? null : actorId;
        notificationService.createAndPushOnce(eventId, recipientId, shownActor, type, targetType, targetId,
                message, null, null);
    }

    private static boolean isFanpageConversation(String conversationId) {
        return conversationId != null && conversationId.startsWith("dm-page:");
    }

    private static boolean isBlank(String value) {
        return value == null || value.isBlank();
    }

    private static String millis(Instant at) {
        return at == null ? "0" : Long.toString(at.toEpochMilli());
    }

    private String formatProposalMessage(NotificationType type, PlaceProposalNotificationEvent event) {
        return switch (type) {
            case PLACE_PROPOSAL_APPROVED -> "Đề xuất địa điểm của bạn đã được phê duyệt.";
            case PLACE_PROPOSAL_REJECTED -> (event.reason() != null && !event.reason().isBlank())
                    ? "Đề xuất địa điểm của bạn bị từ chối: " + event.reason()
                    : "Đề xuất địa điểm của bạn bị từ chối.";
            case PENDING_POST_PUBLISHED -> "Bài viết đang chờ của bạn đã được xuất bản tại địa điểm được duyệt.";
            case PENDING_POST_DISCARDED -> {
                if ("REVIEW_COOLDOWN".equals(event.reasonCode())) {
                    String retrySuffix = event.retryAt() != null
                            ? " Thời điểm sớm nhất được tạo REVIEW mới: " + event.retryAt() + "."
                            : "";
                    yield "Bài REVIEW đang chờ bị hủy do chưa đủ 30 ngày kể từ lần đánh giá trước tại địa điểm này." + retrySuffix;
                }
                yield (event.reason() != null && !event.reason().isBlank())
                        ? "Bài viết đang chờ bị hủy vì đề xuất địa điểm bị từ chối: " + event.reason()
                        : "Bài viết đang chờ bị hủy vì đề xuất địa điểm bị từ chối.";
            }
            // For a takeover, post-service puts the Fanpage name in the reason field.
            case FANPAGE_TAKEOVER -> ((event.reason() != null && !event.reason().isBlank())
                    ? "Fanpage chính thức \"" + event.reason().strip() + "\""
                    : "Một Fanpage chính thức")
                    + " đã tiếp quản một địa điểm bạn từng đánh giá và có thể phản hồi REVIEW của bạn. Bài REVIEW vẫn thuộc về bạn.";
            default -> "Có cập nhật mới về đề xuất địa điểm.";
        };
    }
}
