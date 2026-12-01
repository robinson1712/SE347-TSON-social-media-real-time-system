package com.socialapp.moderation.stats;

import com.socialapp.common.exception.BadRequestException;
import com.socialapp.common.exception.ForbiddenException;
import com.socialapp.common.exception.GlobalExceptionHandler;
import com.socialapp.common.exception.UnauthorizedException;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.moderation.entity.ReportReason;
import com.socialapp.moderation.entity.ReportStatus;
import com.socialapp.moderation.entity.ReportTargetType;
import com.socialapp.moderation.repository.ReportRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.time.Instant;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** PB-49: report totals are Admin-only, add up per dimension and never carry report details. */
class ReportStatsServiceTest {

    private static final Instant NOW = Instant.parse("2026-12-01T00:00:00Z");
    private final ReportRepository reports = mock(ReportRepository.class);
    private final ReportStatsService service = new ReportStatsService(reports);

    @AfterEach
    void tearDown() {
        CurrentUserContext.clearForTests();
    }

    @Test
    void ac1NonAdminAndAnonymousAreRefusedBeforeAnyQuery() {
        assertThatThrownBy(() -> service.stats(null, null, NOW)).isInstanceOf(UnauthorizedException.class);
        CurrentUserContext.setForTests("user-1", List.of("USER"));
        assertThatThrownBy(() -> service.stats(null, null, NOW)).isInstanceOf(ForbiddenException.class);
        verify(reports, never()).countGroupedCreatedBetween(any(), any());
    }

    @Test
    void ac2And3CountsAddUpPerDimensionForTheWindow() {
        Instant from = Instant.parse("2026-11-01T00:00:00Z");
        when(reports.countGroupedCreatedBetween(from, NOW)).thenReturn(List.of(
                new Object[]{ReportStatus.PENDING, ReportReason.SPAM, ReportTargetType.POST, 3L},
                new Object[]{ReportStatus.ACTION_TAKEN, ReportReason.SPAM, ReportTargetType.COMMENT, 1L},
                new Object[]{ReportStatus.DISMISSED, ReportReason.HARASSMENT, ReportTargetType.USER, 2L}));
        CurrentUserContext.setForTests("admin-1", List.of("ADMIN"));

        var stats = service.stats(from, null, NOW);

        assertThat(stats.total()).isEqualTo(6);
        assertThat(stats.byStatus()).containsEntry("PENDING", 3L).containsEntry("ACTION_TAKEN", 1L).containsEntry("DISMISSED", 2L);
        assertThat(stats.byReason()).containsEntry("SPAM", 4L).containsEntry("HARASSMENT", 2L).containsEntry("NUDITY", 0L);
        assertThat(stats.byTargetType()).containsEntry("POST", 3L).containsEntry("COMMENT", 1L).containsEntry("USER", 2L);
        assertThat(stats.from()).isEqualTo(from);
        assertThat(stats.to()).isEqualTo(NOW);
    }

    @Test
    void ac5EmptyWindowIsRealZerosAndReversedWindowIsRefused() {
        CurrentUserContext.setForTests("admin-1", List.of("ADMIN"));
        when(reports.countGroupedCreatedBetween(any(), any())).thenReturn(List.of());

        assertThat(service.stats(null, null, NOW).total()).isZero();
        assertThatThrownBy(() -> service.stats(NOW, NOW, NOW)).isInstanceOf(BadRequestException.class);
    }

    @Test
    void ac1And4HttpLayerIsAdminOnlyUncachedAndCountsOnly() throws Exception {
        when(reports.countGroupedCreatedBetween(any(), any())).thenReturn(List.<Object[]>of(
                new Object[]{ReportStatus.PENDING, ReportReason.OTHER, ReportTargetType.POST, 1L}));
        MockMvc mvc = MockMvcBuilders.standaloneSetup(new ReportStatsController(service))
                .setControllerAdvice(new GlobalExceptionHandler()).build();

        CurrentUserContext.setForTests("user-1", List.of("USER"));
        mvc.perform(get("/api/moderation/admin/stats")).andExpect(status().isForbidden());

        CurrentUserContext.setForTests("admin-1", List.of("ADMIN"));
        String body = mvc.perform(get("/api/moderation/admin/stats").param("from", "2026-11-01T00:00:00Z"))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", org.hamcrest.Matchers.containsString("no-store")))
                .andExpect(jsonPath("$.data.total").value(1))
                .andReturn().getResponse().getContentAsString();
        assertThat(body).doesNotContain("reporterId", "targetId", "resolutionNote");
    }
}
