package com.socialapp.auth.reset;

import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.Instant;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.Locale;
import java.util.Map;

/** Admission before account lookup; throttling never changes the public response. */
@Component
@RequiredArgsConstructor
public class PasswordResetRequestLimiter {
    private final Clock passwordResetClock;
    private final Map<String, Window> windows = new HashMap<>();

    // ponytail: bounded per-instance admission for the current single auth runtime;
    // use the existing Redis infrastructure if auth is scaled to multiple instances.
    public synchronized boolean allow(String email) {
        Instant now = passwordResetClock.instant();
        windows.values().removeIf(window -> !window.until.isAfter(now));
        String key = key(email);
        Window window = windows.get(key);
        if (window == null) {
            if (windows.size() >= 10_000) return false;
            window = new Window(now.plusSeconds(60));
            windows.put(key, window);
        }
        if (window.count >= 3) return false;
        window.count++;
        return true;
    }

    private String key(String email) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                .digest(email.trim().toLowerCase(Locale.ROOT).getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException ex) { throw new IllegalStateException(ex); }
    }

    private static final class Window {
        final Instant until;
        int count;
        Window(Instant until) { this.until = until; }
    }
}
