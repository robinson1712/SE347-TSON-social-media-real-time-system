package com.socialapp.chat.document;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import org.springframework.data.annotation.Id;
import org.springframework.data.mongodb.core.mapping.Document;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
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

    @Builder.Default
    private Instant createdAt = Instant.now();
}
