package com.socialapp.post.service;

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

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** PB-52: post-service decides on every request whether a viewer may read a media file of a Post. */
class MediaAccessPolicyTest {
    private static final String PUBLIC_URL = "/api/media/m-public/content/media.jpg";
    private static final String SHARE_URL = "/api/media/m-share/content/media.jpg";
    private static final String REVIEW_URL = "/api/media/m-review/content/media.jpg";

    private final PostRepository repository = mock(PostRepository.class);
    private final PostRelationshipClient relationships = mock(PostRelationshipClient.class);
    private PostService service;
    private Post friendsShare;

    @BeforeEach
    void setUp() {
        @SuppressWarnings("unchecked")
        KafkaTemplate<String, Object> kafka = mock(KafkaTemplate.class);
        service = new PostService(repository, kafka, mock(UserServiceClient.class), mock(FanpageAuthorizationClient.class));
        ReflectionTestUtils.setField(service, "typedRelationships", relationships);

        Post publicShare = post("public-share", Privacy.PUBLIC, "SHARE", PUBLIC_URL);
        friendsShare = post("friends-share", Privacy.FRIENDS, "SHARE", SHARE_URL);
        Post friendsReview = post("friends-review", Privacy.FRIENDS, "REVIEW", REVIEW_URL);
        when(repository.findOwnedMediaPosts(PUBLIC_URL, "alice")).thenReturn(List.of(publicShare));
        when(repository.findOwnedMediaPosts(SHARE_URL, "alice")).thenReturn(List.of(friendsShare));
        when(repository.findOwnedMediaPosts(REVIEW_URL, "alice")).thenReturn(List.of(friendsReview));
        when(repository.isPlaceLinked(anyString())).thenReturn(true);

        when(relationships.get(anyString(), anyString())).thenReturn(new PostRelationshipClient.Relationship(false, false));
        when(relationships.get("alice", "friend")).thenReturn(new PostRelationshipClient.Relationship(false, true));
        when(relationships.get("alice", "blocked")).thenReturn(new PostRelationshipClient.Relationship(true, false));
    }

    // AC1: knowing the URL is not enough; PUBLIC media is served, SHARE FRIENDS media is not.
    @Test
    void ac1DirectUrlDoesNotBypassPostPrivacy() {
        assertThat(service.canReadMedia(PUBLIC_URL, "alice", "stranger")).isTrue();
        assertThat(service.canReadMedia(PUBLIC_URL, "alice", "")).as("Guest reads PUBLIC media").isTrue();
        assertThat(service.canReadMedia(PUBLIC_URL, "alice", null)).isTrue();

        assertThat(service.canReadMedia(SHARE_URL, "alice", "stranger")).isFalse();
        assertThat(service.canReadMedia(SHARE_URL, "alice", "")).isFalse();
        assertThat(service.canReadMedia(SHARE_URL, "alice", "friend")).isTrue();
        assertThat(service.canReadMedia(SHARE_URL, "alice", "alice")).isTrue();

        // Swapping the owner or the URL never borrows the rights of another Post.
        assertThat(service.canReadMedia(SHARE_URL, "mallory", "stranger")).isFalse();
        assertThat(service.canReadMedia("/api/media/unknown/content/media.jpg", "alice", "stranger")).isFalse();
    }

    // AC3: the anonymous FRIENDS REVIEW carries no media, so its files are refused to Stranger and Guest.
    @Test
    void ac3FriendsReviewMediaFollowsTheReadRight() {
        assertThat(service.canReadMedia(REVIEW_URL, "alice", "stranger")).isFalse();
        assertThat(service.canReadMedia(REVIEW_URL, "alice", "")).isFalse();
        assertThat(service.canReadMedia(REVIEW_URL, "alice", "friend")).isTrue();
    }

    // AC4: after FRIENDS -> PUBLIC the same URL is served as public media.
    @Test
    void ac4MediaFollowsTheCurrentVisibility() {
        assertThat(service.canReadMedia(SHARE_URL, "alice", "stranger")).isFalse();
        friendsShare.setPrivacy(Privacy.PUBLIC);
        assertThat(service.canReadMedia(SHARE_URL, "alice", "stranger")).isTrue();
        assertThat(service.canReadMedia(SHARE_URL, "alice", "")).isTrue();
    }

    // AC5: rights are rechecked on every request; an old URL stops working after Block or unfriend.
    @Test
    void ac5OldUrlLosesAccessWhenTheRelationshipChanges() {
        assertThat(service.canReadMedia(SHARE_URL, "alice", "friend")).isTrue();
        when(relationships.get("alice", "friend")).thenReturn(new PostRelationshipClient.Relationship(false, false));
        assertThat(service.canReadMedia(SHARE_URL, "alice", "friend")).as("after unfriend").isFalse();
        when(relationships.get("alice", "friend")).thenReturn(new PostRelationshipClient.Relationship(true, false));
        assertThat(service.canReadMedia(SHARE_URL, "alice", "friend")).as("after Block").isFalse();
        assertThat(service.canReadMedia(PUBLIC_URL, "alice", "friend")).as("Block hides public media too").isFalse();

        // Public data is not blocked by mistake for everyone else.
        assertThat(service.canReadMedia(PUBLIC_URL, "alice", "stranger")).isTrue();
        assertThat(service.canReadMedia(PUBLIC_URL, "alice", "blocked")).isFalse();
    }

    @Test
    void removedOrPendingPostMediaIsNeverServed() {
        when(repository.isUnpublished("public-share")).thenReturn(true);
        assertThat(service.canReadMedia(PUBLIC_URL, "alice", "stranger")).isFalse();
        assertThat(service.canReadMedia(PUBLIC_URL, "alice", "")).isFalse();
    }

    @Test
    void relationshipFailureFailsClosed() {
        when(relationships.get("alice", "friend")).thenThrow(new RuntimeException("user-service down"));
        assertThat(service.canReadMedia(SHARE_URL, "alice", "friend")).isFalse();
    }

    private static Post post(String id, Privacy privacy, String type, String url) {
        return Post.builder().id(id).authorId("alice").privacy(privacy).postType(type).placeId("place-x")
                .publishStatus("PUBLISHED").mediaUrls(new java.util.ArrayList<>(List.of(url))).build();
    }
}
