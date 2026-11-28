package com.socialapp.chat;

import com.socialapp.chat.controller.ChatController;
import com.socialapp.chat.document.Conversation;
import com.socialapp.chat.repository.ConversationRepository;
import com.socialapp.chat.repository.MessageRepository;
import com.socialapp.chat.service.ChatService;
import com.socialapp.chat.service.DirectChatAccess;
import com.socialapp.common.exception.ForbiddenException;
import com.socialapp.common.exception.GlobalExceptionHandler;
import com.socialapp.common.security.CurrentUserContext;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** PB-38 AC3/AC5: chat endpoints need a caller, and a Block hides online presence both ways. */
class PB38ChatDirectCallAndPresenceTest {

    private final ConversationRepository conversations = mock(ConversationRepository.class);
    private final MessageRepository messages = mock(MessageRepository.class);
    private final StringRedisTemplate redis = mock(StringRedisTemplate.class);
    private final DirectChatAccess access = mock(DirectChatAccess.class);
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        ChatService chat = new ChatService(conversations, messages, redis, access);
        mvc = MockMvcBuilders.standaloneSetup(new ChatController(chat))
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();
        when(redis.hasKey("presence:alice")).thenReturn(true);
        when(redis.hasKey("presence:bob")).thenReturn(true);
    }

    @AfterEach
    void tearDown() {
        CurrentUserContext.clearForTests();
    }

    @Test
    void everyChatEndpointRefusesACallWithoutIdentity() throws Exception {
        mvc.perform(get("/api/chat/conversations")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/chat/conversations/c1/messages")).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/chat/conversations/c1/read")).andExpect(status().isUnauthorized());
        mvc.perform(delete("/api/chat/messages/m1")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/chat/presence/alice")).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/chat/presence/batch").contentType(MediaType.APPLICATION_JSON)
                .content("{\"userIds\":[\"alice\"]}")).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/chat/conversations").contentType(MediaType.APPLICATION_JSON)
                .content("{\"participantIds\":[\"alice\"]}")).andExpect(status().isUnauthorized());
        verify(conversations, never()).findById(any());
        verify(conversations, never()).insert(any(Conversation.class));
    }

    @Test
    void blockedPairSeesEachOtherOffline() throws Exception {
        doThrow(new ForbiddenException("blocked")).when(access).requireNotBlocked("mallory", "alice");
        CurrentUserContext.setForTests("mallory", List.of("USER"));

        mvc.perform(get("/api/chat/presence/alice"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.online").value(false));
        mvc.perform(post("/api/chat/presence/batch").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"userIds\":[\"alice\",\"bob\"]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.alice").value(false))
                .andExpect(jsonPath("$.data.bob").value(true));
    }

    @Test
    void presenceIsHiddenWhenTheRelationshipCannotBeChecked() throws Exception {
        doThrow(new RuntimeException("user-service down")).when(access).requireNotBlocked("carol", "alice");
        CurrentUserContext.setForTests("carol", List.of("USER"));

        mvc.perform(get("/api/chat/presence/alice"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.online").value(false));
    }

    @Test
    void unblockedUsersAndSelfSeeRealPresence() throws Exception {
        CurrentUserContext.setForTests("bob", List.of("USER"));

        mvc.perform(get("/api/chat/presence/alice"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.online").value(true));
        mvc.perform(get("/api/chat/presence/bob"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.online").value(true));
    }
}
