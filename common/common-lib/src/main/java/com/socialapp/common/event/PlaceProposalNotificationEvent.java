package com.socialapp.common.event;

import java.time.Instant;

/**
 * Outbox-backed notification event emitted by post-service when a place proposal is
 * decided (approved/rejected) and when pending posts attached to that proposal are
 * published or discarded. {@code eventId} is deterministic per logical outcome so
 * notification-service can deduplicate at-least-once deliveries.
 */
public record PlaceProposalNotificationEvent(
        String eventId,
        String recipientId,
        String actorId,
        String notificationType,
        String targetType,
        String targetId,
        String proposalId,
        String placeId,
        String postId,
        String reasonCode,
        String reason,
        Instant retryAt,
        Instant occurredAt
) {
}
