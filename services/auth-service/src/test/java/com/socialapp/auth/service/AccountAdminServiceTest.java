package com.socialapp.auth.service;

import com.socialapp.auth.dto.AccountStatusResponse;
import com.socialapp.auth.entity.Account;
import com.socialapp.auth.entity.AccountStatus;
import com.socialapp.auth.repository.AccountRepository;
import com.socialapp.auth.repository.RefreshTokenRepository;
import com.socialapp.auth.security.RevokedAccountRegistry;
import com.socialapp.common.event.AdminAuditEvent;
import com.socialapp.common.event.KafkaTopics;
import com.socialapp.common.exception.CodedApiException;
import com.socialapp.common.exception.UnauthorizedException;
import com.socialapp.common.security.CurrentUserContext;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.kafka.core.KafkaTemplate;

import java.sql.SQLException;
import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class AccountAdminServiceTest {

    private AccountRepository accounts;
    private RefreshTokenRepository refreshTokens;
    private RevokedAccountRegistry revoked;
    private KafkaTemplate<String, Object> kafka;
    private AccountAdminService service;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        accounts = mock(AccountRepository.class);
        refreshTokens = mock(RefreshTokenRepository.class);
        revoked = mock(RevokedAccountRegistry.class);
        kafka = mock(KafkaTemplate.class);
        service = new AccountAdminService(accounts, refreshTokens, revoked, kafka);
    }

    @AfterEach
    void clearUser() {
        CurrentUserContext.clearForTests();
    }

    private static Account account(String id, AccountStatus status) {
        return Account.builder().id(id).email(id + "@example.com").passwordHash("hash")
                .fullName("User " + id).phone("+84901234567").status(status)
                .roles(new java.util.ArrayList<>(List.of("USER"))).build();
    }

    private AdminAuditEvent publishedAudit() {
        ArgumentCaptor<Object> captor = ArgumentCaptor.forClass(Object.class);
        verify(kafka).send(eq(KafkaTopics.ADMIN_AUDIT), anyString(), captor.capture());
        return (AdminAuditEvent) captor.getValue();
    }

    @Test
    void ban_activeAccount_setsBannedRevokesRefreshTokensAndGatewayAccess() {
        CurrentUserContext.setForTests("admin-1", List.of("USER", "ADMIN"));
        Account target = account("user-1", AccountStatus.ACTIVE);
        when(accounts.findByIdForUpdate("user-1")).thenReturn(Optional.of(target));
        when(refreshTokens.revokeAllForAccount("user-1")).thenReturn(2);

        AccountStatusResponse response = service.ban("user-1", "spam");

        assertThat(response.status()).isEqualTo(AccountStatus.BANNED);
        assertThat(target.getStatus()).isEqualTo(AccountStatus.BANNED);
        verify(accounts).saveAndFlush(target);
        verify(refreshTokens).revokeAllForAccount("user-1");
        verify(revoked).markRevoked("user-1");
        verify(accounts, never()).delete(any());

        AdminAuditEvent audit = publishedAudit();
        assertThat(audit.actorId()).isEqualTo("admin-1");
        assertThat(audit.action()).isEqualTo(AccountAdminService.ACTION_BAN);
        assertThat(audit.targetType()).isEqualTo("ACCOUNT");
        assertThat(audit.targetId()).isEqualTo("user-1");
        assertThat(audit.outcome()).isEqualTo(AdminAuditEvent.OUTCOME_SUCCESS);
        assertThat(audit.reason()).isEqualTo("spam");
        assertThat(audit.occurredAt()).isNotNull();
        // Audit carries ids and the admin's reason only — no email, phone, password hash or token.
        assertThat(audit.toString()).doesNotContain("example.com", "+84901234567", "hash");
    }

    @Test
    void ban_byNonAdmin_isDeniedAndChangesNothing() {
        CurrentUserContext.setForTests("user-2", List.of("USER"));

        assertThatThrownBy(() -> service.ban("user-1", "spam"))
                .isInstanceOf(CodedApiException.class)
                .extracting("code").isEqualTo("PERMISSION_DENIED");

        verify(accounts, never()).findByIdForUpdate(any());
        verify(refreshTokens, never()).revokeAllForAccount(any());
        verify(revoked, never()).markRevoked(any());
        assertThat(publishedAudit().outcome()).isEqualTo(AdminAuditEvent.OUTCOME_DENIED);
    }

    @Test
    void ban_unauthenticated_isRejected() {
        assertThatThrownBy(() -> service.ban("user-1", "spam")).isInstanceOf(UnauthorizedException.class);
        verify(accounts, never()).findByIdForUpdate(any());
    }

    @Test
    void ban_self_isRejected() {
        CurrentUserContext.setForTests("admin-1", List.of("USER", "ADMIN"));

        assertThatThrownBy(() -> service.ban("admin-1", "oops"))
                .isInstanceOf(CodedApiException.class)
                .extracting("code").isEqualTo("CANNOT_BAN_SELF");
        verify(accounts, never()).saveAndFlush(any());
        assertThat(publishedAudit().outcome()).isEqualTo(AdminAuditEvent.OUTCOME_FAILED);
    }

    @Test
    void ban_alreadyBanned_isConflictAndAuditedAsFailure() {
        CurrentUserContext.setForTests("admin-1", List.of("USER", "ADMIN"));
        when(accounts.findByIdForUpdate("user-1")).thenReturn(Optional.of(account("user-1", AccountStatus.BANNED)));

        assertThatThrownBy(() -> service.ban("user-1", "again"))
                .isInstanceOf(CodedApiException.class)
                .satisfies(ex -> {
                    assertThat(((CodedApiException) ex).getStatus()).isEqualTo(HttpStatus.CONFLICT);
                    assertThat(((CodedApiException) ex).getCode()).isEqualTo("ACCOUNT_ALREADY_BANNED");
                });

        verify(refreshTokens, never()).revokeAllForAccount(any());
        AdminAuditEvent audit = publishedAudit();
        assertThat(audit.outcome()).isEqualTo(AdminAuditEvent.OUTCOME_FAILED);
        assertThat(audit.detail()).isEqualTo("ACCOUNT_ALREADY_BANNED");
    }

    @Test
    void ban_missingAccount_isNotFound() {
        CurrentUserContext.setForTests("admin-1", List.of("USER", "ADMIN"));
        when(accounts.findByIdForUpdate("ghost")).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.ban("ghost", "spam"))
                .isInstanceOf(CodedApiException.class)
                .extracting("code").isEqualTo("ACCOUNT_NOT_FOUND");
    }

    @Test
    void unban_bannedAccount_reactivatesAndClearsGatewayRevocation() {
        CurrentUserContext.setForTests("admin-1", List.of("USER", "ADMIN"));
        Account target = account("user-1", AccountStatus.BANNED);
        when(accounts.findByIdForUpdate("user-1")).thenReturn(Optional.of(target));

        AccountStatusResponse response = service.unban("user-1", "appeal accepted");

        assertThat(response.status()).isEqualTo(AccountStatus.ACTIVE);
        assertThat(target.getStatus()).isEqualTo(AccountStatus.ACTIVE);
        verify(revoked).clear("user-1");
        AdminAuditEvent audit = publishedAudit();
        assertThat(audit.action()).isEqualTo(AccountAdminService.ACTION_UNBAN);
        assertThat(audit.outcome()).isEqualTo(AdminAuditEvent.OUTCOME_SUCCESS);
    }

    @Test
    void unban_activeAccount_isConflict() {
        CurrentUserContext.setForTests("admin-1", List.of("USER", "ADMIN"));
        when(accounts.findByIdForUpdate("user-1")).thenReturn(Optional.of(account("user-1", AccountStatus.ACTIVE)));

        assertThatThrownBy(() -> service.unban("user-1", "noop"))
                .isInstanceOf(CodedApiException.class)
                .extracting("code").isEqualTo("ACCOUNT_NOT_BANNED");
        verify(revoked, never()).clear(any());
    }

    @Test
    void unban_whenPhoneTakenByAnotherActiveAccount_isConflict() {
        CurrentUserContext.setForTests("admin-1", List.of("USER", "ADMIN"));
        when(accounts.findByIdForUpdate("user-1")).thenReturn(Optional.of(account("user-1", AccountStatus.BANNED)));
        when(accounts.saveAndFlush(any())).thenThrow(new DataIntegrityViolationException("dup",
                new SQLException("duplicate key value violates unique constraint \"uk_accounts_active_phone\"")));

        assertThatThrownBy(() -> service.unban("user-1", "appeal"))
                .isInstanceOf(CodedApiException.class)
                .extracting("code").isEqualTo("PHONE_ALREADY_IN_USE");
        verify(revoked, never()).clear(any());
    }

    @Test
    void ban_whenAuditPipelineFails_stillBans() {
        CurrentUserContext.setForTests("admin-1", List.of("USER", "ADMIN"));
        when(accounts.findByIdForUpdate("user-1")).thenReturn(Optional.of(account("user-1", AccountStatus.ACTIVE)));
        when(kafka.send(anyString(), anyString(), any())).thenThrow(new IllegalStateException("kafka down"));

        assertThat(service.ban("user-1", "spam").status()).isEqualTo(AccountStatus.BANNED);
        verify(revoked).markRevoked("user-1");
    }
}
