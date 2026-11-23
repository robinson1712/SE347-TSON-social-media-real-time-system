package com.socialapp.auth.reset;
import com.socialapp.auth.entity.AccountStatus;
import com.socialapp.auth.repository.AccountRepository;
import com.socialapp.auth.repository.RefreshTokenRepository;
import com.socialapp.common.exception.ApiException;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.time.Clock;
import java.util.Locale;
import java.time.Instant;
import java.util.concurrent.RejectedExecutionException;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;
import org.springframework.transaction.support.TransactionTemplate;
@Service
@RequiredArgsConstructor
@Slf4j
public class PasswordResetService {
    private static final SecureRandom RANDOM=new SecureRandom();
    private final AccountRepository accounts;
    private final RefreshTokenRepository refreshTokens;
    private final PasswordResetOtpRepository otps;
    private final PasswordEncoder encoder;
    private final PasswordResetPolicy policy;
    private final SmtpOtpDelivery mail;
    private final Clock passwordResetClock;
    private final ThreadPoolTaskExecutor passwordResetExecutor;
    private final TransactionTemplate passwordResetTransactions;
    private final PasswordResetRequestLimiter requestLimiter;

    public void request(String email) {
        configured();
        if (!requestLimiter.allow(email)) return;
        try {
            // Account lookup and BCrypt also stay off the HTTP path, including for unknown emails.
            passwordResetExecutor.execute(() -> {
                try {
                    Delivery delivery=passwordResetTransactions.execute(status -> issue(email.trim()));
                    // TransactionTemplate has completed commit and released the DB connection/lock.
                    if (delivery!=null) mail.send(delivery.email(),delivery.code(),delivery.expiresAt());
                } catch (RuntimeException ex) {
                    // SMTP/SQL exception text may contain credentials, recipient or OTP. Never log it.
                    log.warn("Password reset background request could not be completed");
                }
            });
        } catch (RejectedExecutionException ex) {
            // Saturation has the same response for every email and never runs work on the caller.
            log.debug("Password reset request queue is full");
        }
    }

    private Delivery issue(String email) {
        var account=accounts.findByEmailForSignInForUpdate(email);
        if (account.isEmpty() || account.get().getStatus()!=AccountStatus.ACTIVE) return null;
        String id=account.get().getId();
        var previous=otps.findById(id);
        var now=passwordResetClock.instant();
        // One email per configured validity window; repeat requests cannot reset the failure budget.
        if (previous.isPresent() && previous.get().getExpiresAt().isAfter(now)) return null;
        String code=String.format(Locale.ROOT,"%06d",RANDOM.nextInt(1_000_000));
        var row=previous.orElseGet(PasswordResetOtp::new);
        row.setAccountId(id); row.setCodeHash(encoder.encode(code));
        row.setExpiresAt(now.plus(policy.getOtpTtl())); row.setFailedAttempts(0); row.setUsed(false);
        otps.saveAndFlush(row);
        return new Delivery(account.get().getEmail(),code,row.getExpiresAt());
    }

    private record Delivery(String email, String code, Instant expiresAt) {
        @Override public String toString() { return "Delivery[REDACTED]"; }
    }

    @Transactional(noRollbackFor=OtpRejectedException.class)
    public void reset(String email,String code,String newPassword) {
        configured();
        if (newPassword==null || newPassword.isBlank() || newPassword.length()<8 || newPassword.getBytes(StandardCharsets.UTF_8).length>72)
            throw new ApiException(HttpStatus.BAD_REQUEST,"Mật khẩu cần ít nhất 8 ký tự và tối đa 72 byte UTF-8");
        var account=accounts.findByEmailForSignInForUpdate(email);
        if (account.isEmpty() || account.get().getStatus()!=AccountStatus.ACTIVE) throw invalid();
        var row=otps.findById(account.get().getId()).orElseThrow(this::invalid);
        if (row.isUsed() || !row.getExpiresAt().isAfter(passwordResetClock.instant())) throw invalid();
        if (row.getFailedAttempts()>=policy.getMaxAttempts()) throw limited();
        if (code==null || !encoder.matches(code,row.getCodeHash())) {
            row.setFailedAttempts(row.getFailedAttempts()+1); otps.saveAndFlush(row);
            if (row.getFailedAttempts()>=policy.getMaxAttempts()) throw limited();
            throw invalid();
        }
        if (encoder.matches(newPassword,account.get().getPasswordHash()))
            throw new ApiException(HttpStatus.BAD_REQUEST,"Mật khẩu mới phải khác mật khẩu hiện tại");
        account.get().setPasswordHash(encoder.encode(newPassword));
        accounts.saveAndFlush(account.get()); row.setUsed(true); otps.saveAndFlush(row);
        refreshTokens.revokeAllForAccount(account.get().getId());
    }
    private void configured() {
        if (!policy.ready() || !mail.ready()) throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE,"Chức năng đặt lại mật khẩu chưa được cấu hình đầy đủ");
    }
    private OtpRejectedException invalid() { return new OtpRejectedException(HttpStatus.BAD_REQUEST); }
    private OtpRejectedException limited() { return new OtpRejectedException(HttpStatus.TOO_MANY_REQUESTS); }
}
