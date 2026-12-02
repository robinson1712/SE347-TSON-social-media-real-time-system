package com.socialapp.user.controller;

import com.socialapp.common.exception.GlobalExceptionHandler;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.user.service.FollowService;
import com.socialapp.user.service.FriendshipService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** PB-38 AC2: the friend list of a user is not readable by other users through the public API. */
class PB38FriendIdsAccessTest {

    private final FriendshipService friendships = mock(FriendshipService.class);
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        when(friendships.friendIds("bob")).thenReturn(List.of("carol"));
        mvc = MockMvcBuilders.standaloneSetup(
                        new FriendshipController(friendships),
                        new InternalRelationshipController(friendships, mock(FollowService.class)))
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();
    }

    @AfterEach
    void tearDown() {
        CurrentUserContext.clearForTests();
    }

    @Test
    void friendListOfSomeoneElseIsForbidden() throws Exception {
        CurrentUserContext.setForTests("mallory", List.of("USER"));

        mvc.perform(get("/api/users/bob/friend-ids")).andExpect(status().isForbidden());
        verify(friendships, never()).friendIds("bob");
    }

    @Test
    void anonymousCallIsUnauthorized() throws Exception {
        mvc.perform(get("/api/users/bob/friend-ids")).andExpect(status().isUnauthorized());
    }

    @Test
    void ownFriendListIsReadableAndNotCached() throws Exception {
        CurrentUserContext.setForTests("bob", List.of("USER"));

        mvc.perform(get("/api/users/bob/friend-ids"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0]").value("carol"))
                .andExpect(header().string("Cache-Control", org.hamcrest.Matchers.containsString("no-store")))
                .andExpect(header().string("Vary", "Authorization"));
    }

    @Test
    void servicesReadItThroughTheInternalRoute() throws Exception {
        mvc.perform(get("/internal/users/bob/friend-ids"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0]").value("carol"));
    }
}
