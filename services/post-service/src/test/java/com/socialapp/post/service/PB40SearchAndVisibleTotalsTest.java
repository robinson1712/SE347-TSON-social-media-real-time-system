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
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * PB-40 (PB40-01, PB40-02): post search and post lists must not reveal, through results or
 * totals, posts that a Block or FRIENDS/PRIVATE privacy hides from the viewer. Both cases fail
 * on main before the fix (search ignored the viewer; totals came from the unfiltered query).
 */
class PB40SearchAndVisibleTotalsTest {

    private final PostRepository posts = mock(PostRepository.class);
    private final PostRelationshipClient relationships = mock(PostRelationshipClient.class);
    private PostService service;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        service = new PostService(posts, mock(KafkaTemplate.class), mock(UserServiceClient.class),
                mock(FanpageAuthorizationClient.class));
        ReflectionTestUtils.setField(service, "typedRelationships", relationships);
        when(relationships.get(anyString(), anyString()))
                .thenReturn(new PostRelationshipClient.Relationship(false, false));
        when(relationships.get("blocker", "viewer"))
                .thenReturn(new PostRelationshipClient.Relationship(true, false));
    }

    @AfterEach
    void tearDown() {
        CurrentUserContext.clearForTests();
    }

    @Test
    void searchLeavesOutPostsOfSomeoneInABlockWithTheSearcher() {
        List<Post> matches = List.of(post("p1", "blocker", Privacy.PUBLIC),
                post("p2", "blocker", Privacy.PUBLIC), post("p3", "other", Privacy.PUBLIC));
        when(posts.findByContentContainingIgnoreCaseAndPrivacy(eq("pho"), eq(Privacy.PUBLIC), any(Pageable.class)))
                .thenAnswer(call -> page(matches, call.getArgument(2)));
        CurrentUserContext.setForTests("viewer", List.of("USER"));

        Page<Post> result = service.searchPublicPosts("pho", PageRequest.of(0, 20));

        assertThat(result.getContent()).extracting(Post::getId).containsExactly("p3");
        assertThat(result.getTotalElements()).isEqualTo(1);
    }

    @Test
    void authorListTotalCountsOnlyWhatTheViewerMaySee() {
        List<Post> byAuthor = List.of(post("a1", "alice", Privacy.PUBLIC),
                post("a2", "alice", Privacy.PRIVATE), post("a3", "alice", Privacy.FRIENDS),
                post("a4", "alice", Privacy.PUBLIC));
        when(posts.findByAuthorId(eq("alice"), any(Pageable.class)))
                .thenAnswer(call -> page(byAuthor, call.getArgument(1)));
        CurrentUserContext.setForTests("viewer", List.of("USER"));

        Page<Post> first = service.getPostsByAuthor("alice", PageRequest.of(0, 1));
        // Block pre-check plus one cached lookup for the author, not one per post.
        verify(relationships, times(2)).get("alice", "viewer");
        Page<Post> second = service.getPostsByAuthor("alice", PageRequest.of(1, 1));

        assertThat(first.getTotalElements()).isEqualTo(2);
        assertThat(first.getContent()).extracting(Post::getId).containsExactly("a1");
        assertThat(second.getContent()).extracting(Post::getId).containsExactly("a4");
    }

    @Test
    void placePostTotalCountsOnlyTheProjectionsTheViewerGets() {
        List<Post> atPlace = List.of(placePost("r1", "blocker", Privacy.PUBLIC, "REVIEW"),
                placePost("s1", "other", Privacy.FRIENDS, "SHARE"),
                placePost("r2", "other", Privacy.FRIENDS, "REVIEW"),
                placePost("s2", "other", Privacy.PUBLIC, "SHARE"));
        when(posts.findByPlaceIdAndPublishStatus(eq("place-1"), eq("PUBLISHED"), any(Pageable.class)))
                .thenAnswer(call -> page(atPlace, call.getArgument(2)));

        Page<java.util.Map<String, Object>> first =
                service.getPublishedPlacePostProjections("place-1", "viewer", null, true, PageRequest.of(0, 1));
        Page<java.util.Map<String, Object>> second =
                service.getPublishedPlacePostProjections("place-1", "viewer", null, true, PageRequest.of(1, 1));

        // Blocked author's REVIEW and the FRIENDS SHARE are left out of both the page and the total;
        // the FRIENDS REVIEW is still returned (anonymously) and counted.
        assertThat(first.getTotalElements()).isEqualTo(2);
        assertThat(first.getTotalPages()).isEqualTo(2);
        assertThat(first.getContent()).extracting(item -> item.get("postId")).containsExactly("r2");
        assertThat(first.getContent().get(0).get("accessMode")).isEqualTo("ANONYMOUS_READ_ONLY");
        assertThat(first.getContent().get(0)).doesNotContainKey("authorId");
        assertThat(second.getContent()).extracting(item -> item.get("postId")).containsExactly("s2");
        assertThat(second.getTotalElements()).isEqualTo(2);
    }

    private static Post placePost(String id, String author, Privacy privacy, String type) {
        Post post = post(id, author, privacy);
        post.setPostType(type);
        post.setPlaceId("place-1");
        return post;
    }

    private static Post post(String id, String author, Privacy privacy) {
        return Post.builder().id(id).authorId(author).content("pho " + id).privacy(privacy).build();
    }

    private static Page<Post> page(List<Post> all, Pageable pageable) {
        int from = (int) Math.min(pageable.getOffset(), all.size());
        int to = Math.min(from + pageable.getPageSize(), all.size());
        return new PageImpl<>(all.subList(from, to), pageable, all.size());
    }
}
