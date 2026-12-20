package com.socialapp.chat.dto;

import java.time.Instant;
import java.util.List;

/**
 * STOMP read-receipt event pushed to {@code /user/queue/read-receipts} when a participant
 * marks messages read.
 */
public record ChatReadReceiptEvent(
        String conversationId,
        String readerId,
        Instant readAt,
        List<String> messageIds) {
}
