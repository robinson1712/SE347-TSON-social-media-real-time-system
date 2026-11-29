package com.socialapp.auth.stats;

import com.socialapp.auth.entity.AccountStatus;
import com.socialapp.auth.repository.AccountRepository;
import com.socialapp.common.exception.BadRequestException;
import com.socialapp.common.exception.ForbiddenException;
import com.socialapp.common.exception.GlobalExceptionHandler;
import com.socialapp.common.exception.UnauthorizedException;
import com.socialapp.common.security.CurrentUserContext;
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

/** PB-49: account totals are Admin-only and never include an email, phone or name. */
class AccountStatsServiceTest {

    private static final Instant NOW = Instant.parse("2026-12-01T00:00:00Z");
    private final AccountRepository accounts = mock(AccountRepository.class);
    private final AccountStatsService service = new AccountStatsService(accounts);

    @AfterEach
    void tearDown() {
        CurrentUserContext.clearForTests();
    }

    @Test
    void ac1NonAdminAndAnonymousAreRefusedBeforeAnyQuery() {
        assertThatThrownBy(() -> service.stats(null, null, NOW)).isInstanceOf(UnauthorizedException.class);
        CurrentUserContext.setForTests("user-1", List.of("USER"));
        assertThatThrownBy(() -> service.stats(null, null, NOW)).isInstanceOf(ForbiddenException.class);
        verify(accounts, never()).countByStatusCreatedBefore(any());
        verify(accounts, never()).countByStatusCreatedBetween(any(), any());
    }

    @Test
    void ac2And3TotalsFollowTheWindowAndRunningTotalIsSeparate() {
        Instant from = Instant.parse("2026-11-01T00:00:00Z");
        when(accounts.countByStatusCreatedBetween(from, NOW)).thenReturn(List.<Object[]>of(
                new Object[]{AccountStatus.ACTIVE, 4L}, new Object[]{AccountStatus.BANNED, 1L}));
        when(accounts.countByStatusCreatedBefore(NOW)).thenReturn(List.of(
                new Object[]{AccountStatus.ACTIVE, 40L}, new Object[]{AccountStatus.BANNED, 2L}));
        CurrentUserContext.setForTests("admin-1", List.of("ADMIN"));

        var stats = service.stats(from, null, NOW);

        // Accounts registered before 'from' are not part of the window's total or status breakdown.
        assertThat(stats.total()).isEqualTo(5);
        assertThat(stats.byStatus()).containsEntry("ACTIVE", 4L).containsEntry("BANNED", 1L);
        assertThat(stats.cumulative().total()).isEqualTo(42);
        assertThat(stats.cumulative().byStatus()).containsEntry("ACTIVE", 40L).containsEntry("BANNED", 2L);
    }

    @Test
    void ac5EmptyDataIsRealZerosAndReversedWindowIsRefused() {
        CurrentUserContext.setForTests("admin-1", List.of("ADMIN"));
        when(accounts.countByStatusCreatedBefore(any())).thenReturn(List.of());
        when(accounts.countByStatusCreatedBetween(any(), any())).thenReturn(List.of());

        var empty = service.stats(null, null, NOW);
        assertThat(empty.total()).isZero();
        assertThat(empty.cumulative().total()).isZero();
        assertThat(empty.byStatus()).containsEntry("ACTIVE", 0L).containsEntry("BANNED", 0L);
        assertThatThrownBy(() -> service.stats(NOW.plusSeconds(1), NOW, NOW)).isInstanceOf(BadRequestException.class);
    }

    @Test
    void ac1And4HttpLayerIsAdminOnlyUncachedAndCountsOnly() throws Exception {
        when(accounts.countByStatusCreatedBefore(any())).thenReturn(List.<Object[]>of(new Object[]{AccountStatus.ACTIVE, 3L}));
        when(accounts.countByStatusCreatedBetween(any(), any())).thenReturn(List.<Object[]>of(new Object[]{AccountStatus.ACTIVE, 3L}));
        MockMvc mvc = MockMvcBuilders.standaloneSetup(new AccountStatsController(service))
                .setControllerAdvice(new GlobalExceptionHandler()).build();

        mvc.perform(get("/api/auth/admin/stats")).andExpect(status().isUnauthorized());
        CurrentUserContext.setForTests("admin-1", List.of("ADMIN"));
        String body = mvc.perform(get("/api/auth/admin/stats"))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", org.hamcrest.Matchers.containsString("no-store")))
                .andExpect(jsonPath("$.data.total").value(3))
                .andReturn().getResponse().getContentAsString();
        assertThat(body).doesNotContain("email", "phone", "fullName", "passwordHash");
    }
}
