package com.socialapp.post.service;

import com.socialapp.common.enums.Privacy;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.common.exception.ForbiddenException;
import com.socialapp.post.client.FanpageAuthorizationClient;
import com.socialapp.post.client.FanpagePlaceAccessClient;
import com.socialapp.post.client.PostRelationshipClient;
import com.socialapp.post.client.UserServiceClient;
import com.socialapp.post.entity.Post;
import com.socialapp.post.repository.PostRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.Instant;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** PB-27: a FRIENDS REVIEW is anonymous and read-only for outsiders, and never leaks through other lists. */
class FriendsReviewAnonymityTest {
    private static final Pageable PAGE = PageRequest.of(0, 20);

    private final PostRepository repository = mock(PostRepository.class);
    private final PostRelationshipClient relationships = mock(PostRelationshipClient.class);
    private final FanpagePlaceAccessClient fanpages = mock(FanpagePlaceAccessClient.class);
    private PostService service;
    private Post friendsReview;
    private Post friendsShare;
    private Post publicReview;

    @BeforeEach
    void setUp() {
        @SuppressWarnings("unchecked")
        KafkaTemplate<String, Object> kafka = mock(KafkaTemplate.class);
        service = new PostService(repository, kafka, mock(UserServiceClient.class), mock(FanpageAuthorizationClient.class));
        ReflectionTestUtils.setField(service, "typedRelationships", relationships);
        ReflectionTestUtils.setField(service, "fanpagePlaceAccess", fanpages);

        friendsReview = post("friends-review", Privacy.FRIENDS, "REVIEW", "Yên tĩnh, hợp học bài");
        friendsReview.setMediaUrls(List.of("/api/media/m1/content/media.jpg"));
        friendsShare = post("friends-share", Privacy.FRIENDS, "SHARE", "Chỉ bạn bè");
        publicReview = post("public-review", Privacy.PUBLIC, "REVIEW", "Công khai");
        when(repository.findByPlaceIdAndPublishStatus(org.mockito.ArgumentMatchers.eq("place-x"), org.mockito.ArgumentMatchers.eq("PUBLISHED"), org.mockito.ArgumentMatchers.any(org.springframework.data.domain.Pageable.class)))
                .thenReturn(new PageImpl<>(List.of(friendsReview, friendsShare, publicReview), PAGE, 3));

        when(relationships.get(anyString(), anyString())).thenReturn(new PostRelationshipClient.Relationship(false, false));
        when(relationships.get("author", "friend")).thenReturn(new PostRelationshipClient.Relationship(false, true));
        when(fanpages.get(anyString(), anyString(), anyString()))
                .thenReturn(new FanpagePlaceAccessClient.PlaceAccess(false, false));
        when(fanpages.get("fanpage-b", "place-x", "manager-b"))
                .thenReturn(new FanpagePlaceAccessClient.PlaceAccess(false, true));
        when(fanpages.get("fanpage-a", "place-x", "manager-a"))
                .thenReturn(new FanpagePlaceAccessClient.PlaceAccess(true, true));
    }

    @AfterEach
    void clear() {
        CurrentUserContext.clearForTests();
    }

    // AC1: Stranger and Guest read the FRIENDS REVIEW anonymously; nothing identifies the author.
    @Test
    void ac1StrangerAndGuestGetAnonymousReadOnlyProjection() {
        for (String viewer : new String[]{"stranger", null}) {
            var items = service.getPublishedPlacePostProjections("place-x", viewer, null, true, PAGE).getContent();
            var anonymous = byId(items, "friends-review");
            assertThat(anonymous).containsEntry("accessMode", "ANONYMOUS_READ_ONLY")
                    .containsEntry("author", null)
                    .containsEntry("authorDisplay", "Người dùng ẩn danh")
                    .containsEntry("content", "Yên tĩnh, hợp học bài")
                    .doesNotContainKeys("authorId", "id", "mediaUrls", "publishedAt");
            assertThat(anonymous.toString()).doesNotContain("author-profile").doesNotContain("\"author\"=author");
            assertThat(anonymous.get("permissions")).isEqualTo(Map.of(
                    "canViewAuthor", false, "canReact", false, "canComment", false, "canRate", false));
            assertThat(items).extracting(item -> item.get("postId")).doesNotContain("friends-share");
        }
    }

