package com.socialapp.notification.service;

import com.socialapp.common.dto.ContentAccessResponse;
import com.socialapp.notification.client.NotificationCommentAccessClient;
import com.socialapp.notification.client.NotificationPostAccessClient;
import com.socialapp.notification.service.NotificationAudience.Decision;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** PB-65 AC3, AC6, AC7: what a recipient may learn is decided by post-service and comment-service. */
class NotificationAudienceTest {

    private final NotificationPostAccessClient posts = mock(NotificationPostAccessClient.class);
    private final NotificationCommentAccessClient comments = mock(NotificationCommentAccessClient.class);
    private final NotificationAudience audience = new NotificationAudience(posts, comments);

    @Test
    void readablePostIsVisible() {
        when(posts.check("p1", "bob")).thenReturn(new ContentAccessResponse(true, true, "alice"));
        assertThat(audience.decide("bob", "POST", "p1")).isEqualTo(Decision.VISIBLE);
    }

    @Test
    void ac6_unpublishedOrUnreadablePostIsHidden() {
        // post-service answers "exists but not readable" for PENDING_PLACE/DISCARDED Posts and FRIENDS Posts of strangers.
        when(posts.check("pending", "bob")).thenReturn(new ContentAccessResponse(true, false, null));
        when(posts.check("gone", "bob")).thenReturn(new ContentAccessResponse(false, false, null));
        assertThat(audience.decide("bob", "POST", "pending")).isEqualTo(Decision.HIDDEN);
        assertThat(audience.decide("bob", "POST", "gone")).isEqualTo(Decision.HIDDEN);
    }

    @Test
    void ac7_friendsReviewReadByAnOutsiderIsAnonymous() {
        when(posts.check("review", "outsider")).thenReturn(new ContentAccessResponse(true, false, null, false, true));
        assertThat(audience.decide("outsider", "POST", "review")).isEqualTo(Decision.ANONYMOUS);
    }

    @Test
    void commentTargetsAreCheckedByCommentService() {
        when(comments.check("c1", "bob")).thenReturn(new ContentAccessResponse(true, true, "bob"));
        when(comments.check("c2", "bob")).thenReturn(new ContentAccessResponse(true, false, null));
        assertThat(audience.decide("bob", "COMMENT", "c1")).isEqualTo(Decision.VISIBLE);
        assertThat(audience.decide("bob", "COMMENT", "c2")).isEqualTo(Decision.HIDDEN);
    }

    @Test
    void targetsWithoutPostContentNeedNoLookup() {
        assertThat(audience.decide("bob", "CONVERSATION", "dm:a:b")).isEqualTo(Decision.VISIBLE);
        assertThat(audience.decide("bob", "USER", "alice")).isEqualTo(Decision.VISIBLE);
        assertThat(audience.decide("bob", null, null)).isEqualTo(Decision.VISIBLE);
        verify(posts, never()).check(any(), any());
        verify(comments, never()).check(any(), any());
    }

    @Test
    void ac5_lookupFailureIsRetriedInsteadOfGuessed() {
        when(posts.check("p1", "bob")).thenThrow(new RuntimeException("post-service down"));
        when(comments.check("c1", "bob")).thenReturn(null);
        assertThatThrownBy(() -> audience.decide("bob", "POST", "p1")).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> audience.decide("bob", "COMMENT", "c1")).isInstanceOf(IllegalStateException.class);
    }
}
