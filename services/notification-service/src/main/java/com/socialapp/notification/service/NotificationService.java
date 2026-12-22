package com.socialapp.notification.service;

import com.socialapp.common.exception.ResourceNotFoundException;
import com.socialapp.common.exception.UnauthorizedException;
import com.socialapp.notification.document.Notification;
import com.socialapp.notification.document.NotificationType;
import com.socialapp.notification.repository.NotificationRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

@Slf4j
@Service
@RequiredArgsConstructor
public class NotificationService {

    private static final int MAX_COMMENT_POST_CACHE = 10_000;

    private final NotificationRepository notificationRepository;
    private final SimpMessagingTemplate messagingTemplate;

    private final Map<String, String> commentToPostCache = Collections.synchronizedMap(
            new LinkedHashMap<>(256, 0.75f, true) {
                @Override
                protected boolean removeEldestEntry(Map.Entry<String, String> eldest) {
                    return size() > MAX_COMMENT_POST_CACHE;
                }
            });

    /** Records commentId -> postId when a comment arrives so later COMMENT reactions can deep-link to the Post. */
    public void rememberCommentPost(String commentId, String postId) {
        if (commentId != null && !commentId.isBlank() && postId != null && !postId.isBlank()) {
            commentToPostCache.put(commentId.trim(), postId.trim());
        }
    }

    /** Resolves parent postId for a comment from cache or stored comment notification, if available. */
    public Optional<String> findPostIdForComment(String commentId) {
        if (commentId == null || commentId.isBlank()) {
            return Optional.empty();
        }
        String trimmed = commentId.trim();
        String cached = commentToPostCache.get(trimmed);
        if (cached != null) {
            return Optional.of(cached);
        }
        return notificationRepository.findBySourceEventId("comment:" + trimmed + ":owner")
                .filter(n -> "POST".equalsIgnoreCase(n.getTargetType())
                        && n.getTargetId() != null && !n.getTargetId().isBlank())
                .map(n -> {
                    commentToPostCache.put(trimmed, n.getTargetId());
                    return n.getTargetId();
                });
    }

    /**
     * Idempotent notification creation keyed by {@code sourceEventId}. Replayed or
     * concurrently redelivered outbox events return the existing record without
     * persisting a duplicate or pushing a second WebSocket message.
     */
    public Notification createAndPushOnce(String sourceEventId, String recipientId, String actorId,
                                          NotificationType type, String targetType, String targetId,
                                          String message, String reasonCode, Instant retryAt) {
        if (sourceEventId != null && !sourceEventId.isBlank()) {
            var existing = notificationRepository.findBySourceEventId(sourceEventId);
            if (existing.isPresent()) {
                return existing.get();
            }
        }
        Notification notification = Notification.builder()
                .sourceEventId(sourceEventId)
                .recipientId(recipientId)
                .actorId(actorId)
                .type(type)
                .targetType(targetType)
                .targetId(targetId)
                .message(message)
                .reasonCode(reasonCode)
                .retryAt(retryAt)
                .read(false)
                .createdAt(Instant.now())
                .build();
        try {
            Notification saved = notificationRepository.save(notification);
            try {
                messagingTemplate.convertAndSendToUser(recipientId, "/queue/notifications", saved);
            } catch (RuntimeException pushFailed) {
                // Stored already; the client finds it on its next reload. A retry must not store it twice.
                log.warn("WebSocket push failed for notification {} to {}: {}",
                        saved.getId(), recipientId, pushFailed.toString());
            }
            return saved;
        } catch (DuplicateKeyException ex) {
            if (sourceEventId != null && !sourceEventId.isBlank()) {
                return notificationRepository.findBySourceEventId(sourceEventId).orElseThrow(() -> ex);
            }
            throw ex;
        }
    }

    public Page<Notification> getMyNotifications(String userId, Pageable pageable) {
        return notificationRepository.findByRecipientIdOrderByCreatedAtDesc(requireUser(userId), pageable);
    }

    /**
     * PB-65 AC1/AC4: only the owner can mark a notification read; anyone else gets the same 404 as
     * for a missing id. Marking an already-read notification again changes nothing. Other open tabs
     * of the same account are told to reload their state.
     */
    public Notification markRead(String id, String userId) {
        Notification notification = owned(id, userId);
        if (notification.isRead()) {
            return notification;
        }
        notification.setRead(true);
        Notification saved = notificationRepository.save(notification);
        pushReadSync(userId, List.of(id));
        return saved;
    }

    public void markAllRead(String userId) {
        List<Notification> unread = notificationRepository.findByRecipientIdAndReadFalse(requireUser(userId));
        if (unread.isEmpty()) {
            return;
        }
        unread.forEach(n -> n.setRead(true));
        notificationRepository.saveAll(unread);
        pushReadSync(userId, unread.stream().map(Notification::getId).toList());
    }

    public long unreadCount(String userId) {
        return notificationRepository.countByRecipientIdAndReadFalse(requireUser(userId));
    }

    public void delete(String id, String userId) {
        notificationRepository.delete(owned(id, userId));
    }

    /** Sent on the notification queue; clients reload their list and unread count when they receive it. */
    public record ReadSync(String type, List<String> ids) {
        static final String TYPE = "READ_SYNC";
    }

    private void pushReadSync(String userId, List<String> ids) {
        try {
            messagingTemplate.convertAndSendToUser(userId, "/queue/notifications", new ReadSync(ReadSync.TYPE, ids));
        } catch (RuntimeException pushFailed) {
            // The read state is already stored; other tabs pick it up on their next reload.
            log.warn("READ_SYNC push failed for {}: {}", userId, pushFailed.toString());
        }
    }

    private Notification owned(String id, String userId) {
        return notificationRepository.findByIdAndRecipientId(id, requireUser(userId))
                .orElseThrow(() -> new ResourceNotFoundException("Notification not found: " + id));
    }

    private static String requireUser(String userId) {
        if (userId == null || userId.isBlank()) {
            throw new UnauthorizedException("Authentication required");
        }
        return userId;
    }
}
