package com.socialapp.gateway.observability;

import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.Instant;
import java.util.Collections;
import java.util.Map;
import java.util.Optional;
import java.util.TreeMap;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Tracks downstream service availability observed through gateway traffic,
 * exposing state transitions ({@code UP -> DOWN} and {@code DOWN -> UP})
 * correlated by request ID and latency without storing sensitive payloads.
 */
@Component
public class UpstreamHealthTracker {

    public enum State {
        UP,
        DOWN
    }

    public enum Transition {
        NONE,
        DEGRADED_TO_DOWN,
        RECOVERED_TO_UP
    }

    public record ServiceHealthSnapshot(
            String service,
            State state,
            int consecutiveFailures,
            int lastStatusCode,
            String lastRequestId,
            long lastDurationMs,
            Instant lastUpdatedAt,
            Instant lastFailedAt,
            Instant lastRecoveredAt,
            String lastError
    ) {
    }

    private final Clock clock;
    private final ConcurrentHashMap<String, ServiceHealthSnapshot> states = new ConcurrentHashMap<>();

    public UpstreamHealthTracker(Clock clock) {
        this.clock = clock;
    }

    public Transition recordSuccess(String service, int statusCode, String requestId, long durationMs) {
        if (service == null || service.isBlank()) {
            return Transition.NONE;
        }
        Instant now = clock.instant();
        Transition[] transition = {Transition.NONE};
        states.compute(service, (key, previous) -> {
            boolean wasDown = previous != null && previous.state() == State.DOWN;
            if (wasDown) {
                transition[0] = Transition.RECOVERED_TO_UP;
            }
            Instant recoveredAt = wasDown ? now : (previous != null ? previous.lastRecoveredAt() : null);
            Instant failedAt = previous != null ? previous.lastFailedAt() : null;
            return new ServiceHealthSnapshot(
                    service,
                    State.UP,
                    0,
                    statusCode,
                    requestId,
                    Math.max(0L, durationMs),
                    now,
                    failedAt,
                    recoveredAt,
                    null
            );
        });
        return transition[0];
    }

    public Transition recordFailure(String service, int statusCode, String requestId, long durationMs, String errorReason) {
        if (service == null || service.isBlank()) {
            return Transition.NONE;
        }
        Instant now = clock.instant();
        String maskedError = SensitiveDataMasker.mask(errorReason);
        Transition[] transition = {Transition.NONE};
        states.compute(service, (key, previous) -> {
            if (previous == null || previous.state() != State.DOWN) {
                transition[0] = Transition.DEGRADED_TO_DOWN;
            }
            int failures = previous != null ? previous.consecutiveFailures() + 1 : 1;
            Instant recoveredAt = previous != null ? previous.lastRecoveredAt() : null;
            return new ServiceHealthSnapshot(
                    service,
                    State.DOWN,
                    failures,
                    statusCode,
                    requestId,
                    Math.max(0L, durationMs),
                    now,
                    now,
                    recoveredAt,
                    maskedError.isEmpty() ? null : maskedError
            );
        });
        return transition[0];
    }

    public Optional<ServiceHealthSnapshot> get(String service) {
        return Optional.ofNullable(states.get(service));
    }

    public Map<String, ServiceHealthSnapshot> snapshot() {
        return Collections.unmodifiableMap(new TreeMap<>(states));
    }

    public void clear() {
        states.clear();
    }
}
