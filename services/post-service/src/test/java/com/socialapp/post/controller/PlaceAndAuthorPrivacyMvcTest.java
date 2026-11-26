package com.socialapp.post.controller;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.enums.Privacy;
import com.socialapp.common.exception.GlobalExceptionHandler;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.post.client.FanpageAuthorizationClient;
import com.socialapp.post.client.PostRelationshipClient;
import com.socialapp.post.client.UserServiceClient;
import com.socialapp.post.dto.PlaceResponse;
import com.socialapp.post.entity.Post;
import com.socialapp.post.repository.PostRepository;
import com.socialapp.post.service.PlaceLinkedPostService;
import com.socialapp.post.service.PlaceQueryService;
import com.socialapp.post.service.PostService;
import org.hamcrest.Matchers;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.Pageable;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.time.Instant;
import java.util.List;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * PB-63 AC5 & AC6 HTTP/JSON wire tests for PlaceController and PostController:
 * guarantees Profile (/api/posts/author/{id}) never leaks REVIEW FRIENDS / SHARE FRIENDS to followers/outsiders,
 * and Place (/api/places/{id}/posts) returns an ANONYMOUS_READ_ONLY projection with no authorId or mediaUrls.
 */
class PlaceAndAuthorPrivacyMvcTest {

    private PostRepository postRepository;
    private PostRelationshipClient relationships;
    private PlaceQueryService placeQueryService;
    private MockMvc mvc;

    private Post publicShare;
    private Post friendsShare;
    private Post friendsReview;

    @BeforeEach
    void setUp() {
        postRepository = mock(PostRepository.class);
        relationships = mock(PostRelationshipClient.class);
        placeQueryService = mock(PlaceQueryService.class);

        PostService postService = new PostService(
                postRepository,
                mock(KafkaTemplate.class),
                mock(UserServiceClient.class),
                mock(FanpageAuthorizationClient.class));
        ReflectionTestUtils.setField(postService, "typedRelationships", relationships);

        ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
        mvc = MockMvcBuilders.standaloneSetup(
                        new PostController(postService, mapper, mock(PlaceLinkedPostService.class)),
                        new PlaceController(placeQueryService, postService, mapper))
                .setControllerAdvice(new PostPayloadExceptionHandler(), new GlobalExceptionHandler())
                .build();

        Instant publishedAt = Instant.parse("2026-11-24T00:00:00Z");
        publicShare = Post.builder()
                .id("share-pub").authorId("user-a").postType("SHARE").placeId("place-p")
                .publishStatus("PUBLISHED").publishedAt(publishedAt).privacy(Privacy.PUBLIC)
                .content("Public share").mediaUrls(List.of()).build();
        friendsShare = Post.builder()
                .id("share-friends").authorId("user-a").postType("SHARE").placeId("place-p")
                .publishStatus("PUBLISHED").publishedAt(publishedAt).privacy(Privacy.FRIENDS)
                .content("Friends share").mediaUrls(List.of("/api/media/s/content/media.png")).build();
        friendsReview = Post.builder()
                .id("review-friends").authorId("user-a").postType("REVIEW").placeId("place-p")
                .publishStatus("PUBLISHED").publishedAt(publishedAt).privacy(Privacy.FRIENDS)
                .content("Friends review content").mediaUrls(List.of("/api/media/r/content/media.png")).build();

        when(placeQueryService.getPlace("place-p")).thenReturn(new PlaceResponse(
                "place-p", "Cafe P", "cafe", List.of(), "ACTIVE", "ACTIVE",
                new PlaceResponse.Location("123 Street", 10.77, 106.66)));
        when(postRepository.findByAuthorId(eq("user-a"), any(Pageable.class)))
                .thenReturn(new PageImpl<>(List.of(publicShare, friendsShare, friendsReview)));
        when(postRepository.findByPlaceIdAndPublishStatus(eq("place-p"), eq("PUBLISHED"), any(Pageable.class)))
                .thenReturn(new PageImpl<>(List.of(publicShare, friendsShare, friendsReview)));
        when(postRepository.findByPlaceIdAndPublishStatusAndPostType(eq("place-p"), eq("PUBLISHED"), eq("REVIEW"), any(Pageable.class)))
                .thenReturn(new PageImpl<>(List.of(friendsReview)));
    }

