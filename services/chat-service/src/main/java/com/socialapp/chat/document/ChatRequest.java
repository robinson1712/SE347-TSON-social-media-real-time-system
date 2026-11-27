package com.socialapp.chat.document;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import org.springframework.data.annotation.Id;
import org.springframework.data.mongodb.core.index.CompoundIndex;
import org.springframework.data.mongodb.core.mapping.Document;

import java.time.Instant;
import java.util.UUID;

/**
 * PB-34: a stranger (or an Official Fanpage, through one of its managers) must ask before a
 * direct conversation is opened. The partial unique index keeps at most one PENDING request
 * per sender identity and recipient, even when the same request is sent twice concurrently.
 */
@Document(collection = "chat_requests")
@CompoundIndex(name = "one_pending_per_pair", def = "{ 'senderKey': 1, 'recipientId': 1 }",
        unique = true, partialFilter = "{ 'status': 'PENDING' }")
@CompoundIndex(name = "recipient_status", def = "{ 'recipientId': 1, 'status': 1, 'createdAt': -1 }")
@CompoundIndex(name = "sender_status", def = "{ 'senderId': 1, 'status': 1, 'createdAt': -1 }")
@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class ChatRequest {

    @Id
    @Builder.Default
    private String id = UUID.randomUUID().toString();

    /** The user who sent the request (for a Fanpage request: the managing user). */
    private String senderId;

    /** Set when the request was sent on behalf of an Official Fanpage. */
    private String fanpageId;

    /**
     * {@code user:<senderId>} or {@code page:<fanpageId>}; one PENDING request per key and recipient.
     * A Fanpage request is keyed by the Fanpage alone, so two of its managers cannot both ask the same person.
     */
    private String senderKey;

    private String recipientId;

    private ChatRequestStatus status;

    /** The conversation opened when the request was accepted. */
    private String conversationId;

    @Builder.Default
    private Instant createdAt = Instant.now();

    private Instant respondedAt;

    public static String senderKey(String senderId, String fanpageId) {
        return fanpageId == null ? "user:" + senderId : "page:" + fanpageId;
    }
}
