package com.socialapp.post.controller;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.enums.Privacy;
import com.socialapp.common.exception.GlobalExceptionHandler;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.post.dto.CreatePostRequest;
import com.socialapp.post.dto.UpdatePostRequest;
import com.socialapp.post.entity.Post;
import com.socialapp.post.service.PostService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.http.MediaType;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class PostControllerPayloadTest {
    private final PostService service = mock(PostService.class);
    private final com.socialapp.post.service.PlaceLinkedPostService typed = mock(com.socialapp.post.service.PlaceLinkedPostService.class);
    private final PostController controller = new PostController(service, new ObjectMapper(), typed);
    private final MockMvc mvc = MockMvcBuilders.standaloneSetup(controller)
            .setControllerAdvice(new PostPayloadExceptionHandler(), new GlobalExceptionHandler()).build();

    @BeforeEach
    void authenticate() {
        CurrentUserContext.setForTests("member", java.util.List.of("USER"));
    }

    @AfterEach
    void clearContext() {
        CurrentUserContext.clearForTests();
    }

    @Test
    void unlinkedCreateAndRepostAreRejectedWithoutCreatingAnyPost() throws Exception {
        for (String body : new String[]{"{\"content\":\"Legacy\",\"privacy\":\"PUBLIC\"}", "{\"content\":\"Legacy\"}"}) {
            mvc.perform(post("/api/posts").contentType(MediaType.APPLICATION_JSON).content(body))
                    .andExpect(status().isUnprocessableEntity())
                    .andExpect(jsonPath("$.code").value("INVALID_PLACE_REFERENCE"));
        }
        mvc.perform(post("/api/posts/old/share").contentType(MediaType.APPLICATION_JSON).content("{\"content\":\"Repost\"}"))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("INVALID_PLACE_REFERENCE"));
        verifyNoInteractions(service, typed);
    }

    @Test
    void unauthenticatedUnlinkedCreateIsUnauthorized() throws Exception {
        CurrentUserContext.clearForTests();
        mvc.perform(post("/api/posts").contentType(MediaType.APPLICATION_JSON).content("{\"content\":\"Legacy\"}"))
                .andExpect(status().isUnauthorized());
        verifyNoInteractions(service);
    }

    @Test
    void legacyCreateAndUpdateStillBindLegacyPrivacyWhenCutoverIsRolledBack() throws Exception {
        ReflectionTestUtils.setField(controller, "legacyCreateEnabled", true);
        var saved = Post.builder().id("old").privacy(Privacy.PRIVATE).build();
        when(service.createPost(any())).thenReturn(saved);
        when(service.updatePost(eq("old"), any())).thenReturn(saved);
        String body = "{\"content\":\"Legacy\",\"privacy\":\"PRIVATE\"}";
        mvc.perform(post("/api/posts").contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.data.privacy").value("PRIVATE"));
        mvc.perform(put("/api/posts/old").contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.privacy").value("PRIVATE"));
        verify(service).createPost(new ObjectMapper().readValue(body, CreatePostRequest.class));
        verify(service).updatePost("old", new ObjectMapper().readValue(body, UpdatePostRequest.class));
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', textBlock = """
            {"postType":"SHARE","visibility":"PUBLIC","content":"hello"} | INVALID_PLACE_REFERENCE
            {"postType":"SHARE","visibility":"PUBLIC","content":"hello","placeId":"a","placeProposalId":null} | INVALID_PLACE_REFERENCE
            {"postType":"SHARE","visibility":"PUBLIC","content":"hello","placeId":" "} | INVALID_PLACE_REFERENCE
            {"postType":"SHARE","visibility":"PUBLIC","content":"hello","placeId":"a","review":null} | INVALID_POST_PAYLOAD
            {"postType":"SHARE","visibility":"PUBLIC","placeId":"a","mediaIds":[]} | INVALID_POST_PAYLOAD
            {"postType":"SHARE","visibility":"PRIVATE","content":"hello","placeId":"a"} | INVALID_VISIBILITY
            {"postType":"REVIEW","visibility":"FRIENDS","content":"hello","placeId":"a","review":{"authorScore":0}} | INVALID_REVIEW_SCORE
            {"postType":"REVIEW","visibility":"FRIENDS","content":"hello","placeId":"a","review":{"authorScore":6}} | INVALID_REVIEW_SCORE
            {"postType":"REVIEW","visibility":"FRIENDS","content":"hello","placeId":"a","review":{"authorScore":1.5}} | INVALID_REVIEW_SCORE
            {"content":"legacy-looking","placeProposalId":null} | INVALID_POST_PAYLOAD
            {"postType":"SHARE","visibility":"PUBLIC","content":"hello","placeId":"a","placeProposalId":"p"} | INVALID_PLACE_REFERENCE
            {"postType":"SHARE","visibility":"PUBLIC","content":"hello","placeId":"a","review":{"authorScore":4}} | INVALID_POST_PAYLOAD
            {"postType":"SHARE","visibility":"PUBLIC","content":"hello","placeId":"a","authorScore":4} | INVALID_POST_PAYLOAD
            {"postType":"REVIEW","visibility":"PUBLIC","content":"hello","placeId":"a"} | INVALID_REVIEW_SCORE
            {"postType":"REVIEW","visibility":"PUBLIC","content":"hello","placeId":"a","review":null} | INVALID_REVIEW_SCORE
            {"postType":"REVIEW","visibility":"PUBLIC","content":"hello","placeId":"a","review":{}} | INVALID_REVIEW_SCORE
            {"postType":"REVIEW","visibility":"PUBLIC","content":"hello","placeId":"a","review":"5"} | INVALID_POST_PAYLOAD
            """)
    void rejectsInvalidTypedPayloadsWithoutCallingLegacyService(String body, String code) throws Exception {
        mvc.perform(post("/api/posts").header("Idempotency-Key", "req-1")
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.code").value(code));
        verifyNoInteractions(service);
    }

    @ParameterizedTest
    @CsvSource({"1", "5"})
    void validTypedPayloadRequiresKeyAndUsesTypedService(int score) throws Exception {
        String body = """
                {"postType":"REVIEW","visibility":"FRIENDS","placeProposalId":"p-1",
                 "mediaIds":["m-1"],"review":{"authorScore":%d}}
                """.formatted(score);
        mvc.perform(post("/api/posts").contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isBadRequest());
        mvc.perform(post("/api/posts").header("Idempotency-Key", "req-1")
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isCreated());
        verify(typed).create(any(), eq("req-1"));
        verifyNoInteractions(service);
    }

    @Test
    void legacyPutCannotEditTypeOrTargetEvenWhenNull() throws Exception {
        for (String field : new String[]{"postType", "placeId", "placeProposalId"}) {
            mvc.perform(put("/api/posts/old").contentType(MediaType.APPLICATION_JSON)
                            .content("{\"content\":\"Legacy\",\"" + field + "\":null}"))
                    .andExpect(status().isBadRequest());
        }
        verifyNoInteractions(service);
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', textBlock = """
            {"visibility":"PRIVATE","expectedVersion":1} | INVALID_VISIBILITY
            {"visibility":"PUBLIC"} | INVALID_POST_PAYLOAD
            {"visibility":"PUBLIC","expectedVersion":0} | INVALID_POST_PAYLOAD
            {"visibility":"PUBLIC","expectedVersion":1.5} | INVALID_POST_PAYLOAD
            {"visibility":"PUBLIC","expectedVersion":1,"content":"hack"} | INVALID_POST_PAYLOAD
            {"visibility":"PUBLIC","expectedVersion":1,"authorId":"other"} | INVALID_POST_PAYLOAD
            """)
    void visibilityPatchRejectsInvalidPayloadBeforeCallingService(String body, String code) throws Exception {
        mvc.perform(patch("/api/posts/post-1/visibility").header("Idempotency-Key", "vis-1")
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value(code));
        verifyNoInteractions(typed, service);
    }

    @Test
    void visibilityPatchRequiresAuthenticationAndIdempotencyKey() throws Exception {
        String valid = "{\"visibility\":\"PUBLIC\",\"expectedVersion\":1}";
        CurrentUserContext.clearForTests();
        mvc.perform(patch("/api/posts/post-1/visibility").header("Idempotency-Key", "vis-1")
                        .contentType(MediaType.APPLICATION_JSON).content(valid))
                .andExpect(status().isUnauthorized());

        CurrentUserContext.setForTests("member", java.util.List.of("USER"));
        mvc.perform(patch("/api/posts/post-1/visibility")
                        .contentType(MediaType.APPLICATION_JSON).content(valid))
                .andExpect(status().isBadRequest());

        when(typed.updateVisibility(eq("post-1"), any(), eq("vis-1")))
                .thenReturn(new ObjectMapper().readTree("{\"postId\":\"post-1\",\"visibility\":\"PUBLIC\",\"version\":2}"));
        mvc.perform(patch("/api/posts/post-1/visibility").header("Idempotency-Key", "vis-1")
                        .contentType(MediaType.APPLICATION_JSON).content(valid))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.visibility").value("PUBLIC"))
                .andExpect(jsonPath("$.data.version").value(2));
        verify(typed).updateVisibility(eq("post-1"), any(), eq("vis-1"));
        verifyNoInteractions(service);
    }
}
