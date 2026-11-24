package com.socialapp.auth.reset;

import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
import java.util.Map;

/**
 * Wrong current-password attempts per account. Uses the approved OTP thresholds
 * (max wrong attempts inside one OTP validity window) so both flows share one policy.
 */
@Component
@RequiredArgsConstructor
public class PasswordChangeAttemptLimiter {
    private static final int FALLBACK_MAX_ATTEMPTS = 5;
    private static final Duration FALLBACK_WINDOW = Duration.ofMinutes(10);
    private final Clock passwordResetClock;
    private final PasswordResetPolicy policy;
    private final Map<String, Window> windows = new HashMap<>();

    // ponytail: per-instance state for the current single auth runtime;
    // move to Redis if auth-service is scaled to multiple instances.
    public synchronized boolean blocked(String accountId) {
        Window window = active(accountId);
        return window != null && window.failures >= maxAttempts();
    }

    public synchronized void recordFailure(String accountId) {
        Window window = active(accountId);
        if (window == null) {
            window = new Window(passwordResetClock.instant().plus(window()));
            windows.put(accountId, window);
        }
        window.failures++;
    }

    public synchronized void clear(String accountId) { windows.remove(accountId); }

    private Window active(String accountId) {
        Instant now = passwordResetClock.instant();
        windows.values().removeIf(window -> !window.until.isAfter(now));
        return windows.get(accountId);
    }

    private int maxAttempts() { return policy.ready() ? policy.getMaxAttempts() : FALLBACK_MAX_ATTEMPTS; }
    private Duration window() { return policy.ready() ? policy.getOtpTtl() : FALLBACK_WINDOW; }

    private static final class Window {
        final Instant until;
        int failures;
        Window(Instant until) { this.until = until; }
    }
}
