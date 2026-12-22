package com.socialapp.post.controller;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.dto.ContentAccessResponse;
import com.socialapp.common.exception.GlobalExceptionHandler;
import com.socialapp.post.service.FanpagePlaceService;
import com.socialapp.post.service.PostService;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class FanpageReplyWebControllerTest {
    private final FanpagePlaceService fanpagePlaces = mock(FanpagePlaceService.class);
    private final PostService posts = mock(PostService.class);
    private final MockMvc mvc = MockMvcBuilders
            .standaloneSetup(new FanpageReplyWebController(fanpagePlaces, posts, new ObjectMapper()))
            .setControllerAdvice(new GlobalExceptionHandler()).build();

    @Test
    void webViewHasTheReplyIdentityAndNoManagerAccount() {
        var view = FanpagePlaceService.webReplyView(Map.of("review_id", "r1", "place_id", "p1", "fanpage_id", "f1",
                "content", "Cảm ơn bạn", "created_at", "2026-12-01T00:00:00Z", "updated_at", "2026-12-01T00:00:00Z"));
        assertThat(view).containsEntry("id", "r1").containsEntry("official", true).containsEntry("fanpageId", "f1")
                .containsKey("fanpageName").doesNotContainKey("repliedBy");
    }

    @Test
    void createTakesTheActingFanpageFromTheBodyAndPassesOnlyTheContent() throws Exception {
        when(fanpagePlaces.reply(eq("r1"), any(), eq("f1"), any())).thenReturn(Map.of("reviewId", "r1", "placeId", "p1",
                "fanpageId", "f1", "content", "Cảm ơn", "createdAt", "2026-12-01T00:00:00Z", "updatedAt", "2026-12-01T00:00:00Z"));

        mvc.perform(post("/api/reviews/r1/fanpage-reply").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"fanpageId\":\"f1\",\"content\":\"Cảm ơn\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.data.id").value("r1"))
                .andExpect(jsonPath("$.data.official").value(true));
        ArgumentCaptor<JsonNode> body = ArgumentCaptor.forClass(JsonNode.class);
        verify(fanpagePlaces).reply(eq("r1"), any(), eq("f1"), body.capture());
        assertThat(body.getValue().size()).isEqualTo(1);
        assertThat(body.getValue().get("content").textValue()).isEqualTo("Cảm ơn");
    }

    @Test
    void createWithoutFanpageIdIsRejected() throws Exception {
        mvc.perform(post("/api/reviews/r1/fanpage-reply").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"content\":\"x\"}")).andExpect(status().isBadRequest());
        verify(fanpagePlaces, never()).reply(any(), any(), any(), any());
    }

    @Test
    void listIsHiddenWhenTheViewerCannotReadTheReview() throws Exception {
        when(posts.commentAccess(eq("hidden"), any())).thenReturn(new ContentAccessResponse(true, false, null));
        when(posts.commentAccess(eq("open"), any())).thenReturn(new ContentAccessResponse(true, true, "author"));
        when(fanpagePlaces.webRepliesOf("open")).thenReturn(List.of(Map.of("id", "open")));

        mvc.perform(get("/api/reviews/hidden/fanpage-replies")).andExpect(status().isNotFound());
        mvc.perform(get("/api/reviews/open/fanpage-replies")).andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].id").value("open"));
        verify(fanpagePlaces, never()).webRepliesOf("hidden");
    }
}
