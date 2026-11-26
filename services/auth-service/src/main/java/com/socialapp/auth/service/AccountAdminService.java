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
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * Admin ban/unban. A ban keeps every row (account, posts, history) and only changes the
 * status: login and refresh then fail, all refresh tokens are revoked in the same
 * transaction, and the gateway is told to drop the account's still-valid access tokens.
 * Every attempt is published to admin-audit-events for moderation-service's audit log.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class AccountAdminService {

    public static final String ACTION_BAN = "ACCOUNT_BAN";
    public static final String ACTION_UNBAN = "ACCOUNT_UNBAN";
    static final String TARGET_ACCOUNT = "ACCOUNT";
    static final String SOURCE = "auth-service";
    private static final String ADMIN_ROLE = "ADMIN";
    private static final String ACTIVE_PHONE_UNIQUE_INDEX = "uk_accounts_active_phone";

    private final AccountRepository accounts;
    private final RefreshTokenRepository refreshTokens;
    private final RevokedAccountRegistry revokedAccounts;
    private final KafkaTemplate<String, Object> kafkaTemplate;

    @Transactional
    public AccountStatusResponse ban(String accountId, String reason) {
        String actorId = requireAdmin(ACTION_BAN, accountId);
        if (actorId.equals(accountId)) {
            throw fail(actorId, ACTION_BAN, accountId, reason,
                    HttpStatus.BAD_REQUEST, "CANNOT_BAN_SELF", "Admins cannot ban their own account");
        }
        Account account = lockAccount(actorId, ACTION_BAN, accountId, reason);
        if (account.getStatus() == AccountStatus.BANNED) {
            throw fail(actorId, ACTION_BAN, accountId, reason,
                    HttpStatus.CONFLICT, "ACCOUNT_ALREADY_BANNED", "Account is already banned");
        }

        account.setStatus(AccountStatus.BANNED);
        accounts.saveAndFlush(account);
        int revoked = refreshTokens.revokeAllForAccount(accountId);

        afterCommit(() -> {
            revokedAccounts.markRevoked(accountId);
            publish(actorId, ACTION_BAN, accountId, AdminAuditEvent.OUTCOME_SUCCESS, reason,
                    "REFRESH_TOKENS_REVOKED:" + revoked);
        });
        return new AccountStatusResponse(accountId, AccountStatus.BANNED);
    }

    @Transactional
    public AccountStatusResponse unban(String accountId, String reason) {
        String actorId = requireAdmin(ACTION_UNBAN, accountId);
        Account account = lockAccount(actorId, ACTION_UNBAN, accountId, reason);
        if (account.getStatus() == AccountStatus.ACTIVE) {
            throw fail(actorId, ACTION_UNBAN, accountId, reason,
                    HttpStatus.CONFLICT, "ACCOUNT_NOT_BANNED", "Account is not banned");
        }

        account.setStatus(AccountStatus.ACTIVE);
        try {
            // Only ACTIVE accounts hold their phone number uniquely; another account may have
            // registered it while this one was banned.
            accounts.saveAndFlush(account);
        } catch (DataIntegrityViolationException duplicate) {
            String detail = String.valueOf(duplicate.getMostSpecificCause().getMessage());
            if (!detail.contains(ACTIVE_PHONE_UNIQUE_INDEX)) {
                throw duplicate;
            }
            throw fail(actorId, ACTION_UNBAN, accountId, reason,
                    HttpStatus.CONFLICT, "PHONE_ALREADY_IN_USE", "Phone number is now used by another active account");
        }

        afterCommit(() -> {
            revokedAccounts.clear(accountId);
            publish(actorId, ACTION_UNBAN, accountId, AdminAuditEvent.OUTCOME_SUCCESS, reason, null);
        });
        return new AccountStatusResponse(accountId, AccountStatus.ACTIVE);
    }

    private Account lockAccount(String actorId, String action, String accountId, String reason) {
        return accounts.findByIdForUpdate(accountId)
                .orElseThrow(() -> fail(actorId, action, accountId, reason,
                        HttpStatus.NOT_FOUND, "ACCOUNT_NOT_FOUND", "Account not found"));
    }

    private String requireAdmin(String action, String accountId) {
        String actorId = CurrentUserContext.getUserId();
        if (actorId == null) {
            throw new UnauthorizedException("Authentication required");
        }
        List<String> roles = CurrentUserContext.getRoles();
        if (roles == null || !roles.contains(ADMIN_ROLE)) {
            publish(actorId, action, accountId, AdminAuditEvent.OUTCOME_DENIED, null, "PERMISSION_DENIED");
            throw CodedApiException.permissionDenied("Admin access required");
        }
        return actorId;
    }

    private CodedApiException fail(String actorId, String action, String accountId, String reason,
                                   HttpStatus status, String code, String message) {
        publish(actorId, action, accountId, AdminAuditEvent.OUTCOME_FAILED, reason, code);
        return new CodedApiException(status, code, message);
    }

    private void publish(String actorId, String action, String accountId, String outcome, String reason, String detail) {
        AdminAuditEvent event = new AdminAuditEvent(UUID.randomUUID().toString(), actorId, action,
                TARGET_ACCOUNT, accountId, outcome, reason, detail, SOURCE, Instant.now());
        try {
            kafkaTemplate.send(KafkaTopics.ADMIN_AUDIT, accountId, event);
        } catch (RuntimeException ex) {
            // The admin action itself must not fail because the audit pipeline is down.
            log.error("Could not publish admin audit event {} for {} on account {}: {}",
                    event.eventId(), action, accountId, ex.getClass().getSimpleName());
        }
    }

    // Redis revocation and the SUCCESS audit must only reflect a status change that committed.
    private static void afterCommit(Runnable action) {
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    action.run();
                }
            });
        } else {
            action.run();
        }
    }
}
