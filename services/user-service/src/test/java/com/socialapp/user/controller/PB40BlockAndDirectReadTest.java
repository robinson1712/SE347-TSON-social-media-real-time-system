package com.socialapp.user.controller;

import com.socialapp.common.exception.GlobalExceptionHandler;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.user.repository.BlockRepository;
import com.socialapp.user.repository.FollowRepository;
import com.socialapp.user.service.FollowService;
import com.socialapp.user.service.UserProfileService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * PB-40 (PB40-04, PB40-05): follow-status showed follower/following counts across a Block, and
 * profile reads skipped Block rules when no viewer was present (direct call to user-service).
 */
class PB40BlockAndDirectReadTest {

    private final FollowRepository follows = mock(FollowRepository.class);
    private final BlockRepository blocks = mock(BlockRepository.class);
    private final UserProfileService profiles = mock(UserProfileService.class);
    private MockMvc mvc;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        FollowService followService = new FollowService(follows, blocks, mock(KafkaTemplate.class));
        mvc = MockMvcBuilders.standaloneSetup(new FollowController(followService), new UserProfileController(profiles))
                .setControllerAdvice(new GlobalExceptionHandler())
                .setCustomArgumentResolvers(new org.springframework.data.web.PageableHandlerMethodArgumentResolver())
                .build();
        when(follows.countByFolloweeId("alice")).thenReturn(7L);
        when(follows.countByFollowerId("alice")).thenReturn(3L);
        when(blocks.existsEitherDirection(anyString(), anyString())).thenReturn(false);
        when(blocks.existsEitherDirection("mallory", "alice")).thenReturn(true);
    }

    @AfterEach
    void tearDown() {
        CurrentUserContext.clearForTests();
    }

    @Test
    void followStatusShowsNothingAcrossABlock() throws Exception {
        CurrentUserContext.setForTests("mallory", List.of("USER"));

        mvc.perform(get("/api/users/alice/follow-status"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.following").value(false))
                .andExpect(jsonPath("$.data.followerCount").value(0))
                .andExpect(jsonPath("$.data.followingCount").value(0));
    }

    @Test
    void followStatusShowsCountsWithoutABlock() throws Exception {
        CurrentUserContext.setForTests("bob", List.of("USER"));

        mvc.perform(get("/api/users/alice/follow-status"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.followerCount").value(7));
    }

    @Test
    void readsWithoutAViewerAreRefused() throws Exception {
        mvc.perform(get("/api/users/alice/follow-status")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/users/alice")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/users/search").param("q", "ali")).andExpect(status().isUnauthorized());
        verify(profiles, never()).getProfile(anyString(), any());
        verify(profiles, never()).search(anyString(), any(), any());
    }
}
