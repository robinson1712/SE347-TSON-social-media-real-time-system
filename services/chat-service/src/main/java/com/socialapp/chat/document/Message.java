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
import java.util.HashSet;
import java.util.Set;
import java.util.UUID;

@Document(collection = "messages")
@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class Message {

    @Id
    @Builder.Default
    private String id = UUID.randomUUID().toString();

    private String conversationId;

    /** The user who sent it, or the Fanpage id when a manager wrote on behalf of the Fanpage (PB-34). */
    private String senderId;

    /**
     * PB-34: the manager who actually wrote a Fanpage message. Kept for moderation only and never
     * serialised, so the other side never learns which personal account manages the Fanpage.
     */
    @JsonIgnore
    private String actingUserId;

    private String content;

    private String mediaUrl;

    /** Legacy only: set on old replies to a Story. Stories were removed from P0,
     * so new messages never set it; kept so existing messages still render. */
    private String storyReplyId;

    private String storyReplyPreviewUrl;

    private Instant sentAt;

    @Builder.Default
    private Set<String> readBy = new HashSet<>();

    @Builder.Default
    private boolean deleted = false;
}
