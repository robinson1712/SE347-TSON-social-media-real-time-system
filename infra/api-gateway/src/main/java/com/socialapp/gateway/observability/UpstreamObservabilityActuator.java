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
 * Surfaces minimal public upstream service status ({@code UP}/{@code DOWN} only) on
 * {@code /actuator/info} and {@code /actuator/health} without exposing internal error
 * diagnostics, correlation IDs or failing gateway liveness probes when an optional
 * downstream service is restarting.
 * <p>
 * Detailed upstream diagnostics ({@code lastError}, {@code lastRequestId}, latency,
 * recovery timestamps) are served solely on the {@code ADMIN}-only
 * {@code /actuator/upstreams} endpoint ({@link UpstreamDiagnosticsEndpoint}).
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
        observability.put("upstreamServices", summarizePublicStatuses());
        builder.withDetail("gateway", observability);
    }

    @Override
    public Mono<Health> health() {
        return Mono.fromSupplier(() -> {
            Map<String, Object> services = summarizePublicStatuses();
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

    private Map<String, Object> summarizePublicStatuses() {
        Map<String, Object> result = new LinkedHashMap<>();
        for (var entry : tracker.snapshot().entrySet()) {
            UpstreamHealthTracker.ServiceHealthSnapshot snapshot = entry.getValue();
            result.put(entry.getKey(), Map.of("status", snapshot.state().name()));
        }
        return result;
    }
}