    // AC1: react/comment are refused because the internal access check marks the post inaccessible.
    @Test
    void ac1InteractionAccessIsDeniedForOutsiders() {
        when(repository.findById("friends-review")).thenReturn(java.util.Optional.of(friendsReview));
        var stranger = service.commentAccess("friends-review", "stranger");
        assertThat(stranger.exists()).isTrue();
        assertThat(stranger.accessible()).isFalse();
        var guest = service.commentAccess("friends-review", "");
        assertThat(guest.accessible()).isFalse();
        assertThat(service.commentAccess("friends-review", "friend").accessible()).isTrue();
    }

    // AC2: no FRIENDS REVIEW through Feed hydration (batch), the author's Profile or Search.
    @Test
    void ac2FriendsReviewNeverLeaksThroughFeedProfileOrSearch() {
        when(repository.findByIdIn(List.of("friends-review", "public-review")))
                .thenReturn(List.of(friendsReview, publicReview));
        assertThat(service.getVisiblePostsByIds(List.of("friends-review", "public-review"), "stranger"))
                .extracting(Post::getId).containsExactly("public-review");

        when(repository.findByAuthorId(org.mockito.ArgumentMatchers.eq("author"), org.mockito.ArgumentMatchers.any(org.springframework.data.domain.Pageable.class)))
                .thenReturn(new PageImpl<>(List.of(friendsReview, friendsShare, publicReview), PAGE, 3));
        CurrentUserContext.setForTests("stranger", List.of("USER"));
        assertThat(service.getPostsByAuthor("author", PAGE).getContent())
                .extracting(Post::getId).containsExactly("public-review");

        when(repository.findByContentContainingIgnoreCaseAndPrivacy(eq("hợp"), eq(Privacy.PUBLIC), any()))
                .thenReturn(new PageImpl<>(List.of(publicReview), PAGE, 1));
        assertThat(service.searchPublicPosts("hợp", PAGE).getContent())
                .extracting(Post::getId).containsExactly("public-review");
        verify(repository).findByContentContainingIgnoreCaseAndPrivacy(eq("hợp"), eq(Privacy.PUBLIC), any());
    }

    // AC3: only the Official Fanpage of THIS Place sees the author; another Fanpage reads like a Stranger.
    @Test
    void ac3OnlyTheOfficialFanpageOfThePlaceSeesTheAuthor() {
        var asA = service.getPublishedPlacePostProjections("place-x", "manager-a", null, true, PAGE, "fanpage-a")
                .getContent();
        assertThat(byId(asA, "friends-review")).containsEntry("accessMode", "FULL")
                .containsEntry("author", Map.of("id", "author"));
        // A Fanpage never rates and never reads SHARE FRIENDS through its Fanpage context.
        assertThat(asA).allSatisfy(item -> assertThat(((Map<?, ?>) item.get("permissions")).get("canRate")).isEqualTo(false));
        assertThat(asA).extracting(item -> item.get("postId")).doesNotContain("friends-share");

        var asB = service.getPublishedPlacePostProjections("place-x", "manager-b", null, true, PAGE, "fanpage-b")
                .getContent();
        assertThat(byId(asB, "friends-review")).containsEntry("accessMode", "ANONYMOUS_READ_ONLY")
                .containsEntry("author", null).doesNotContainKeys("authorId", "mediaUrls");

        // A non-manager borrowing fanpage-a's id is refused and learns nothing.
        assertThatThrownBy(() -> service.getPublishedPlacePostProjections(
                "place-x", "impostor", null, true, PAGE, "fanpage-a")).isInstanceOf(ForbiddenException.class);
    }

    @Test
    void ac3FanpageServiceFailureFailsClosed() {
        when(fanpages.get("fanpage-a", "place-x", "manager-a")).thenThrow(new RuntimeException("down"));
        assertThatThrownBy(() -> service.getPublishedPlacePostProjections(
                "place-x", "manager-a", null, true, PAGE, "fanpage-a")).isInstanceOf(ForbiddenException.class);
    }

    private static Map<String, Object> byId(List<Map<String, Object>> items, String id) {
        return items.stream().filter(item -> id.equals(item.get("postId"))).findFirst().orElseThrow();
    }

    private static Post post(String id, Privacy privacy, String type, String content) {
        return Post.builder().id(id).authorId("author").content(content).privacy(privacy).postType(type)
                .placeId("place-x").publishStatus("PUBLISHED").publishedAt(Instant.parse("2026-11-20T00:00:00Z"))
                .build();
    }
}
