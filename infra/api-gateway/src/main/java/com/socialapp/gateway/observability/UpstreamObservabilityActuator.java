package com.socialapp.gateway.observability;

import com.socialapp.gateway.ratelimit.AuthSlidingWindowRateLimiter;
import org.springframework.boot.actuate.health.Health;
import org.springframework.boot.actuate.health.ReactiveHealthIndicator;
import org.springframework.boot.actuate.info.Info;
import org.springframework.boot.actuate.info.InfoContributor;
import org.springframework.stereotype.Component;
import reactor.core.publisher.Mono;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Surfaces sanitized upstream service health observations (UP/DOWN/recovery transitions,
 * latency and correlation IDs) on {@code /actuator/info} and {@code /actuator/health}
 * without exposing sensitive data or failing gateway liveness probes when an optional
 * downstream service is restarting.
 */
@Component("upstreamServices")
public class UpstreamObservabilityActuator implements InfoContributor, ReactiveHealthIndicator {

    private final UpstreamHealthTracker tracker;
    private final AuthSlidingWindowRateLimiter authRateLimiter;

    public UpstreamObservabilityActuator(UpstreamHealthTracker tracker,
                                         AuthSlidingWindowRateLimiter authRateLimiter) {
        this.tracker = tracker;
        this.authRateLimiter = authRateLimiter;
    }

    @Override
    public void contribute(Info.Builder builder) {
        Map<String, Object> authPolicy = new LinkedHashMap<>();
        authPolicy.put("maxRequests", authRateLimiter.maxRequests());
        authPolicy.put("windowSeconds", authRateLimiter.window().toSeconds());

        Map<String, Object> observability = new LinkedHashMap<>();
        observability.put("authRateLimit", authPolicy);
        observability.put("upstreamServices", summarizeServices());
        builder.withDetail("gateway", observability);
    }

    @Override
    public Mono<Health> health() {
        return Mono.fromSupplier(() -> {
            Map<String, Object> services = summarizeServices();
            long downCount = tracker.snapshot().values().stream()
                    .filter(s -> s.state() == UpstreamHealthTracker.State.DOWN)
                    .count();
            return Health.up()
                    .withDetail("trackedServices", services.size())
                    .withDetail("downServices", downCount)
                    .withDetail("services", services)
                    .build();
        });
    }

    private Map<String, Object> summarizeServices() {
        Map<String, Object> result = new LinkedHashMap<>();
        for (var entry : tracker.snapshot().entrySet()) {
            UpstreamHealthTracker.ServiceHealthSnapshot s = entry.getValue();
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("status", s.state().name());
            item.put("consecutiveFailures", s.consecutiveFailures());
            item.put("lastStatusCode", s.lastStatusCode());
            item.put("lastDurationMs", s.lastDurationMs());
            if (s.lastRequestId() != null) {
                item.put("lastRequestId", s.lastRequestId());
            }
            if (s.lastUpdatedAt() != null) {
                item.put("lastUpdatedAt", s.lastUpdatedAt().toString());
            }
            if (s.lastFailedAt() != null) {
                item.put("lastFailedAt", s.lastFailedAt().toString());
            }
            if (s.lastRecoveredAt() != null) {
                item.put("lastRecoveredAt", s.lastRecoveredAt().toString());
            }
            if (s.lastError() != null) {
                item.put("lastError", s.lastError());
            }
            result.put(entry.getKey(), item);
        }
        return result;
    }
}