    @AfterEach
    void tearDown() {
        CurrentUserContext.clearForTests();
    }

    @Test
    void followerOutsiderSeesNoFriendsPostsOnProfileAndOnlyAnonymousReadOnlyReviewAtPlace() throws Exception {
        when(relationships.get("user-a", "follower-b"))
                .thenReturn(new PostRelationshipClient.Relationship(false, false));

        CurrentUserContext.setForTests("follower-b", List.of("USER"));
        mvc.perform(get("/api/posts/author/user-a"))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", Matchers.containsString("no-store")))
                .andExpect(jsonPath("$.data.content.length()").value(1))
                .andExpect(jsonPath("$.data.content[0].id").value("share-pub"));

        mvc.perform(get("/api/places/place-p/posts").param("postType", "REVIEW"))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", Matchers.containsString("no-store")))
                .andExpect(jsonPath("$.data.content.length()").value(1))
                .andExpect(jsonPath("$.data.content[0].postId").value("review-friends"))
                .andExpect(jsonPath("$.data.content[0].accessMode").value("ANONYMOUS_READ_ONLY"))
                .andExpect(jsonPath("$.data.content[0].author").value(Matchers.nullValue()))
                .andExpect(jsonPath("$.data.content[0].authorDisplay").value("Người dùng ẩn danh"))
                .andExpect(jsonPath("$.data.content[0].authorId").doesNotExist())
                .andExpect(jsonPath("$.data.content[0].mediaUrls").doesNotExist())
                .andExpect(jsonPath("$.data.content[0].permissions.canViewAuthor").value(false))
                .andExpect(jsonPath("$.data.content[0].permissions.canReact").value(false))
                .andExpect(jsonPath("$.data.content[0].permissions.canComment").value(false))
                .andExpect(jsonPath("$.data.content[0].permissions.canRate").value(false));

        // SHARE FRIENDS is completely omitted at Place for follower-b too.
        mvc.perform(get("/api/places/place-p/posts"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content.length()").value(2))
                .andExpect(jsonPath("$.data.content[0].postId").value("share-pub"))
                .andExpect(jsonPath("$.data.content[1].postId").value("review-friends"))
                .andExpect(jsonPath("$.data.content[1].accessMode").value("ANONYMOUS_READ_ONLY"));
    }

    @Test
    void blockedViewerReceivesEmptyProfileAndNoPostsFromBlockedAuthorAtPlace() throws Exception {
        when(relationships.get("user-a", "blocked-d"))
                .thenReturn(new PostRelationshipClient.Relationship(true, false));

        CurrentUserContext.setForTests("blocked-d", List.of("USER"));
        mvc.perform(get("/api/posts/author/user-a"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content.length()").value(0));

        mvc.perform(get("/api/places/place-p/posts"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content.length()").value(0));
    }

    @Test
    void acceptedFriendSeesFullProjectionAtPlaceAndFriendsPostsOnProfile() throws Exception {
        when(relationships.get("user-a", "friend-c"))
                .thenReturn(new PostRelationshipClient.Relationship(false, true));

        CurrentUserContext.setForTests("friend-c", List.of("USER"));
        mvc.perform(get("/api/posts/author/user-a"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content.length()").value(3));

        mvc.perform(get("/api/places/place-p/posts").param("postType", "REVIEW"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content.length()").value(1))
                .andExpect(jsonPath("$.data.content[0].accessMode").value("FULL"))
                .andExpect(jsonPath("$.data.content[0].author.id").value("user-a"))
                .andExpect(jsonPath("$.data.content[0].permissions.canViewAuthor").value(true));
    }
}
