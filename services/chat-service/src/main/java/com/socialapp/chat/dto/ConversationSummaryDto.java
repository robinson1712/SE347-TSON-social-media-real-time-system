package com.socialapp.chat.dto;

import com.socialapp.chat.document.Conversation;
import com.socialapp.chat.document.ConversationType;

import java.time.Instant;
import java.util.List;

/**
 * Conversation list projection: preserves all fields of {@link Conversation} and adds the
 * per-viewer {@code unreadCount} so inbox badges and previews survive page reloads.
 */
public record ConversationSummaryDto(
        String id,
        ConversationType type,
        List<String> participantIds,
        String fanpageId,
        String chatRequestId,
        String lastMessagePreview,
        Instant lastMessageAt,
        Instant createdAt,
        long unreadCount
) {
    public static ConversationSummaryDto from(Conversation conversation, long unreadCount) {
        return new ConversationSummaryDto(
                conversation.getId(),
                conversation.getType(),
                conversation.getParticipantIds(),
                conversation.getFanpageId(),
                conversation.getChatRequestId(),
                conversation.getLastMessagePreview(),
                conversation.getLastMessageAt(),
                conversation.getCreatedAt(),
                Math.max(0L, unreadCount));
    }
}
