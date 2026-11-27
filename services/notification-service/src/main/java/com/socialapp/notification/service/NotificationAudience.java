package com.socialapp.notification.service;

import com.socialapp.common.dto.ContentAccessResponse;
import com.socialapp.notification.client.NotificationCommentAccessClient;
import com.socialapp.notification.client.NotificationPostAccessClient;
import org.springframework.stereotype.Component;

/**
 * PB-65 AC3, AC6, AC7: decides, at the moment a notification would be created, what its recipient
 * is allowed to learn about the content it points to.
 * <ul>
 *   <li>{@link Decision#HIDDEN}: the recipient cannot read the target (a Post still waiting for its
 *       Place, a discarded Post, a FRIENDS Post of a non-friend, a Block, deleted content).
 *       No notification is created.</li>
 *   <li>{@link Decision#ANONYMOUS}: the recipient only sees the anonymous projection of a FRIENDS
 *       REVIEW; the notification is created without the actor.</li>
 *   <li>{@link Decision#VISIBLE}: normal notification.</li>
 * </ul>
 * If post-service or comment-service cannot answer, the lookup throws so the Kafka record is
 * retried later; the event id keeps the retry from creating a second notification.
 */
@Component
public class NotificationAudience {

    public enum Decision { VISIBLE, ANONYMOUS, HIDDEN }

    private final NotificationPostAccessClient posts;
    private final NotificationCommentAccessClient comments;

    public NotificationAudience(NotificationPostAccessClient posts, NotificationCommentAccessClient comments) {
        this.posts = posts;
        this.comments = comments;
    }

    public Decision decide(String recipientId, String targetType, String targetId) {
        if (targetType == null || targetId == null || targetId.isBlank()) {
            return Decision.VISIBLE;
        }
        ContentAccessResponse access = switch (targetType) {
            case "POST" -> lookup(() -> posts.check(targetId, recipientId));
            case "COMMENT" -> lookup(() -> comments.check(targetId, recipientId));
            // Conversations, users and chat requests carry no Post content.
            default -> null;
        };
        if (access == null) {
            return Decision.VISIBLE;
        }
        if (!access.canRead()) {
            return Decision.HIDDEN;
        }
        return access.anonymousOnly() ? Decision.ANONYMOUS : Decision.VISIBLE;
    }

    private static ContentAccessResponse lookup(java.util.function.Supplier<ContentAccessResponse> call) {
        ContentAccessResponse access;
        try {
            access = call.get();
        } catch (RuntimeException failure) {
            throw new IllegalStateException("Cannot check who may see this notification yet; the event will be retried", failure);
        }
        if (access == null) {
            throw new IllegalStateException("Cannot check who may see this notification yet; the event will be retried");
        }
        return access;
    }
}
