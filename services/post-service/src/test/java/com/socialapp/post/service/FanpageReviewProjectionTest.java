package com.socialapp.post.service;

import com.socialapp.common.enums.Privacy;
import com.socialapp.common.exception.ForbiddenException;
import com.socialapp.common.exception.UnauthorizedException;
import com.socialapp.post.client.FanpageAuthorizationClient;
import com.socialapp.post.client.FanpagePlaceAccessClient;
import com.socialapp.post.client.PostRelationshipClient;
import com.socialapp.post.client.UserServiceClient;
import com.socialapp.post.entity.Post;
import com.socialapp.post.repository.PostRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** PB-31 AC3: only the Official Fanpage of branch X sees the author of a FRIENDS REVIEW at X. */
class FanpageReviewProjectionTest {
    private final PostRepository posts = mock(PostRepository.class);
    private final PostRelationshipClient relationships = mock(PostRelationshipClient.class);
    private final FanpagePlaceAccessClient fanpages = mock(FanpagePlaceAccessClient.class);
    private PostService service;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        service = new PostService(posts, mock(KafkaTemplate.class), mock(UserServiceClient.class), mock(FanpageAuthorizationClient.class));
        ReflectionTestUtils.setField(service, "typedRelationships", relationships);
        ReflectionTestUtils.setField(service, "fanpagePlaceAccess", fanpages);
        Post review = Post.builder().id("review-x").authorId("author").content("Ngon").privacy(Privacy.FRIENDS)
                .postType("REVIEW").placeId("place-x").build();
        Post share = Post.builder().id("share-x").authorId("author").content("Chia sẻ").privacy(Privacy.FRIENDS)
                .postType("SHARE").placeId("place-x").build();
        when(posts.findByPlaceIdAndPublishStatus(any(), any(), any())).thenReturn(new PageImpl<>(List.of(review, share)));
        // Both managers are personal friends of the author: the Fanpage context must ignore that.
        when(relationships.get(anyString(), anyString())).thenReturn(new PostRelationshipClient.Relationship(false, true));
        when(fanpages.get("page-a", "place-x", "manager-a")).thenReturn(new FanpagePlaceAccessClient.PlaceAccess(true, true));
        when(fanpages.get("page-b", "place-x", "manager-b")).thenReturn(new FanpagePlaceAccessClient.PlaceAccess(false, true));
        when(fanpages.get("page-a", "place-x", "intruder")).thenReturn(new FanpagePlaceAccessClient.PlaceAccess(true, false));
    }

    @Test
    void officialFanpageSeesAuthorOtherFanpageGetsStrangerProjection() {
        var asA = read("manager-a", "page-a");
        assertThat(asA).singleElement().satisfies(item -> {
            assertThat(item.get("postId")).isEqualTo("review-x");
            assertThat(item.get("accessMode")).isEqualTo("FULL");
            assertThat(item.get("author")).isEqualTo(Map.of("id", "author"));
            assertThat(item.get("permissions")).isEqualTo(Map.of("canViewAuthor", true, "canReact", false, "canComment", false, "canRate", false));
        });

        var asB = read("manager-b", "page-b");
        assertThat(asB).singleElement().satisfies(item -> {
            assertThat(item.get("accessMode")).isEqualTo("ANONYMOUS_READ_ONLY");
            assertThat(item.get("author")).isNull();
            assertThat(item).doesNotContainKey("authorId");
        });

        // Without the Fanpage context the same person reads with their own friendship.
        assertThat(service.getPublishedPlacePostProjections("place-x", "manager-b", null, true, PageRequest.of(0, 20)).getContent())
                .hasSize(2).allSatisfy(item -> assertThat(item.get("accessMode")).isEqualTo("FULL"));
    }

    @Test
    void fanpageContextRequiresAnAuthenticatedManager() {
        assertThatThrownBy(() -> read(null, "page-a")).isInstanceOf(UnauthorizedException.class);
        assertThatThrownBy(() -> read("intruder", "page-a")).isInstanceOf(ForbiddenException.class);
        when(fanpages.get("page-z", "place-x", "manager-a")).thenThrow(new RuntimeException("fanpage-service down"));
        assertThatThrownBy(() -> read("manager-a", "page-z")).isInstanceOf(ForbiddenException.class);
    }

    private List<Map<String, Object>> read(String viewer, String fanpage) {
        return service.getPublishedPlacePostProjections("place-x", viewer, null, true, PageRequest.of(0, 20), fanpage).getContent();
    }
}
