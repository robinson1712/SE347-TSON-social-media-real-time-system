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

import java.time.Instant;
import java.util.Collections;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * PB-28 unit tests verifying PostService enforces accepted-friendship and
 * bidirectional block rules across author, place, and batch reads.
 */
@ExtendWith(MockitoExtension.class)
class PostRelationshipMatrixTest {

    @Mock
    private PostRepository postRepository;
    @Mock
    private UserServiceClient userServiceClient;
    @Mock
    private FanpageAuthorizationClient fanpageAuthorizationClient;
    @Mock
    private PostRelationshipClient relationships;

    private PostService postService;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        KafkaTemplate<String, Object> kafkaTemplate = mock(KafkaTemplate.class);
        postService = new PostService(postRepository, kafkaTemplate, userServiceClient, fanpageAuthorizationClient);
        ReflectionTestUtils.setField(postService, "typedRelationships", relationships);
    }

    @AfterEach
    void tearDown() {
        CurrentUserContext.clearForTests();
    }

    @Test
    void placeLinkedShareFriendsOnlyVisibleToAcceptedFriendsAcrossAuthorPlaceAndBatch() {
        Post publicShare = existingPost("share-public", "author");
        publicShare.setPrivacy(Privacy.PUBLIC);
        Post friendsShare = existingPost("share-friends", "author");
        friendsShare.setPrivacy(Privacy.FRIENDS);
        Pageable pageable = PageRequest.of(0, 20);

        when(postRepository.isPlaceLinked("share-public")).thenReturn(true);
        when(postRepository.isPlaceLinked("share-friends")).thenReturn(true);
        when(postRepository.findByAuthorId(org.mockito.ArgumentMatchers.eq("author"), org.mockito.ArgumentMatchers.any(org.springframework.data.domain.Pageable.class))).thenReturn(new PageImpl<>(List.of(publicShare, friendsShare)));
        when(postRepository.findByPlaceIdAndPublishStatusAndPostType(org.mockito.ArgumentMatchers.eq("place-1"), org.mockito.ArgumentMatchers.eq("PUBLISHED"), org.mockito.ArgumentMatchers.eq("SHARE"), org.mockito.ArgumentMatchers.any(org.springframework.data.domain.Pageable.class)))
                .thenReturn(new PageImpl<>(List.of(publicShare, friendsShare)));
        when(postRepository.findByIdIn(List.of("share-public", "share-friends")))
                .thenReturn(List.of(publicShare, friendsShare));

        when(relationships.get("author", "follower-or-pending"))
                .thenReturn(new PostRelationshipClient.Relationship(false, false));
        when(relationships.get("author", "accepted-friend"))
                .thenReturn(new PostRelationshipClient.Relationship(false, true));
        when(relationships.get("author", "blocked-user"))
                .thenReturn(new PostRelationshipClient.Relationship(true, false));

        // AC1/AC2/AC4: follower, pending or unfollowed non-friend reads PUBLIC only, never SHARE FRIENDS.
        CurrentUserContext.setForTests("follower-or-pending", List.of("USER"));
        assertThat(postService.getPostsByAuthor("author", pageable).getContent()).containsExactly(publicShare);
        assertThat(postService.getPublishedPostsAtPlace("place-1", "follower-or-pending", "SHARE", pageable).getContent())
                .containsExactly(publicShare);
        assertThat(postService.getVisiblePostsByIds(List.of("share-public", "share-friends"), "follower-or-pending"))
                .containsExactly(publicShare);

        // AC1: accepted friend reads both PUBLIC and SHARE FRIENDS.
        CurrentUserContext.setForTests("accepted-friend", List.of("USER"));
        assertThat(postService.getPostsByAuthor("author", pageable).getContent()).containsExactly(publicShare, friendsShare);
        assertThat(postService.getPublishedPostsAtPlace("place-1", "accepted-friend", "SHARE", pageable).getContent())
                .containsExactly(publicShare, friendsShare);
        assertThat(postService.getVisiblePostsByIds(List.of("share-public", "share-friends"), "accepted-friend"))
                .containsExactly(publicShare, friendsShare);

        // AC3: blocked user sees neither PUBLIC nor SHARE FRIENDS from the author.
        CurrentUserContext.setForTests("blocked-user", List.of("USER"));
        Page<Post> blockedAuthorPage = postService.getPostsByAuthor("author", pageable);
        assertThat(blockedAuthorPage.getContent()).isEmpty();
        assertThat(blockedAuthorPage.getTotalElements()).isZero();
        assertThat(postService.getPublishedPostsAtPlace("place-1", "blocked-user", "SHARE", pageable).getContent()).isEmpty();
        assertThat(postService.getVisiblePostsByIds(List.of("share-public", "share-friends"), "blocked-user")).isEmpty();

        verify(userServiceClient, never()).getFriendIds(any());
    }

    @Test
    void getPostsByAuthor_failsClosedWhenRelationshipLookupThrows() {
        Pageable pageable = PageRequest.of(0, 20);
        CurrentUserContext.setForTests("viewer-1", List.of("USER"));
        when(relationships.get("author", "viewer-1")).thenThrow(new IllegalStateException("user-service unavailable"));

        Page<Post> result = postService.getPostsByAuthor("author", pageable);

        assertThat(result.getContent()).isEmpty();
        assertThat(result.getTotalElements()).isZero();
        verify(postRepository, never()).findByAuthorId(any(), any());
    }

    @Test
    void legacyCustomPostAllowedWhenRelationshipNotBlockedAndPlaceLinkedFailsClosedOnNull() {
        Post legacyCustom = existingPost("legacy-custom", "author");
        legacyCustom.setPrivacy(Privacy.CUSTOM);
        legacyCustom.setCustomAudienceUserIds(List.of("allowed-viewer"));
        Post placePublic = existingPost("place-public", "author");
        placePublic.setPrivacy(Privacy.PUBLIC);

        when(postRepository.findById("legacy-custom")).thenReturn(java.util.Optional.of(legacyCustom));
        when(postRepository.isPlaceLinked("legacy-custom")).thenReturn(false);
        when(postRepository.findById("place-public")).thenReturn(java.util.Optional.of(placePublic));
        when(postRepository.isPlaceLinked("place-public")).thenReturn(true);
        when(relationships.get("author", "allowed-viewer")).thenReturn(null);

        assertThat(postService.getVisiblePost("legacy-custom", "allowed-viewer")).isSameAs(legacyCustom);
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> postService.getVisiblePost("place-public", "allowed-viewer"))
                .isInstanceOf(com.socialapp.common.exception.ResourceNotFoundException.class);
    }

    private static Post existingPost(String id, String authorId) {
        return Post.builder()
                .id(id)
                .authorId(authorId)
                .content("content")
                .mediaUrls(Collections.emptyList())
                .privacy(Privacy.PUBLIC)
                .customAudienceUserIds(Collections.emptyList())
                .taggedUserIds(Collections.emptyList())
                .createdAt(Instant.now())
                .updatedAt(Instant.now())
                .build();
    }
}
