package com.socialapp.post.service;

import com.socialapp.common.enums.Privacy;
import com.socialapp.post.client.FanpageAuthorizationClient;
import com.socialapp.post.client.PostRelationshipClient;
import com.socialapp.post.client.UserServiceClient;
import com.socialapp.post.entity.Post;
import com.socialapp.post.repository.FanpagePlaceRepository;
import com.socialapp.post.repository.PostRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.test.util.ReflectionTestUtils;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** PB-32 AC4: the Official Fanpage reply is shown with the REVIEW, also to an outsider reading it anonymously. */
class FanpageReplyProjectionTest {
    private final PostRepository posts = mock(PostRepository.class);
    private final PostRelationshipClient relationships = mock(PostRelationshipClient.class);
    private final FanpagePlaceRepository replies = mock(FanpagePlaceRepository.class);
    private PostService service;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        service = new PostService(posts, mock(KafkaTemplate.class), mock(UserServiceClient.class), mock(FanpageAuthorizationClient.class));
        ReflectionTestUtils.setField(service, "typedRelationships", relationships);
        ReflectionTestUtils.setField(service, "fanpagePlaceRepository", replies);
        Post review = Post.builder().id("review-x").authorId("author").content("Ngon").privacy(Privacy.FRIENDS)
                .postType("REVIEW").placeId("place-x").build();
        Post plain = Post.builder().id("review-y").authorId("author").content("Ổn").privacy(Privacy.PUBLIC)
                .postType("REVIEW").placeId("place-x").build();
        when(posts.findByPlaceIdAndPublishStatus(any(), any(), any())).thenReturn(new PageImpl<>(List.of(review, plain)));
        when(relationships.get(anyString(), anyString())).thenReturn(new PostRelationshipClient.Relationship(false, false));
        Instant at = Instant.parse("2026-11-26T00:00:00Z");
        when(replies.repliesFor(any())).thenReturn(Map.of("review-x", Map.of("review_id", "review-x", "place_id", "place-x",
                "fanpage_id", "page-a", "content", "Cảm ơn bạn!", "created_at", Timestamp.from(at), "updated_at", Timestamp.from(at))));
    }

    @Test
    void outsiderSeesOfficialReplyOnAnonymousFriendsReviewWithoutAuthorOrInteraction() {
        var items = service.getPublishedPlacePostProjections("place-x", "stranger", null, true, PageRequest.of(0, 20)).getContent();

        assertThat(items).hasSize(2);
        var anonymous = items.get(0);
        assertThat(anonymous.get("accessMode")).isEqualTo("ANONYMOUS_READ_ONLY");
        assertThat(anonymous).doesNotContainKey("authorId");
        assertThat(anonymous.get("permissions")).isEqualTo(
                Map.of("canViewAuthor", false, "canReact", false, "canComment", false, "canRate", false));
        @SuppressWarnings("unchecked")
        var reply = (Map<String, Object>) anonymous.get("officialReply");
        assertThat(reply).containsEntry("fanpageId", "page-a").containsEntry("content", "Cảm ơn bạn!")
                .doesNotContainKeys("repliedBy", "replied_by", "reviewId", "placeId");

        assertThat(items.get(1)).doesNotContainKey("officialReply");
    }
}
