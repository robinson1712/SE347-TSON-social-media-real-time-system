package com.socialapp.post.service;

import com.socialapp.common.enums.Privacy;
import com.socialapp.common.event.KafkaTopics;
import com.socialapp.common.event.PostCreatedEvent;
import com.socialapp.common.event.PostTaggedEvent;
import com.socialapp.common.exception.BadRequestException;
import com.socialapp.common.exception.ForbiddenException;
import com.socialapp.common.exception.ResourceNotFoundException;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.post.client.FanpageAuthorizationClient;
import com.socialapp.post.client.UserServiceClient;
import com.socialapp.post.dto.CreatePostRequest;
import com.socialapp.post.dto.ShareRequest;
import com.socialapp.post.dto.UpdatePostRequest;
import com.socialapp.post.entity.Post;
import com.socialapp.post.repository.PostRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.kafka.core.KafkaTemplate;

import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Unit tests for PostService. CurrentUserContext is set/cleared per test via
 * the test-support seam in common-lib (setForTests/clearForTests) rather than
 * going through a real HTTP request and HeaderAuthFilter.
 */
@ExtendWith(MockitoExtension.class)
class PostServiceTest {

    @Mock
    private PostRepository postRepository;
    @Mock
    private UserServiceClient userServiceClient;
    @Mock
    private FanpageAuthorizationClient fanpageAuthorizationClient;

    private KafkaTemplate<String, Object> kafkaTemplate;
    private PostService postService;

    @BeforeEach
    void setUp() {
        kafkaTemplate = mock(KafkaTemplate.class);
        postService = new PostService(postRepository, kafkaTemplate, userServiceClient,
                fanpageAuthorizationClient);
    }

    @AfterEach
    void clearUser() {
        CurrentUserContext.clearForTests();
    }

    @Test
    void typedPublicBatchHidesAuthorFromBlockedViewer() {
        var post = existingPost("typed", "author");
        when(postRepository.findByIdIn(List.of("typed"))).thenReturn(List.of(post));
        var relationships = mock(com.socialapp.post.client.PostRelationshipClient.class);
        org.springframework.test.util.ReflectionTestUtils.setField(postService, "typedRelationships", relationships);
        when(relationships.get("author", "blocked"))
                .thenReturn(new com.socialapp.post.client.PostRelationshipClient.Relationship(true, false));
        assertThat(postService.getVisiblePostsByIds(List.of("typed"), "blocked")).isEmpty();
        when(relationships.get("author", "friend"))
                .thenReturn(new com.socialapp.post.client.PostRelationshipClient.Relationship(false, true));
        assertThat(postService.getVisiblePostsByIds(List.of("typed"), "friend")).containsExactly(post);
    }

