package com.socialapp.notification.event;

import com.socialapp.common.event.CommentCreatedEvent;
import com.socialapp.common.event.FollowEvent;
import com.socialapp.common.event.FriendRequestEvent;
import com.socialapp.common.event.KafkaTopics;
import com.socialapp.common.event.MessageEvent;
import com.socialapp.common.event.PlaceProposalNotificationEvent;
import com.socialapp.common.event.PostTaggedEvent;
import com.socialapp.common.event.ReactionEvent;
import com.socialapp.notification.document.NotificationType;
import com.socialapp.notification.service.NotificationService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;

@Slf4j
@Component
@RequiredArgsConstructor
public class NotificationEventListener {

    private static final int MESSAGE_PREVIEW_MAX_LENGTH = 60;

    private final NotificationService notificationService;

    @KafkaListener(topics = KafkaTopics.FRIEND_REQUEST, groupId = "${spring.kafka.consumer.group-id}")
    public void onFriendRequest(FriendRequestEvent event) {
        if ("PENDING".equals(event.status())) {
            notificationService.createAndPush(event.targetUserId(), event.requesterId(), NotificationType.FRIEND_REQUEST,
                    null, null, "Someone sent you a friend request");
        } else if ("ACCEPTED".equals(event.status())) {
            notificationService.createAndPush(event.requesterId(), event.targetUserId(), NotificationType.FRIEND_REQUEST,
                    null, null, "Your friend request was accepted");
        }
    }

    @KafkaListener(topics = KafkaTopics.COMMENT_CREATED, groupId = "${spring.kafka.consumer.group-id}")
    public void onCommentCreated(CommentCreatedEvent event) {
        if (event.authorId().equals(event.targetOwnerId())) {
            return;
        }
        notificationService.createAndPush(event.targetOwnerId(), event.authorId(), NotificationType.COMMENT,
                event.targetType(), event.targetId(),
                "Someone commented on your " + event.targetType().toLowerCase());
    }

    @KafkaListener(topics = KafkaTopics.REACTION, groupId = "${spring.kafka.consumer.group-id}")
    public void onReaction(ReactionEvent event) {
        // Only a brand-new reaction notifies; switching LIKE -> LOVE or removing does not.
        if (!event.addsReaction() || event.userId().equals(event.targetOwnerId())) {
            return;
        }
        notificationService.createAndPush(event.targetOwnerId(), event.userId(), NotificationType.REACTION,
                event.targetType(), event.targetId(), "Someone reacted to your " + event.targetType().toLowerCase());
    }

    @KafkaListener(topics = KafkaTopics.MESSAGE, groupId = "${spring.kafka.consumer.group-id}")
    public void onMessage(MessageEvent event) {
        if (event.recipientId() == null) {
            return;
        }
        String preview = event.preview();
        String truncated = (preview != null && preview.length() > MESSAGE_PREVIEW_MAX_LENGTH)
                ? preview.substring(0, MESSAGE_PREVIEW_MAX_LENGTH) + "..."
                : preview;
        notificationService.createAndPush(event.recipientId(), event.senderId(), NotificationType.MESSAGE,
                "CONVERSATION", event.conversationId(), "New message: " + truncated);
    }

    @KafkaListener(topics = KafkaTopics.POST_TAGGED, groupId = "${spring.kafka.consumer.group-id}")
    public void onPostTagged(PostTaggedEvent event) {
        if (event.authorId().equals(event.taggedUserId())) {
            return;
        }
        notificationService.createAndPush(event.taggedUserId(), event.authorId(), NotificationType.TAG,
                "POST", event.postId(), "Someone tagged you in a post");
    }

    /** Only published on an explicit follow — see FollowService — so there's no unfollow counterpart to filter out here. */
    @KafkaListener(topics = KafkaTopics.FOLLOW, groupId = "${spring.kafka.consumer.group-id}")
    public void onFollow(FollowEvent event) {
        notificationService.createAndPush(event.followeeId(), event.followerId(), NotificationType.FOLLOW,
                "USER", event.followerId(), "Someone started following you");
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
            default -> "Có cập nhật mới về đề xuất địa điểm.";
        };
    }
}
