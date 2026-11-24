package com.socialapp.auth.reset;

import com.socialapp.auth.dto.AuthResponse;
import com.socialapp.auth.entity.AccountStatus;
import com.socialapp.auth.repository.AccountRepository;
import com.socialapp.auth.repository.RefreshTokenRepository;
import com.socialapp.auth.service.AuthService;
import com.socialapp.common.exception.ApiException;
import com.socialapp.common.exception.UnauthorizedException;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Session revocation policy (shared with OTP reset): every refresh token issued before
 * the change is revoked, so no old session can obtain a new access token. Access tokens
 * already issued stay valid only until their short expiry (jwt.access-expiration-ms).
 * The caller of an in-session change receives a fresh session so it stays signed in.
 */
@Service
@RequiredArgsConstructor
public class PasswordChangeService {
    private final AccountRepository accounts;
    private final RefreshTokenRepository refreshTokens;
    private final PasswordResetOtpRepository otps;
    private final PasswordEncoder encoder;
    private final PasswordChangeAttemptLimiter limiter;
    private final AuthService authService;
    private final java.time.Clock passwordResetClock;

    @Transactional
    public AuthResponse change(String accountId, String currentPassword, String newPassword) {
        if (accountId == null) throw new UnauthorizedException("Not authenticated");
        if (limiter.blocked(accountId)) throw limited();
        NewPasswordRule.require(newPassword);
        var account = accounts.findByIdForUpdate(accountId)
                .filter(found -> found.getStatus() == AccountStatus.ACTIVE)
                .orElseThrow(() -> new UnauthorizedException("Not authenticated"));
        // Concurrent requests can all pass the check above; failures recorded while they
        // waited for the row lock must still stop them before the password is compared.
        if (limiter.blocked(accountId)) throw limited();
        if (currentPassword == null || !encoder.matches(currentPassword, account.getPasswordHash())) {
            // Same budget as OTP: maxAttempts wrong answers are rejected, later attempts are throttled.
            limiter.recordFailure(accountId);
            throw new ApiException(HttpStatus.BAD_REQUEST, "Mật khẩu hiện tại không đúng");
        }
        if (encoder.matches(newPassword, account.getPasswordHash())) throw NewPasswordRule.sameAsCurrent();
        account.setPasswordHash(encoder.encode(newPassword));
        accounts.saveAndFlush(account);
        refreshTokens.revokeAllForAccount(accountId);
        // A reset code issued for the old password must not outlive it.
        // Expiring it as well lets the user request a fresh code right away if needed.
        otps.findById(accountId).ifPresent(otp -> {
            otp.setUsed(true);
            if (otp.getExpiresAt().isAfter(passwordResetClock.instant())) otp.setExpiresAt(passwordResetClock.instant());
            otps.saveAndFlush(otp);
        });
        limiter.clear(accountId);
        return authService.startSession(account);
    }

    private ApiException limited() {
        return new ApiException(HttpStatus.TOO_MANY_REQUESTS, "Đã nhập sai mật khẩu hiện tại quá số lần cho phép, vui lòng thử lại sau");
    }
}