    @Test
    void pb63Ac5_getPostsByAuthor_returnsEmptyForBlockedViewer() {
        CurrentUserContext.setForTests("blocked-b", List.of("USER"));
        var relationships = mock(com.socialapp.post.client.PostRelationshipClient.class);
        org.springframework.test.util.ReflectionTestUtils.setField(postService, "typedRelationships", relationships);
        when(relationships.get("author-a", "blocked-b"))
                .thenReturn(new com.socialapp.post.client.PostRelationshipClient.Relationship(true, false));

        Page<Post> result = postService.getPostsByAuthor("author-a", PageRequest.of(0, 20));

        assertThat(result.getContent()).isEmpty();
        assertThat(result.getTotalElements()).isZero();
        verify(postRepository, never()).findByAuthorId(any(), any());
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
        when(postRepository.findByAuthorId("author-a", pageable))
                .thenReturn(new PageImpl<>(List.of(publicShare, friendsReview, friendsShare), pageable, 3));

        var relationships = mock(com.socialapp.post.client.PostRelationshipClient.class);
        org.springframework.test.util.ReflectionTestUtils.setField(postService, "typedRelationships", relationships);
        // Follow-only user B is NOT an accepted friend (friends = false).
        when(relationships.get("author-a", "follower-b"))
                .thenReturn(new com.socialapp.post.client.PostRelationshipClient.Relationship(false, false));
        when(relationships.get("author-a", "friend-c"))
                .thenReturn(new com.socialapp.post.client.PostRelationshipClient.Relationship(false, true));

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

        when(postRepository.findByPlaceIdAndPublishStatus("place-p", "PUBLISHED", pageable))
                .thenReturn(new PageImpl<>(List.of(friendsReview, friendsShare), pageable, 2));

        var relationships = mock(com.socialapp.post.client.PostRelationshipClient.class);
        org.springframework.test.util.ReflectionTestUtils.setField(postService, "typedRelationships", relationships);
        when(relationships.get("author-a", "follower-b"))
                .thenReturn(new com.socialapp.post.client.PostRelationshipClient.Relationship(false, false));
        when(relationships.get("author-a", "friend-c"))
                .thenReturn(new com.socialapp.post.client.PostRelationshipClient.Relationship(false, true));
        when(relationships.get("author-a", "blocked-d"))
                .thenReturn(new com.socialapp.post.client.PostRelationshipClient.Relationship(true, false));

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
        assertThat(anon.get("permissions")).isEqualTo(java.util.Map.of(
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
                .containsEntry("author", java.util.Map.of("id", "author-a"));

        // Blocked viewer sees nothing from author-a.
        var blockedPage = postService.getPublishedPlacePostProjections("place-p", "blocked-d", null, true, pageable);
        assertThat(blockedPage.getContent()).isEmpty();
    }

    @Test
    void closedTypedPlaceDeniesCommentAndReactionAccessEvenForAuthor() {
        var post = existingPost("typed", "author");
        when(postRepository.findById("typed")).thenReturn(Optional.of(post));
        when(postRepository.isInteractionClosed("typed")).thenReturn(true);
        assertThat(postService.commentAccess("typed", "author").accessible()).isFalse();
    }

    private Post existingPost(String id, String authorId) {
        return Post.builder()
                .id(id)
                .authorId(authorId)
                .content("original content")
                .mediaUrls(List.of())
                .privacy(Privacy.PUBLIC)
                .customAudienceUserIds(List.of())
                .taggedUserIds(List.of())
                .commentCount(0)
                .reactionCount(0)
                .build();
    }

    private CreatePostRequest createRequest(String content, Privacy privacy) {
        return new CreatePostRequest(content, null, privacy, null, null, null, null);
    }

    @Test
    void createPost_withContent_savesAndPublishesEvent() {
        CurrentUserContext.setForTests("author-1", List.of("USER"));
        CreatePostRequest request = createRequest("Hello world", Privacy.PUBLIC);
        when(postRepository.save(any(Post.class))).thenAnswer(inv -> inv.getArgument(0));

        Post saved = postService.createPost(request);

        assertThat(saved.getAuthorId()).isEqualTo("author-1");
        assertThat(saved.getContent()).isEqualTo("Hello world");

        ArgumentCaptor<PostCreatedEvent> captor = ArgumentCaptor.forClass(PostCreatedEvent.class);
        verify(kafkaTemplate).send(eq(KafkaTopics.POST_CREATED), eq(saved.getId()), captor.capture());
        assertThat(captor.getValue().authorId()).isEqualTo("author-1");
        assertThat(captor.getValue().privacy()).isEqualTo("PUBLIC");
    }

    @Test
    void createPost_mediaOnlyNoContent_isAllowed() {
        CurrentUserContext.setForTests("author-1", List.of("USER"));
        CreatePostRequest request = new CreatePostRequest(null, List.of("http://img/1.png"), null, null, null, null, null);
        when(postRepository.save(any(Post.class))).thenAnswer(inv -> inv.getArgument(0));

        Post saved = postService.createPost(request);

        assertThat(saved.getMediaUrls()).containsExactly("http://img/1.png");
        // privacy wasn't specified — service must default it to PUBLIC.
        assertThat(saved.getPrivacy()).isEqualTo(Privacy.PUBLIC);
    }

    @Test
    void createPost_noContentAndNoMedia_throwsBadRequest() {
        CurrentUserContext.setForTests("author-1", List.of("USER"));
        CreatePostRequest request = new CreatePostRequest("   ", List.of(), Privacy.PUBLIC, null, null, null, null);

        assertThatThrownBy(() -> postService.createPost(request))
                .isInstanceOf(BadRequestException.class);

        verify(postRepository, never()).save(any());
    }

    @Test
    void createPost_profaneContent_throwsBadRequestAndNeverSaves() {
        CurrentUserContext.setForTests("author-1", List.of("USER"));
        CreatePostRequest request = createRequest("what the fuck is this", Privacy.PUBLIC);

        assertThatThrownBy(() -> postService.createPost(request))
                .isInstanceOf(BadRequestException.class);

        verify(postRepository, never()).save(any());
        verify(kafkaTemplate, never()).send(any(), any(), any());
    }

    @Test
    void createPost_customPrivacyWithEmptyAudience_throwsBadRequestAndNeverSaves() {
        CurrentUserContext.setForTests("author-1", List.of("USER"));
        CreatePostRequest request = new CreatePostRequest("hi", null, Privacy.CUSTOM, null, null, List.of(), null);

        assertThatThrownBy(() -> postService.createPost(request))
                .isInstanceOf(BadRequestException.class);

        verify(postRepository, never()).save(any());
    }

    @Test
    void createPost_customPrivacyWithAudience_savesSuccessfully() {
        CurrentUserContext.setForTests("author-1", List.of("USER"));
        CreatePostRequest request = new CreatePostRequest("hi", null, Privacy.CUSTOM, null, null, List.of("friend-1", "friend-2"), null);
        when(postRepository.save(any(Post.class))).thenAnswer(inv -> inv.getArgument(0));

        Post saved = postService.createPost(request);

        assertThat(saved.getPrivacy()).isEqualTo(Privacy.CUSTOM);
        assertThat(saved.getCustomAudienceUserIds()).containsExactly("friend-1", "friend-2");
    }

    @Test
    void createPost_withTaggedUsers_publishesOneEventPerTaggedUser() {
        CurrentUserContext.setForTests("author-1", List.of("USER"));
        CreatePostRequest request = new CreatePostRequest("hi", null, Privacy.PUBLIC, null, null, null, List.of("tagged-1", "tagged-2"));
        when(postRepository.save(any(Post.class))).thenAnswer(inv -> inv.getArgument(0));

        Post saved = postService.createPost(request);

        assertThat(saved.getTaggedUserIds()).containsExactly("tagged-1", "tagged-2");
        ArgumentCaptor<PostTaggedEvent> captor = ArgumentCaptor.forClass(PostTaggedEvent.class);
        verify(kafkaTemplate, times(2)).send(eq(KafkaTopics.POST_TAGGED), any(), captor.capture());
        assertThat(captor.getAllValues()).extracting(PostTaggedEvent::taggedUserId).containsExactlyInAnyOrder("tagged-1", "tagged-2");
    }

    @Test
    void createPost_groupTarget_isRejectedBecauseGroupsAreNotInP0() {
        CurrentUserContext.setForTests("member-1", List.of("USER"));

        assertThatThrownBy(() -> postService.createPost(new CreatePostRequest("group post", null, Privacy.PUBLIC,
                "group-1", null, null, null))).isInstanceOf(BadRequestException.class);

        verify(postRepository, never()).save(any());
        verify(kafkaTemplate, never()).send(any(), any(), any());
    }

    @Test
    void getVisiblePost_legacyGroupPost_onlyAuthorCanStillRead() {
        Post legacy = existingPost("legacy-group", "author-1");
        legacy.setGroupId("group-1");
        when(postRepository.findById("legacy-group")).thenReturn(Optional.of(legacy));

        assertThat(postService.getVisiblePost("legacy-group", "author-1")).isSameAs(legacy);
        assertThatThrownBy(() -> postService.getVisiblePost("legacy-group", "member-1"))
                .isInstanceOf(ResourceNotFoundException.class);
        assertThatThrownBy(() -> postService.getVisiblePost("legacy-group", null))
                .isInstanceOf(ResourceNotFoundException.class);
        assertThat(postService.commentAccess("legacy-group", "member-1").accessible()).isFalse();
    }

    @Test
    void getVisiblePost_legacyReelShare_remainsReadableUnderNormalPrivacy() {
        Post legacy = existingPost("legacy-reel-share", "author-1");
        legacy.setSharedReelId("reel-1");
        when(postRepository.findById("legacy-reel-share")).thenReturn(Optional.of(legacy));

        assertThat(postService.getVisiblePost("legacy-reel-share", "viewer-1")).isSameAs(legacy);
    }

    @Test
    void createPost_pageEditor_isAuthorized() {
        CurrentUserContext.setForTests("editor-1", List.of("USER"));
        when(fanpageAuthorizationClient.canManagePosts("page-1", "editor-1")).thenReturn(true);
        when(postRepository.save(any(Post.class))).thenAnswer(inv -> inv.getArgument(0));

        Post saved = postService.createPost(new CreatePostRequest("page post", null, Privacy.PUBLIC,
                null, "page-1", null, null));

        assertThat(saved.getPageId()).isEqualTo("page-1");
        verify(kafkaTemplate).send(eq(KafkaTopics.POST_CREATED), eq(saved.getId()), any(PostCreatedEvent.class));
    }

    @Test
    void createPost_removedPageManager_isRejectedBeforePostOrEvent() {
        CurrentUserContext.setForTests("removed-manager", List.of("USER"));
        when(fanpageAuthorizationClient.canManagePosts("page-1", "removed-manager")).thenReturn(false);

        assertThatThrownBy(() -> postService.createPost(new CreatePostRequest("page post", null, Privacy.PUBLIC,
                null, "page-1", null, null))).isInstanceOf(ForbiddenException.class);

        verify(postRepository, never()).save(any());
        verify(kafkaTemplate, never()).send(any(), any(), any());
    }

    @Test
    void createPost_targetingGroupAndPage_isRejectedBeforeAuthorizationOrSideEffects() {
        CurrentUserContext.setForTests("author-1", List.of("USER"));

        assertThatThrownBy(() -> postService.createPost(new CreatePostRequest("invalid", null, Privacy.PUBLIC,
                "group-1", "page-1", null, null))).isInstanceOf(BadRequestException.class);

        verify(fanpageAuthorizationClient, never()).canManagePosts(any(), any());
        verify(postRepository, never()).save(any());
        verify(kafkaTemplate, never()).send(any(), any(), any());
    }

    @Test
    void updatePost_editingInProfanity_throwsBadRequestAndNeverSaves() {
        CurrentUserContext.setForTests("author-1", List.of("USER"));
        when(postRepository.findById("post-1")).thenReturn(Optional.of(existingPost("post-1", "author-1")));

        assertThatThrownBy(() -> postService.updatePost("post-1", new UpdatePostRequest("you bitch", null, null, null, null)))
                .isInstanceOf(BadRequestException.class);

        verify(postRepository, never()).save(any());
    }

    @Test
    void updatePost_settingCustomPrivacyWithoutAudience_throwsBadRequest() {
        CurrentUserContext.setForTests("author-1", List.of("USER"));
        when(postRepository.findById("post-1")).thenReturn(Optional.of(existingPost("post-1", "author-1")));

        assertThatThrownBy(() -> postService.updatePost("post-1", new UpdatePostRequest(null, null, Privacy.CUSTOM, null, null)))
                .isInstanceOf(BadRequestException.class);

        verify(postRepository, never()).save(any());
    }

    @Test
    void updatePost_addingNewTags_onlyNotifiesNewlyAddedOnes() {
        CurrentUserContext.setForTests("author-1", List.of("USER"));
        Post post = existingPost("post-1", "author-1");
        post.setTaggedUserIds(List.of("already-tagged"));
        when(postRepository.findById("post-1")).thenReturn(Optional.of(post));
        when(postRepository.save(any(Post.class))).thenAnswer(inv -> inv.getArgument(0));

        postService.updatePost("post-1", new UpdatePostRequest(null, null, null, null, List.of("already-tagged", "new-tag")));

        ArgumentCaptor<PostTaggedEvent> captor = ArgumentCaptor.forClass(PostTaggedEvent.class);
        verify(kafkaTemplate, times(1)).send(eq(KafkaTopics.POST_TAGGED), any(), captor.capture());
        assertThat(captor.getValue().taggedUserId()).isEqualTo("new-tag");
    }

    @Test
    void removeForModeration_existingPost_deletesIt() {
        Post post = existingPost("post-1", "author-1");
        when(postRepository.findById("post-1")).thenReturn(Optional.of(post));

        postService.removeForModeration("post-1");

        verify(postRepository).delete(post);
    }

    @Test
    void removeForModeration_missingPost_isNoOp() {
        when(postRepository.findById("missing")).thenReturn(Optional.empty());

        postService.removeForModeration("missing");

        verify(postRepository, never()).delete(any(Post.class));
    }

    @Test
    void getPost_found_returnsIt() {
        when(postRepository.findById("post-1")).thenReturn(Optional.of(existingPost("post-1", "author-1")));

        Post found = postService.getPost("post-1");

        assertThat(found.getId()).isEqualTo("post-1");
    }

    @Test
    void getPost_missing_throwsResourceNotFound() {
        when(postRepository.findById("missing")).thenReturn(Optional.empty());

        assertThatThrownBy(() -> postService.getPost("missing"))
                .isInstanceOf(ResourceNotFoundException.class);
    }

    @Test
    void getVisiblePost_privateContentIsHiddenFromOtherViewers() {
        Post privatePost = existingPost("private-1", "author-1");
        privatePost.setPrivacy(Privacy.PRIVATE);
        when(postRepository.findById("private-1")).thenReturn(Optional.of(privatePost));

        assertThatThrownBy(() -> postService.getVisiblePost("private-1", "viewer-1"))
                .isInstanceOf(ResourceNotFoundException.class);
    }

    @Test
    void getVisiblePost_ownerAndPublicViewerCanRead() {
        Post post = existingPost("post-1", "author-1");
        when(postRepository.findById("post-1")).thenReturn(Optional.of(post));

        assertThat(postService.getVisiblePost("post-1", "viewer-1")).isSameAs(post);
    }

    @Test
    void getVisiblePostsByIdsFiltersPrivateItemsFromBatch() {
        Post publicPost = existingPost("public-1", "author-1");
        Post privatePost = existingPost("private-1", "author-1");
        privatePost.setPrivacy(Privacy.PRIVATE);
        when(postRepository.findByIdIn(List.of("public-1", "private-1")))
                .thenReturn(List.of(publicPost, privatePost));

        List<Post> result = postService.getVisiblePostsByIds(List.of("public-1", "private-1"), "viewer-1");

        assertThat(result).containsExactly(publicPost);
    }

    @Test
    void updatePost_byAuthor_updatesFields() {
        CurrentUserContext.setForTests("author-1", List.of("USER"));
        Post post = existingPost("post-1", "author-1");
        when(postRepository.findById("post-1")).thenReturn(Optional.of(post));
        when(postRepository.save(any(Post.class))).thenAnswer(inv -> inv.getArgument(0));

        Post updated = postService.updatePost("post-1", new UpdatePostRequest("edited content", null, null, null, null));

        assertThat(updated.getContent()).isEqualTo("edited content");
        assertThat(updated.getUpdatedAt()).isNotNull();
    }

    @Test
    void updatePost_byNonAuthor_throwsForbidden() {
        CurrentUserContext.setForTests("someone-else", List.of("USER"));
        when(postRepository.findById("post-1")).thenReturn(Optional.of(existingPost("post-1", "author-1")));

        assertThatThrownBy(() -> postService.updatePost("post-1", new UpdatePostRequest("hacked", null, null, null, null)))
                .isInstanceOf(ForbiddenException.class);

        verify(postRepository, never()).save(any());
    }

    @Test
    void updatePost_ownerMustUseTypedPatchWhenStoredPostHasType() {
        CurrentUserContext.setForTests("author-1", List.of("USER"));
        Post post = existingPost("post-1", "author-1");
        String originalContent = post.getContent();
        when(postRepository.findById("post-1")).thenReturn(Optional.of(post));
        when(postRepository.isPlaceLinked("post-1")).thenReturn(true);

        assertThatThrownBy(() -> postService.updatePost("post-1", new UpdatePostRequest("edited", null, null, null, null)))
                .isInstanceOf(PostPayloadFailure.class);
        assertThat(post.getContent()).isEqualTo(originalContent);
        verify(postRepository, never()).save(any());
    }

    @Test
    void deletePost_byAuthor_deletes() {
        CurrentUserContext.setForTests("author-1", List.of("USER"));
        Post post = existingPost("post-1", "author-1");
        when(postRepository.findById("post-1")).thenReturn(Optional.of(post));

        postService.deletePost("post-1");

        verify(postRepository).delete(post);
    }

    @Test
    void deletePost_byNonAuthor_throwsForbiddenAndNeverDeletes() {
        CurrentUserContext.setForTests("someone-else", List.of("USER"));
        when(postRepository.findById("post-1")).thenReturn(Optional.of(existingPost("post-1", "author-1")));

        assertThatThrownBy(() -> postService.deletePost("post-1"))
                .isInstanceOf(ForbiddenException.class);

        verify(postRepository, never()).delete(any(Post.class));
    }

    @Test
    void incrementCommentCount_existingPost_incrementsAndSaves() {
        Post post = existingPost("post-1", "author-1");
        post.setCommentCount(2);
        when(postRepository.findById("post-1")).thenReturn(Optional.of(post));

        postService.incrementCommentCount("post-1");

        assertThat(post.getCommentCount()).isEqualTo(3);
        verify(postRepository).save(post);
    }

    @Test
    void incrementCommentCount_missingPost_isNoOp() {
        when(postRepository.findById("missing")).thenReturn(Optional.empty());

        postService.incrementCommentCount("missing");

        verify(postRepository, never()).save(any());
    }

    @Test
    void applyReactionDelta_added_incrementsCount() {
        Post post = existingPost("post-1", "author-1");
        post.setReactionCount(4);
        when(postRepository.findById("post-1")).thenReturn(Optional.of(post));

        postService.applyReactionDelta("post-1", false);

        assertThat(post.getReactionCount()).isEqualTo(5);
    }

    @Test
    void applyReactionDelta_removed_decrementsCount() {
        Post post = existingPost("post-1", "author-1");
        post.setReactionCount(4);
        when(postRepository.findById("post-1")).thenReturn(Optional.of(post));

        postService.applyReactionDelta("post-1", true);

        assertThat(post.getReactionCount()).isEqualTo(3);
    }

    @Test
    void applyReactionDelta_removedAtZero_clampsAtZeroInsteadOfGoingNegative() {
        Post post = existingPost("post-1", "author-1");
        post.setReactionCount(0);
        when(postRepository.findById("post-1")).thenReturn(Optional.of(post));

        postService.applyReactionDelta("post-1", true);

        assertThat(post.getReactionCount()).isZero();
    }

    @Test
    void pinPost_byAuthor_setsPinnedTrue() {
        CurrentUserContext.setForTests("author-1", List.of("USER"));
        Post post = existingPost("post-1", "author-1");
        when(postRepository.findById("post-1")).thenReturn(Optional.of(post));
        when(postRepository.save(any(Post.class))).thenAnswer(inv -> inv.getArgument(0));

        Post pinned = postService.pinPost("post-1");

        assertThat(pinned.isPinned()).isTrue();
        assertThat(pinned.getUpdatedAt()).isNotNull();
    }

    @Test
    void pinPost_byNonAuthor_throwsForbiddenAndNeverSaves() {
        CurrentUserContext.setForTests("someone-else", List.of("USER"));
        when(postRepository.findById("post-1")).thenReturn(Optional.of(existingPost("post-1", "author-1")));

        assertThatThrownBy(() -> postService.pinPost("post-1"))
                .isInstanceOf(ForbiddenException.class);

        verify(postRepository, never()).save(any());
    }

    @Test
    void unpinPost_byAuthor_setsPinnedFalse() {
        CurrentUserContext.setForTests("author-1", List.of("USER"));
        Post post = existingPost("post-1", "author-1");
        post.setPinned(true);
        when(postRepository.findById("post-1")).thenReturn(Optional.of(post));
        when(postRepository.save(any(Post.class))).thenAnswer(inv -> inv.getArgument(0));

        Post unpinned = postService.unpinPost("post-1");

        assertThat(unpinned.isPinned()).isFalse();
    }

    @Test
    void unpinPost_byNonAuthor_throwsForbiddenAndNeverSaves() {
        CurrentUserContext.setForTests("someone-else", List.of("USER"));
        Post post = existingPost("post-1", "author-1");
        post.setPinned(true);
        when(postRepository.findById("post-1")).thenReturn(Optional.of(post));

        assertThatThrownBy(() -> postService.unpinPost("post-1"))
                .isInstanceOf(ForbiddenException.class);

        verify(postRepository, never()).save(any());
    }

    @Test
    void getPostsByAuthor_delegatesToRepositoryWithGivenPageable() {
        Pageable pageable = PageRequest.of(0, 20);
        Post post = existingPost("post-1", "author-1");
        Page<Post> page = new PageImpl<>(List.of(post));
        when(postRepository.findByAuthorId("author-1", pageable)).thenReturn(page);

        Page<Post> result = postService.getPostsByAuthor("author-1", pageable);

        assertThat(result.getContent()).containsExactly(post);
    }

    // ---------- privacy enforcement ----------

    @Test
    void getPostsByAuthor_privatePost_hiddenFromNonAuthor() {
        CurrentUserContext.setForTests("stranger", List.of("USER"));
        Pageable pageable = PageRequest.of(0, 20);
        Post privatePost = existingPost("post-1", "author-1");
        privatePost.setPrivacy(Privacy.PRIVATE);
        when(postRepository.findByAuthorId("author-1", pageable)).thenReturn(new PageImpl<>(List.of(privatePost)));

        Page<Post> result = postService.getPostsByAuthor("author-1", pageable);

        assertThat(result.getContent()).isEmpty();
    }

    @Test
    void getPostsByAuthor_privatePost_visibleToAuthor() {
        CurrentUserContext.setForTests("author-1", List.of("USER"));
        Pageable pageable = PageRequest.of(0, 20);
        Post privatePost = existingPost("post-1", "author-1");
        privatePost.setPrivacy(Privacy.PRIVATE);
        when(postRepository.findByAuthorId("author-1", pageable)).thenReturn(new PageImpl<>(List.of(privatePost)));

        Page<Post> result = postService.getPostsByAuthor("author-1", pageable);

        assertThat(result.getContent()).containsExactly(privatePost);
    }

    @Test
    void getPostsByAuthor_friendsOnlyPost_visibleToFriend() {
        CurrentUserContext.setForTests("friend-1", List.of("USER"));
        Pageable pageable = PageRequest.of(0, 20);
        Post friendsPost = existingPost("post-1", "author-1");
        friendsPost.setPrivacy(Privacy.FRIENDS);
        when(postRepository.findByAuthorId("author-1", pageable)).thenReturn(new PageImpl<>(List.of(friendsPost)));
        when(userServiceClient.getFriendIds("author-1")).thenReturn(List.of("friend-1", "friend-2"));

        Page<Post> result = postService.getPostsByAuthor("author-1", pageable);

        assertThat(result.getContent()).containsExactly(friendsPost);
    }

    @Test
    void getPostsByAuthor_friendsOnlyPost_hiddenFromNonFriend() {
        CurrentUserContext.setForTests("stranger", List.of("USER"));
        Pageable pageable = PageRequest.of(0, 20);
        Post friendsPost = existingPost("post-1", "author-1");
        friendsPost.setPrivacy(Privacy.FRIENDS);
        when(postRepository.findByAuthorId("author-1", pageable)).thenReturn(new PageImpl<>(List.of(friendsPost)));
        when(userServiceClient.getFriendIds("author-1")).thenReturn(List.of("friend-1"));

        Page<Post> result = postService.getPostsByAuthor("author-1", pageable);

        assertThat(result.getContent()).isEmpty();
    }

    @Test
    void getPostsByAuthor_customAudiencePost_visibleOnlyToListedUsers() {
        Pageable pageable = PageRequest.of(0, 20);
        Post customPost = existingPost("post-1", "author-1");
        customPost.setPrivacy(Privacy.CUSTOM);
        customPost.setCustomAudienceUserIds(List.of("invited-1"));
        when(postRepository.findByAuthorId("author-1", pageable)).thenReturn(new PageImpl<>(List.of(customPost)));

        CurrentUserContext.setForTests("invited-1", List.of("USER"));
        assertThat(postService.getPostsByAuthor("author-1", pageable).getContent()).containsExactly(customPost);

        CurrentUserContext.setForTests("not-invited", List.of("USER"));
        assertThat(postService.getPostsByAuthor("author-1", pageable).getContent()).isEmpty();
    }

    @Test
    void getPostsByAuthor_publicPost_visibleToUnauthenticatedViewer() {
        Pageable pageable = PageRequest.of(0, 20);
        Post publicPost = existingPost("post-1", "author-1");
        when(postRepository.findByAuthorId("author-1", pageable)).thenReturn(new PageImpl<>(List.of(publicPost)));

        Page<Post> result = postService.getPostsByAuthor("author-1", pageable);

        assertThat(result.getContent()).containsExactly(publicPost);
    }

    // ---------- sharePost ----------

    @Test
    void sharePost_publicPost_savesShareAndIncrementsShareCountAndPublishesEvent() {
        CurrentUserContext.setForTests("sharer-1", List.of("USER"));
        Post original = existingPost("post-1", "author-1");
        when(postRepository.findById("post-1")).thenReturn(Optional.of(original));
        when(postRepository.save(any(Post.class))).thenAnswer(inv -> inv.getArgument(0));

        Post shared = postService.sharePost("post-1", new ShareRequest("check this out", Privacy.PUBLIC));

        assertThat(shared.getAuthorId()).isEqualTo("sharer-1");
        assertThat(shared.getSharedPostId()).isEqualTo("post-1");
        assertThat(shared.getContent()).isEqualTo("check this out");
        assertThat(original.getShareCount()).isEqualTo(1);

        ArgumentCaptor<PostCreatedEvent> captor = ArgumentCaptor.forClass(PostCreatedEvent.class);
        verify(kafkaTemplate).send(eq(KafkaTopics.POST_CREATED), eq(shared.getId()), captor.capture());
        assertThat(captor.getValue().authorId()).isEqualTo("sharer-1");
    }

    @Test
    void sharePost_privatePostByOtherUser_throwsForbiddenAndNeverSaves() {
        CurrentUserContext.setForTests("stranger", List.of("USER"));
        Post original = existingPost("post-1", "author-1");
        original.setPrivacy(Privacy.PRIVATE);
        when(postRepository.findById("post-1")).thenReturn(Optional.of(original));

        assertThatThrownBy(() -> postService.sharePost("post-1", new ShareRequest(null, Privacy.PUBLIC)))
                .isInstanceOf(ForbiddenException.class);

        verify(postRepository, never()).save(any());
        verify(kafkaTemplate, never()).send(any(), any(), any());
    }

    @Test
    void sharePost_missingOriginal_throwsResourceNotFound() {
        when(postRepository.findById("missing")).thenReturn(Optional.empty());

        assertThatThrownBy(() -> postService.sharePost("missing", new ShareRequest(null, Privacy.PUBLIC)))
                .isInstanceOf(ResourceNotFoundException.class);
    }

    @Test
    void sharePost_profaneComment_throwsBadRequestAndNeverSaves() {
        CurrentUserContext.setForTests("sharer-1", List.of("USER"));
        when(postRepository.findById("post-1")).thenReturn(Optional.of(existingPost("post-1", "author-1")));

        assertThatThrownBy(() -> postService.sharePost("post-1", new ShareRequest("you bitch", Privacy.PUBLIC)))
                .isInstanceOf(BadRequestException.class);

        verify(postRepository, never()).save(any());
    }

    // ---------- searchPublicPosts ----------

    @Test
    void searchPublicPosts_excludesPrivateGroupContentEvenForAnAuthenticatedMember() {
        CurrentUserContext.setForTests("member", List.of("USER"));
        Pageable pageable = PageRequest.of(0, 20);
        Post publicPost = existingPost("public", "author");
        Post privateGroupPost = existingPost("group-post", "author");
        privateGroupPost.setGroupId("private-group");
        when(postRepository.findByContentContainingIgnoreCaseAndPrivacy("hello", Privacy.PUBLIC, pageable))
                .thenReturn(new PageImpl<>(List.of(publicPost, privateGroupPost)));

        assertThat(postService.searchPublicPosts("hello", pageable).getContent()).containsExactly(publicPost);
    }

    @Test
    void searchPublicPosts_matchingQuery_delegatesToRepositoryWithPublicPrivacy() {
        Pageable pageable = PageRequest.of(0, 20);
        Post post = existingPost("post-1", "author-1");
        when(postRepository.findByContentContainingIgnoreCaseAndPrivacy("hello", Privacy.PUBLIC, pageable))
                .thenReturn(new PageImpl<>(List.of(post)));

        Page<Post> result = postService.searchPublicPosts("hello", pageable);

        assertThat(result.getContent()).containsExactly(post);
    }

    @Test
    void searchPublicPosts_blankQuery_throwsBadRequest() {
        Pageable pageable = PageRequest.of(0, 20);

        assertThatThrownBy(() -> postService.searchPublicPosts("   ", pageable))
                .isInstanceOf(BadRequestException.class);
    }

    @Test
    void sharePost_noPrivacySpecified_defaultsToPublic() {
        CurrentUserContext.setForTests("sharer-1", List.of("USER"));
        when(postRepository.findById("post-1")).thenReturn(Optional.of(existingPost("post-1", "author-1")));
        when(postRepository.save(any(Post.class))).thenAnswer(inv -> inv.getArgument(0));

        Post shared = postService.sharePost("post-1", new ShareRequest(null, null));

        assertThat(shared.getPrivacy()).isEqualTo(Privacy.PUBLIC);
    }

    @Test
    void mediaAccessFollowsCurrentPostPrivacyAndOwnerBinding() {
        var post=Post.builder().authorId("alice").privacy(Privacy.FRIENDS).build();
        when(postRepository.findOwnedMediaPosts("/api/media/x/content/x.png","alice")).thenReturn(List.of(post));
        when(userServiceClient.getFriendIds("alice")).thenReturn(List.of("friend"));
        assertThat(authenticatedMediaRead("friend")).isTrue();
        assertThat(authenticatedMediaRead("stranger")).isFalse();
        post.setPrivacy(Privacy.PRIVATE);
        assertThat(authenticatedMediaRead("friend")).isFalse();
        assertThat(authenticatedMediaRead("alice")).isTrue();
        assertThat(postService.canReadMedia("/api/media/x/content/x.png","mallory","stranger")).isFalse();
    }
    private boolean authenticatedMediaRead(String viewer) {
        return postService.canReadMedia("/api/media/x/content/x.png","alice",viewer);
    }

}
