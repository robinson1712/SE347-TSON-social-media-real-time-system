package com.socialapp.common.event;

import java.time.Instant;

/**
 * Emitted by chat-service after a chat request is stored or decided. {@code eventId} is
 * deterministic per request and status ({@code <requestId>:<status>}) so consumers can
 * deduplicate redeliveries. {@code fanpageId} is set when the request was sent on behalf
 * of an Official Fanpage; {@code senderId} is then the managing user.
 */
public record ChatRequestEvent(
        String eventId,
        String requestId,
        String senderId,
        String fanpageId,
        String recipientId,
        String status,
        String conversationId,
        Instant occurredAt
) {
}
