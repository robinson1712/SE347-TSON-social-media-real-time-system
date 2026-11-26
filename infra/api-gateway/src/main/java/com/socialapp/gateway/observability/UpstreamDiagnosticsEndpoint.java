package com.socialapp.gateway.observability;

import org.springframework.boot.actuate.endpoint.annotation.Endpoint;
import org.springframework.boot.actuate.endpoint.annotation.ReadOperation;
import org.springframework.stereotype.Component;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * {@code ADMIN}-only Actuator endpoint ({@code /actuator/upstreams}) exposing detailed
 * downstream health diagnostics (sanitized {@code lastError}, {@code lastRequestId},
 * latency, failure counters and recovery timestamps).
 * <p>
 * Access is restricted to authenticated {@code ADMIN} callers by
 * {@code ActuatorAccessWebFilter} and {@code ActuatorAccessPolicy}.
 */
@Component
@Endpoint(id = "upstreams")
public class UpstreamDiagnosticsEndpoint {

    private final UpstreamHealthTracker tracker;

    public UpstreamDiagnosticsEndpoint(UpstreamHealthTracker tracker) {
        this.tracker = tracker;
    }

    @ReadOperation
    public Map<String, Object> upstreams() {
        Map<String, Object> services = new LinkedHashMap<>();
        long downCount = 0;
        for (var entry : tracker.snapshot().entrySet()) {
            UpstreamHealthTracker.ServiceHealthSnapshot s = entry.getValue();
            if (s.state() == UpstreamHealthTracker.State.DOWN) {
                downCount++;
            }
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
            services.put(entry.getKey(), item);
        }

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("trackedServices", services.size());
        payload.put("downServices", downCount);
        payload.put("upstreamServices", services);
        return payload;
    }
}
