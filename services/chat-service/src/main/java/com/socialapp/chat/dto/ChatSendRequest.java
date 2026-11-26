package com.socialapp.chat.dto;

/**
 * STOMP /app/chat.send payload. {@code clientMessageId} is optional; it is echoed back on
 * /user/queue/errors so the client can tell which draft was refused.
 */
public record ChatSendRequest(
        String conversationId,
        String content,
        String mediaUrl,
        String clientMessageId
) {
    public ChatSendRequest(String conversationId, String content, String mediaUrl) {
        this(conversationId, content, mediaUrl, null);
    }
}
