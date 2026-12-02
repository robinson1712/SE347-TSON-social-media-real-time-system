package com.socialapp.fanpage.service;

import com.socialapp.common.exception.ForbiddenException;
import com.socialapp.common.exception.UnauthorizedException;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.fanpage.entity.AdminRole;
import com.socialapp.fanpage.entity.PageAdmin;
import com.socialapp.fanpage.entity.PageFollower;
import com.socialapp.fanpage.repository.FanpageRepository;
import com.socialapp.fanpage.repository.PageAdminRepository;
import com.socialapp.fanpage.repository.PageFollowerRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.kafka.core.KafkaTemplate;

import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** PB-38 AC2/AC3: who follows a Fanpage is not readable by any signed-in user. */
class PB38FanpageFollowersAccessTest {

    private final PageFollowerRepository followers = mock(PageFollowerRepository.class);
    private final PageAdminRepository admins = mock(PageAdminRepository.class);
    private FanpageService service;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        service = new FanpageService(mock(FanpageRepository.class), followers, admins, mock(KafkaTemplate.class));
        when(followers.findByPageId(any(), any())).thenReturn(new PageImpl<>(List.of(
                PageFollower.builder().pageId("page-1").userId("fan-1").build())));
        when(admins.findByPageIdAndUserId("page-1", "editor-1")).thenReturn(Optional.of(
                PageAdmin.builder().pageId("page-1").userId("editor-1").role(AdminRole.EDITOR).build()));
    }

    @AfterEach
    void tearDown() {
        CurrentUserContext.clearForTests();
    }

    @Test
    void strangerCannotListFollowers() {
        CurrentUserContext.setForTests("stranger", List.of("USER"));

        assertThatThrownBy(() -> service.listFollowers("page-1", PageRequest.of(0, 20)))
                .isInstanceOf(ForbiddenException.class);
        verify(followers, never()).findByPageId(any(), any());
    }

    @Test
    void anonymousCallerCannotListFollowers() {
        assertThatThrownBy(() -> service.listFollowers("page-1", PageRequest.of(0, 20)))
                .isInstanceOf(UnauthorizedException.class);
    }

    @Test
    void pageManagerAndPlatformAdminCanListFollowers() {
        CurrentUserContext.setForTests("editor-1", List.of("USER"));
        assertThat(service.listFollowers("page-1", PageRequest.of(0, 20)).getContent()).hasSize(1);

        CurrentUserContext.setForTests("admin-1", List.of("USER", "ADMIN"));
        assertThat(service.listFollowers("page-1", PageRequest.of(0, 20)).getContent()).hasSize(1);
    }

    @Test
    void feedFanOutStillReadsFollowersWithoutAViewer() {
        assertThat(service.followersForService("page-1", PageRequest.of(0, 1000)).getContent())
                .extracting(PageFollower::getUserId).containsExactly("fan-1");
    }
}
