package com.socialapp.post.service;

import com.socialapp.common.enums.Privacy;
import com.socialapp.post.client.FanpageAuthorizationClient;
import com.socialapp.post.client.PostAuthorDisplayNameClient;
import com.socialapp.post.client.UserServiceClient;
import com.socialapp.post.entity.Post;
import com.socialapp.post.repository.PostRepository;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.kafka.core.KafkaTemplate;

import java.time.Instant;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class PlacePostsDisplayNameTest {

    @Mock
    private PostRepository postRepository;

    @Mock
    private KafkaTemplate<String, Object> kafkaTemplate;

    @Mock
    private UserServiceClient userServiceClient;

    @Mock
    private FanpageAuthorizationClient fanpageAuthorizationClient;

    @Mock
    private PostAuthorDisplayNameClient displayNameClient;

    private PostService service() {
        var svc = new PostService(postRepository, kafkaTemplate, userServiceClient, fanpageAuthorizationClient);
        svc.setAuthorDisplayNames(displayNameClient);
        return svc;
    }

    private Post placeReview(String id, String authorId, Privacy privacy) {
        Post p = Post.builder()
                .id(id)
                .authorId(authorId)
                .placeId("place-1")
                .postType("REVIEW")
                .publishStatus("PUBLISHED")
                .privacy(privacy)
                .content("Nice coffee")
                .publishedAt(Instant.now())
                .build();
        return p;
    }

    @Test
    @SuppressWarnings("unchecked")
    void getPublishedPlacePostProjections_enrichesFullPostsAndIsolatesAnonymousReadOnly() {
        Post pub = placeReview("post-pub", "user-pub", Privacy.PUBLIC);
        Post anon = placeReview("post-anon", "user-secret", Privacy.FRIENDS);
        when(postRepository.findByPlaceIdAndPublishStatus(eq("place-1"), eq("PUBLISHED"), any()))
                .thenReturn(new PageImpl<>(List.of(pub, anon)));
        when(postRepository.isUnpublished(any())).thenReturn(false);
        when(displayNameClient.getDisplayNames("user-pub")).thenReturn(Map.of("user-pub", "Minh Anh"));

        var page = service().getPublishedPlacePostProjections("place-1", null, null, true, PageRequest.of(0, 10));

        assertThat(page.getContent()).hasSize(2);
        Map<String, Object> full = page.getContent().get(0);
        assertThat(full.get("accessMode")).isEqualTo("FULL");
        Map<String, Object> author = (Map<String, Object>) full.get("author");
        assertThat(author).containsEntry("id", "user-pub").containsEntry("displayName", "Minh Anh");

        Map<String, Object> anonymous = page.getContent().get(1);
        assertThat(anonymous.get("accessMode")).isEqualTo("ANONYMOUS_READ_ONLY");
        assertThat(anonymous.get("author")).isNull();
        assertThat(anonymous.toString()).doesNotContain("user-secret");
        verify(displayNameClient).getDisplayNames("user-pub");
    }

    @Test
    void getPublishedPlacePostProjections_whenOnlyAnonymous_neverCallsUserService() {
        Post anon = placeReview("post-anon", "user-secret", Privacy.FRIENDS);
        when(postRepository.findByPlaceIdAndPublishStatus(eq("place-1"), eq("PUBLISHED"), any()))
                .thenReturn(new PageImpl<>(List.of(anon)));
        when(postRepository.isUnpublished("post-anon")).thenReturn(false);

        var page = service().getPublishedPlacePostProjections("place-1", null, null, true, PageRequest.of(0, 10));

        assertThat(page.getContent()).hasSize(1);
        verifyNoInteractions(displayNameClient);
    }

    @Test
    @SuppressWarnings("unchecked")
    void getPublishedPlacePostProjections_failsSoftWhenDisplayNameLookupThrows() {
        Post pub = placeReview("post-pub", "user-pub", Privacy.PUBLIC);
        when(postRepository.findByPlaceIdAndPublishStatus(eq("place-1"), eq("PUBLISHED"), any()))
                .thenReturn(new PageImpl<>(List.of(pub)));
        when(postRepository.isUnpublished("post-pub")).thenReturn(false);
        when(displayNameClient.getDisplayNames("user-pub")).thenThrow(new RuntimeException("user-service down"));

        var page = service().getPublishedPlacePostProjections("place-1", null, null, true, PageRequest.of(0, 10));

        assertThat(page.getContent()).hasSize(1);
        Map<String, Object> author = (Map<String, Object>) page.getContent().get(0).get("author");
        assertThat(author).containsEntry("id", "user-pub").doesNotContainKey("displayName");
    }
}
