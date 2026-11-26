package com.socialapp.gateway.ratelimit;

import reactor.core.publisher.Mono;

import java.time.Clock;
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.Objects;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Exact sliding-window log rate limiter backed by per-client timestamp queues.
 * Uses an injectable {@link Clock} for deterministic testing and serves both as
 * the standalone local store and as the resilient fallback when Redis is unavailable.
 */
public class InMemorySlidingWindowRateLimiter implements AuthSlidingWindowRateLimiter {

    private static final int CLEANUP_THRESHOLD = 10_000;
    private static final int CLEANUP_INTERVAL_OPS = 256;

    private final int maxRequests;
    private final Duration window;
    private final long windowMillis;
    private final Clock clock;
    private final ConcurrentHashMap<String, ArrayDeque<Long>> buckets = new ConcurrentHashMap<>();
    private final AtomicLong operations = new AtomicLong();

    public InMemorySlidingWindowRateLimiter(int maxRequests, Duration window, Clock clock) {
        if (maxRequests <= 0) {
            throw new IllegalArgumentException("maxRequests must be positive");
        }
        Objects.requireNonNull(window, "window is required");
        if (window.isNegative() || window.isZero()) {
            throw new IllegalArgumentException("window must be positive");
        }
        this.maxRequests = maxRequests;
        this.window = window;
        this.windowMillis = window.toMillis();
        this.clock = Objects.requireNonNull(clock, "clock is required");
    }

    @Override
    public Mono<RateLimitDecision> tryAcquire(String clientKey) {
        return Mono.fromSupplier(() -> evaluate(clientKey));
    }

    public RateLimitDecision evaluate(String clientKey) {
        String key = (clientKey == null || clientKey.isBlank()) ? "ip:unknown" : clientKey;
        long now = clock.millis();
        long cutoff = now - windowMillis;

        if ((operations.incrementAndGet() % CLEANUP_INTERVAL_OPS == 0) && buckets.size() > CLEANUP_THRESHOLD) {
            evictExpiredBuckets(cutoff);
        }

        RateLimitDecision[] holder = new RateLimitDecision[1];
        buckets.compute(key, (ignored, existing) -> {
            ArrayDeque<Long> timestamps = existing != null ? existing : new ArrayDeque<>(maxRequests);
            while (!timestamps.isEmpty() && timestamps.peekFirst() <= cutoff) {
                timestamps.pollFirst();
            }
            if (timestamps.size() < maxRequests) {
                timestamps.addLast(now);
                holder[0] = RateLimitDecision.allowed(maxRequests, maxRequests - timestamps.size());
            } else {
                long oldest = timestamps.peekFirst();
                long retryAfterMs = Math.max(1L, (oldest + windowMillis) - now);
                long retryAfterSeconds = Math.max(1L, (retryAfterMs + 999L) / 1000L);
                holder[0] = RateLimitDecision.denied(maxRequests, retryAfterSeconds);
            }
            return timestamps.isEmpty() ? null : timestamps;
        });
        return holder[0];
    }

    @Override
    public int maxRequests() {
        return maxRequests;
    }

    @Override
    public Duration window() {
        return window;
    }

    public void clear() {
        buckets.clear();
    }

    private void evictExpiredBuckets(long cutoff) {
        for (String key : buckets.keySet()) {
            buckets.computeIfPresent(key, (ignored, timestamps) -> {
                while (!timestamps.isEmpty() && timestamps.peekFirst() <= cutoff) {
                    timestamps.pollFirst();
                }
                return timestamps.isEmpty() ? null : timestamps;
            });
        }
    }
}
