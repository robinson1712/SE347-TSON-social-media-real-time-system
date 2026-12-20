package com.socialapp.chat.document;

import com.fasterxml.jackson.annotation.JsonIgnore;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import org.springframework.data.annotation.Id;
import org.springframework.data.mongodb.core.mapping.Document;

import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@Document(collection = "conversations")
@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class Conversation {

    @Id
    @Builder.Default
    private String id = UUID.randomUUID().toString();

    private ConversationType type;

    @Builder.Default
    private List<String> participantIds = new ArrayList<>();

    /**
     * PB-34: set when this PRIVATE conversation was opened by an accepted request from an Official
     * Fanpage. The participants are then {@code [fanpageId, recipientId]}: no manager's personal id is
     * stored, and whoever manages the Fanpage at the time reads and writes as the Fanpage.
     */
    private String fanpageId;

    /** PB-34: the accepted chat request that opened this conversation, if any. */
    private String chatRequestId;

    private String lastMessagePreview;

    private Instant lastMessageAt;

    /**
     * Private per-viewer read watermark used to keep each user's own unread count accurate even
     * when {@code readReceiptsEnabled} is false (so {@code Message.readBy} is not written). Never serialized.
     */
    @JsonIgnore
    @Builder.Default
    private Map<String, Instant> lastReadAt = new HashMap<>();

    @Builder.Default
    private Instant createdAt = Instant.now();

    public Instant lastReadAtFor(String viewerId) {
        if (viewerId == null || lastReadAt == null) {
            return null;
        }
        return lastReadAt.get(viewerId);
    }

    public boolean recordLocalRead(String viewerId, Instant readAt) {
        if (viewerId == null || readAt == null) {
            return false;
        }
        if (lastReadAt == null) {
            lastReadAt = new HashMap<>();
        }
        Instant existing = lastReadAt.get(viewerId);
        if (existing != null && !readAt.isAfter(existing)) {
            return false;
        }
        lastReadAt.put(viewerId, readAt);
        return true;
    }
}
