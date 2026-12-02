package com.socialapp.post.service;

import com.socialapp.common.enums.Privacy;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.post.client.FanpageAuthorizationClient;
import com.socialapp.post.client.PostRelationshipClient;
import com.socialapp.post.client.UserServiceClient;
import com.socialapp.post.entity.Post;
import com.socialapp.post.repository.PostRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** PB-63 AC5 & AC6 unit tests for author profile and Place privacy projections. */
@ExtendWith(MockitoExtension.class)
class PostProfilePrivacyTest {

    @Mock
    private PostRepository postRepository;
    @Mock
    private UserServiceClient userServiceClient;
    @Mock
    private FanpageAuthorizationClient fanpageAuthorizationClient;

    private PostService postService;

    @BeforeEach
    void setUp() {
        @SuppressWarnings("unchecked")
        KafkaTemplate<String, Object> kafkaTemplate = mock(KafkaTemplate.class);
        postService = new PostService(postRepository, kafkaTemplate, userServiceClient, fanpageAuthorizationClient);
    }

    @AfterEach
    void clearUser() {
        CurrentUserContext.clearForTests();
    }

    private Post existingPost(String id, String authorId) {
        return Post.builder()
                .id(id)
                .authorId(authorId)
                .content("hello")
                .privacy(Privacy.PUBLIC)
                .build();
    }

    @Test
    void pb63Ac5_getPostsByAuthor_returnsEmptyForBlockedViewer() {
        Pageable pageable = PageRequest.of(0, 20);
        Post publicPost = existingPost("pub-1", "author-a");
        lenient().when(postRepository.findByAuthorId(org.mockito.ArgumentMatchers.eq("author-a"), org.mockito.ArgumentMatchers.any(org.springframework.data.domain.Pageable.class)))
                .thenReturn(new PageImpl<>(List.of(publicPost), pageable, 1));
        CurrentUserContext.setForTests("blocked-b", List.of("USER"));
        var relationships = mock(PostRelationshipClient.class);
        ReflectionTestUtils.setField(postService, "typedRelationships", relationships);
        when(relationships.get("author-a", "blocked-b"))
                .thenReturn(new PostRelationshipClient.Relationship(true, false));

        Page<Post> result = postService.getPostsByAuthor("author-a", pageable);

        assertThat(result.getContent()).isEmpty();
    }

    @Test
    void pb63Ac6_profileAuthorPostsNeverLeakFriendsReviewOrShareToFollowerOutsider() {
        Pageable pageable = PageRequest.of(0, 20);
        Post publicShare = existingPost("pub-share", "author-a");
        publicShare.setPostType("SHARE");
        publicShare.setPlaceId("place-p");
        Post friendsReview = existingPost("friends-review", "author-a");
        friendsReview.setPostType("REVIEW");
        friendsReview.setPlaceId("place-p");
        friendsReview.setPrivacy(Privacy.FRIENDS);
        Post friendsShare = existingPost("friends-share", "author-a");
        friendsShare.setPostType("SHARE");
        friendsShare.setPlaceId("place-p");
        friendsShare.setPrivacy(Privacy.FRIENDS);
        when(postRepository.findByAuthorId(org.mockito.ArgumentMatchers.eq("author-a"), org.mockito.ArgumentMatchers.any(org.springframework.data.domain.Pageable.class)))
                .thenReturn(new PageImpl<>(List.of(publicShare, friendsReview, friendsShare), pageable, 3));

        var relationships = mock(PostRelationshipClient.class);
        ReflectionTestUtils.setField(postService, "typedRelationships", relationships);
        // Follow-only user B is NOT an accepted friend (friends = false).
        when(relationships.get("author-a", "follower-b"))
                .thenReturn(new PostRelationshipClient.Relationship(false, false));
        when(relationships.get("author-a", "friend-c"))
                .thenReturn(new PostRelationshipClient.Relationship(false, true));

        CurrentUserContext.setForTests("follower-b", List.of("USER"));
        assertThat(postService.getPostsByAuthor("author-a", pageable).getContent())
                .extracting(Post::getId)
                .containsExactly("pub-share");

        CurrentUserContext.clearForTests();
        assertThat(postService.getPostsByAuthor("author-a", pageable).getContent())
                .extracting(Post::getId)
                .containsExactly("pub-share");

        CurrentUserContext.setForTests("friend-c", List.of("USER"));
        assertThat(postService.getPostsByAuthor("author-a", pageable).getContent())
                .extracting(Post::getId)
                .containsExactly("pub-share", "friends-review", "friends-share");
    }

