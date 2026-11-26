package com.socialapp.post.service;

import com.socialapp.common.dto.ContentAccessResponse;
import com.socialapp.common.enums.Privacy;
import com.socialapp.post.client.FanpageAuthorizationClient;
import com.socialapp.post.client.PostRelationshipClient;
import com.socialapp.post.client.UserServiceClient;
import com.socialapp.post.entity.Post;
import com.socialapp.post.repository.PostRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * PB-64: the comment-access answer tells comment-service and reaction-service when a viewer
 * may only read a FRIENDS REVIEW anonymously at its Place. The owner is then withheld, and a
 * viewer who cannot read the post at all never learns the owner either.
 */
class CommentAccessAnonymityTest {
    private final PostRepository posts = mock(PostRepository.class);
    private final PostRelationshipClient relationships = mock(PostRelationshipClient.class);
    @SuppressWarnings("unchecked")
    private final KafkaTemplate<String, Object> kafka = mock(KafkaTemplate.class);
    private PostService service;

    @BeforeEach
    void setUp() {
        service = new PostService(posts, kafka, mock(UserServiceClient.class), mock(FanpageAuthorizationClient.class));
        ReflectionTestUtils.setField(service, "typedRelationships", relationships);
        when(relationships.get("A", "friend")).thenReturn(new PostRelationshipClient.Relationship(false, true));
        when(relationships.get("A", "stranger")).thenReturn(new PostRelationshipClient.Relationship(false, false));
        when(relationships.get("A", "blocked")).thenReturn(new PostRelationshipClient.Relationship(true, false));
    }

    @Test
    void strangerReadsFriendsReviewAtPlaceAnonymouslyWithoutOwner() {
        stub("review", "REVIEW", Privacy.FRIENDS, false);

        ContentAccessResponse access = service.commentAccess("review", "stranger");

        assertThat(access.exists()).isTrue();
        assertThat(access.accessible()).isFalse();
        assertThat(access.anonymousReadOnly()).isTrue();
        assertThat(access.ownerId()).isNull();
    }

    @Test
    void guestAlsoReadsAnonymouslyButBlockedUserGetsNothing() {
        stub("review", "REVIEW", Privacy.FRIENDS, false);

        assertThat(service.commentAccess("review", "").anonymousReadOnly()).isTrue();
        ContentAccessResponse blocked = service.commentAccess("review", "blocked");
        assertThat(blocked.canRead()).isFalse();
        assertThat(blocked.ownerId()).isNull();
    }

    @Test
    void friendAndAuthorKeepFullAccessWithOwner() {
        stub("review", "REVIEW", Privacy.FRIENDS, true);

        for (String viewer : new String[]{"friend", "A"}) {
            ContentAccessResponse access = service.commentAccess("review", viewer);
            assertThat(access.accessible()).as(viewer).isTrue();
            assertThat(access.anonymousReadOnly()).as(viewer).isFalse();
            assertThat(access.ownerId()).as(viewer).isEqualTo("A");
            assertThat(access.interactionClosed()).as(viewer).isTrue();
        }
    }

    @Test
    void friendsShareIsNeverReadableByStrangerAndOwnerIsWithheld() {
        stub("share", "SHARE", Privacy.FRIENDS, false);

        ContentAccessResponse access = service.commentAccess("share", "stranger");

        assertThat(access.canRead()).isFalse();
        assertThat(access.anonymousReadOnly()).isFalse();
        assertThat(access.ownerId()).isNull();
    }

    @Test
    void unpublishedFriendsReviewIsNotOfferedAnonymously() {
        stub("review", "REVIEW", Privacy.FRIENDS, false);
        when(posts.isUnpublished("review")).thenReturn(true);

        assertThat(service.commentAccess("review", "stranger").canRead()).isFalse();
    }

    private void stub(String id, String type, Privacy privacy, boolean closed) {
        Post post = Post.builder().id(id).authorId("A").content("x").privacy(privacy)
                .postType(type).placeId("place-1").publishStatus("PUBLISHED").build();
        when(posts.findById(id)).thenReturn(Optional.of(post));
        when(posts.isPlaceLinked(id)).thenReturn(true);
        when(posts.isInteractionClosed(id)).thenReturn(closed);
    }
}
