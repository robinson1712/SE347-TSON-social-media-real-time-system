package com.socialapp.common.event;

import org.junit.jupiter.api.Test;

import java.time.Instant;

import static org.assertj.core.api.Assertions.assertThat;

class CommentEventCompatibilityTest {

    @Test
    void commentCreatedEventPreservesSevenArgOverloadAndSupportsParentAuthorId() {
        Instant now = Instant.parse("2026-12-18T10:00:00Z");

        CommentCreatedEvent legacy = new CommentCreatedEvent(
                "c-1", "POST", "post-1", "author-1", "owner-1", null, now);
        assertThat(legacy.parentAuthorId()).isNull();
        assertThat(legacy.occurredAt()).isEqualTo(now);

        CommentCreatedEvent reply = new CommentCreatedEvent(
                "c-2", "POST", "post-1", "author-2", "owner-1", "c-1", now, "author-1");
        assertThat(reply.parentCommentId()).isEqualTo("c-1");
        assertThat(reply.parentAuthorId()).isEqualTo("author-1");
    }

    @Test
    void commentDeletedEventSupportsFiveAndSixArgConstructors() {
        Instant now = Instant.parse("2026-12-18T10:00:00Z");

        CommentDeletedEvent defaultCount = new CommentDeletedEvent("c-1", "POST", "post-1", null, now);
        assertThat(defaultCount.decrementCount()).isEqualTo(1);

        CommentDeletedEvent explicit = new CommentDeletedEvent("c-2", "POST", "post-1", "c-1", 0, now);
        assertThat(explicit.decrementCount()).isZero();
        assertThat(explicit.parentCommentId()).isEqualTo("c-1");
    }
}
