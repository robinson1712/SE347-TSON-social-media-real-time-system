package com.socialapp.moderation.service;

import com.socialapp.common.event.AdminAuditEvent;
import com.socialapp.moderation.entity.AdminAuditLog;
import com.socialapp.moderation.repository.AdminAuditLogRepository;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.time.Instant;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class AdminAuditServiceTest {

    @Mock
    private AdminAuditLogRepository repository;

    @InjectMocks
    private AdminAuditService service;

    private static AdminAuditEvent event(String id, String reason) {
        return new AdminAuditEvent(id, "admin-1", "ACCOUNT_BAN", "ACCOUNT", "acc-1",
                AdminAuditEvent.OUTCOME_SUCCESS, reason, null, "auth-service", Instant.parse("2026-11-26T00:00:00Z"));
    }

    @Test
    void store_newEvent_persistsActorTargetActionOutcomeAndTime() {
        when(repository.existsById("evt-1")).thenReturn(false);

        service.store(event("evt-1", "spam bot"));

        ArgumentCaptor<AdminAuditLog> captor = ArgumentCaptor.forClass(AdminAuditLog.class);
        verify(repository).saveAndFlush(captor.capture());
        AdminAuditLog saved = captor.getValue();
        assertThat(saved.getId()).isEqualTo("evt-1");
        assertThat(saved.getActorId()).isEqualTo("admin-1");
        assertThat(saved.getAction()).isEqualTo("ACCOUNT_BAN");
        assertThat(saved.getTargetType()).isEqualTo("ACCOUNT");
        assertThat(saved.getTargetId()).isEqualTo("acc-1");
        assertThat(saved.getOutcome()).isEqualTo("SUCCESS");
        assertThat(saved.getReason()).isEqualTo("spam bot");
        assertThat(saved.getSourceService()).isEqualTo("auth-service");
        assertThat(saved.getOccurredAt()).isEqualTo(Instant.parse("2026-11-26T00:00:00Z"));
    }

    @Test
    void store_redeliveredEvent_isIgnored() {
        when(repository.existsById("evt-1")).thenReturn(true);

        service.store(event("evt-1", "spam bot"));

        verify(repository, never()).saveAndFlush(any());
    }

    @Test
    void store_incompleteEvent_isIgnored() {
        service.store(new AdminAuditEvent(null, "admin-1", "ACCOUNT_BAN", "ACCOUNT", "acc-1",
                "SUCCESS", null, null, "auth-service", Instant.now()));

        verify(repository, never()).saveAndFlush(any());
    }

    @Test
    void store_longReason_isTruncatedToColumnLimit() {
        when(repository.existsById("evt-2")).thenReturn(false);

        service.store(event("evt-2", "x".repeat(2_000)));

        ArgumentCaptor<AdminAuditLog> captor = ArgumentCaptor.forClass(AdminAuditLog.class);
        verify(repository).saveAndFlush(captor.capture());
        assertThat(captor.getValue().getReason()).hasSize(AdminAuditService.MAX_REASON_LENGTH);
    }
}
