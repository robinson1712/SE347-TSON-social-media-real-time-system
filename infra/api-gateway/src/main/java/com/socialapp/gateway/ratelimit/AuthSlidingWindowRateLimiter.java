package com.socialapp.gateway.ratelimit;

import reactor.core.publisher.Mono;

import java.time.Duration;

/**
 * Sliding-window rate limiter dedicated to the {@code /api/auth/**} route group.
 */
public interface AuthSlidingWindowRateLimiter {

    Mono<RateLimitDecision> tryAcquire(String clientKey);

    int maxRequests();

    Duration window();
}