    @Test
    void pb63Ac6_placePostsExposeReviewFriendsAsAnonymousReadOnlyToOutsiderAndGuestWhileOmittingShareFriends() {
        Pageable pageable = PageRequest.of(0, 20);
        Post friendsReview = existingPost("friends-review", "author-a");
        friendsReview.setPostType("REVIEW");
        friendsReview.setPlaceId("place-p");
        friendsReview.setPrivacy(Privacy.FRIENDS);
        friendsReview.setContent("Hidden author review");
        friendsReview.setMediaUrls(List.of("/api/media/secret/content/media.png"));

        Post friendsShare = existingPost("friends-share", "author-a");
        friendsShare.setPostType("SHARE");
        friendsShare.setPlaceId("place-p");
        friendsShare.setPrivacy(Privacy.FRIENDS);
        friendsShare.setContent("Private share");

        when(postRepository.findByPlaceIdAndPublishStatus(org.mockito.ArgumentMatchers.eq("place-p"), org.mockito.ArgumentMatchers.eq("PUBLISHED"), org.mockito.ArgumentMatchers.any(org.springframework.data.domain.Pageable.class)))
                .thenReturn(new PageImpl<>(List.of(friendsReview, friendsShare), pageable, 2));

        var relationships = mock(PostRelationshipClient.class);
        ReflectionTestUtils.setField(postService, "typedRelationships", relationships);
        when(relationships.get("author-a", "follower-b"))
                .thenReturn(new PostRelationshipClient.Relationship(false, false));
        when(relationships.get("author-a", "friend-c"))
                .thenReturn(new PostRelationshipClient.Relationship(false, true));
        when(relationships.get("author-a", "blocked-d"))
                .thenReturn(new PostRelationshipClient.Relationship(true, false));

        // Follow-only outsider sees REVIEW FRIENDS as ANONYMOUS_READ_ONLY without authorId or mediaUrls; SHARE FRIENDS omitted.
        var outsiderPage = postService.getPublishedPlacePostProjections("place-p", "follower-b", null, true, pageable);
        assertThat(outsiderPage.getContent()).hasSize(1);
        var anon = outsiderPage.getContent().get(0);
        assertThat(anon).containsEntry("postId", "friends-review")
                .containsEntry("postType", "REVIEW")
                .containsEntry("visibility", "FRIENDS")
                .containsEntry("accessMode", "ANONYMOUS_READ_ONLY")
                .containsEntry("author", null)
                .containsEntry("authorDisplay", "Người dùng ẩn danh")
                .containsEntry("content", "Hidden author review")
                .doesNotContainKeys("authorId", "mediaUrls");
        assertThat(anon.get("permissions")).isEqualTo(Map.of(
                "canViewAuthor", false, "canReact", false, "canComment", false, "canRate", false));

        // Guest also gets ANONYMOUS_READ_ONLY for REVIEW FRIENDS only.
        var guestPage = postService.getPublishedPlacePostProjections("place-p", null, null, true, pageable);
        assertThat(guestPage.getContent()).hasSize(1);
        assertThat(guestPage.getContent().get(0)).containsEntry("accessMode", "ANONYMOUS_READ_ONLY")
                .doesNotContainKeys("authorId", "mediaUrls");

        // Accepted friend gets FULL projection for both REVIEW FRIENDS and SHARE FRIENDS.
        var friendPage = postService.getPublishedPlacePostProjections("place-p", "friend-c", null, true, pageable);
        assertThat(friendPage.getContent()).hasSize(2);
        assertThat(friendPage.getContent().get(0)).containsEntry("accessMode", "FULL")
                .containsEntry("author", Map.of("id", "author-a"));

        // Blocked viewer sees nothing from author-a.
        var blockedPage = postService.getPublishedPlacePostProjections("place-p", "blocked-d", null, true, pageable);
        assertThat(blockedPage.getContent()).isEmpty();
    }
}
