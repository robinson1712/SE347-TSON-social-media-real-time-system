package com.socialapp.post.service;

import com.socialapp.common.enums.Privacy;
import com.socialapp.common.exception.ForbiddenException;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.post.client.FanpageAuthorizationClient;
import com.socialapp.post.client.PostRelationshipClient;
import com.socialapp.post.client.UserServiceClient;
import com.socialapp.post.dto.ShareRequest;
import com.socialapp.post.entity.Post;
import com.socialapp.post.repository.PostRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * PB-54 AC2/AC3: the comment-access answer that comment-service and reaction-service
 * check before every write refuses a blocked viewer on both legacy and place-linked
 * Posts, and Follow never stands in for Friend on FRIENDS content.
 */
class PostBlockMutationTest {
    private final PostRepository posts = mock(PostRepository.class);
    private final PostRelationshipClient relationships = mock(PostRelationshipClient.class);
    @SuppressWarnings("unchecked")
    private final KafkaTemplate<String, Object> kafka = mock(KafkaTemplate.class);
    private PostService service;

    @BeforeEach
    void setUp() {
        service = new PostService(posts, kafka, mock(UserServiceClient.class), mock(FanpageAuthorizationClient.class));
        ReflectionTestUtils.setField(service, "typedRelationships", relationships);
    }

    @AfterEach
    void clear() {
        CurrentUserContext.clearForTests();
    }

    @Test
    void ac2BlockedViewerCannotInteractWithLegacyOrPlaceLinkedPost() {
        for (boolean placeLinked : List.of(false, true)) {
            String id = placeLinked ? "review-a" : "legacy-a";
            stubPost(id, Privacy.PUBLIC, placeLinked);
            when(relationships.get("A", "B")).thenReturn(new PostRelationshipClient.Relationship(true, false));

            var access = service.commentAccess(id, "B");
            assertThat(access.exists()).isTrue();
            assertThat(access.accessible()).as(id).isFalse();
            assertThat(service.commentAccess(id, "A").accessible()).as("author keeps access").isTrue();
        }
    }

    @Test
    void ac3FollowOnlyGivesNoFriendsAccessAndBlockStillRefusesMutation() {
        stubPost("share-friends", Privacy.FRIENDS, true);
        when(relationships.get("A", "follower")).thenReturn(new PostRelationshipClient.Relationship(false, false));
        assertThat(service.commentAccess("share-friends", "follower").accessible()).isFalse();

        when(relationships.get("A", "B")).thenReturn(new PostRelationshipClient.Relationship(true, false));
        assertThat(service.commentAccess("share-friends", "B").accessible()).isFalse();
        assertThat(service.getVisiblePostsByIds(List.of("share-friends"), "B")).isEmpty();
    }

    @Test
    void ac4BlockedUserCannotShareAndOriginalIsUntouched() {
        Post original = stubPost("legacy-a", Privacy.PUBLIC, false);
        when(relationships.get("A", "B")).thenReturn(new PostRelationshipClient.Relationship(true, false));
        CurrentUserContext.setForTests("B", List.of("USER"));

        assertThatThrownBy(() -> service.sharePost("legacy-a", new ShareRequest("re-share", Privacy.PUBLIC)))
                .isInstanceOf(ForbiddenException.class);
        verify(posts, never()).save(any());
        assertThat(original.getShareCount()).isZero();
    }

    private Post stubPost(String id, Privacy privacy, boolean placeLinked) {
        Post post = Post.builder().id(id).authorId("A").content("x").privacy(privacy).build();
        when(posts.findById(id)).thenReturn(Optional.of(post));
        when(posts.findByIdIn(List.of(id))).thenReturn(List.of(post));
        when(posts.isPlaceLinked(id)).thenReturn(placeLinked);
        return post;
    }
}
