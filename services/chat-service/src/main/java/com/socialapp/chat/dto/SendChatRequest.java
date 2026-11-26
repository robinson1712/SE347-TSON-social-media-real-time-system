package com.socialapp.chat.dto;

/** Body of POST /api/chat/requests. {@code fanpageId} is set to send on behalf of an Official Fanpage. */
public record SendChatRequest(String recipientId, String fanpageId) {
}
