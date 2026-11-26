package com.socialapp.gateway.ratelimit;

import com.socialapp.gateway.observability.SensitiveDataMasker;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.core.ReactiveStringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import reactor.core.publisher.Mono;

import java.time.Clock;
import java.time.Duration;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Atomic Redis ZSET sliding-window rate limiter for {@code /api/auth/**}.
 * Executes a single Lua script per request so expiration, counting and admission
 * are linearizable across gateway instances, with an automatic fallback to
 * {@link InMemorySlidingWindowRateLimiter} if Redis is temporarily unreachable.
 */
public class RedisSlidingWindowRateLimiter implements AuthSlidingWindowRateLimiter {

    private static final Logger log = LoggerFactory.getLogger(RedisSlidingWindowRateLimiter.class);
    static final String KEY_PREFIX = "ratelimit:auth:sliding:";
    private static final Duration REDIS_TIMEOUT = Duration.ofMillis(1500);
    private static final long FALLBACK_LOG_INTERVAL_MS = 30_000L;

    @SuppressWarnings("rawtypes")
    static final DefaultRedisScript<List> SLIDING_WINDOW_SCRIPT = createScript();

    private final ReactiveStringRedisTemplate redisTemplate;
    private final InMemorySlidingWindowRateLimiter fallback;
    private final int maxRequests;
    private final Duration window;
    private final long windowMillis;
    private final Clock clock;
    private final String instanceId = UUID.randomUUID().toString().substring(0, 8);
    private final AtomicLong sequence = new AtomicLong();
    private final AtomicLong lastFallbackLogMillis = new AtomicLong(Long.MIN_VALUE);

    public RedisSlidingWindowRateLimiter(ReactiveStringRedisTemplate redisTemplate,
                                         InMemorySlidingWindowRateLimiter fallback,
                                         int maxRequests,
                                         Duration window,
                                         Clock clock) {
        this.redisTemplate = Objects.requireNonNull(redisTemplate, "redisTemplate is required");
        this.fallback = Objects.requireNonNull(fallback, "fallback is required");
        this.maxRequests = maxRequests;
        this.window = Objects.requireNonNull(window, "window is required");
        this.windowMillis = window.toMillis();
        this.clock = Objects.requireNonNull(clock, "clock is required");
    }

    @Override
    public Mono<RateLimitDecision> tryAcquire(String clientKey) {
        String safeKey = (clientKey == null || clientKey.isBlank()) ? "ip:unknown" : clientKey;
        long now = clock.millis();
        String member = now + ":" + instanceId + ":" + sequence.incrementAndGet();
        List<String> keys = List.of(KEY_PREFIX + safeKey);
        List<String> args = List.of(
                Long.toString(now),
                Long.toString(windowMillis),
                Integer.toString(maxRequests),
                member
        );

        return redisTemplate.execute(SLIDING_WINDOW_SCRIPT, keys, args)
                .next()
                .timeout(REDIS_TIMEOUT)
                .map(this::toDecision)
                .switchIfEmpty(Mono.defer(() -> fallback.tryAcquire(safeKey)))
                .onErrorResume(ex -> {
                    logFallbackWarning(ex);
                    return fallback.tryAcquire(safeKey);
                });
    }

    @Override
    public int maxRequests() {
        return maxRequests;
    }

    @Override
    public Duration window() {
        return window;
    }

    private RateLimitDecision toDecision(List<?> result) {
        if (result == null || result.size() < 3) {
            throw new IllegalStateException("Unexpected Redis sliding-window response");
        }
        long allowedFlag = toLong(result.get(0));
        int remaining = (int) Math.max(0L, toLong(result.get(1)));
        long retryAfterMs = toLong(result.get(2));
        if (allowedFlag == 1L) {
            return RateLimitDecision.allowed(maxRequests, remaining);
        }
        long retryAfterSeconds = Math.max(1L, (retryAfterMs + 999L) / 1000L);
        return RateLimitDecision.denied(maxRequests, retryAfterSeconds);
    }

    private static long toLong(Object value) {
        if (value instanceof Number number) {
            return number.longValue();
        }
        return Long.parseLong(String.valueOf(value));
    }

    private void logFallbackWarning(Throwable ex) {
        long now = clock.millis();
        long previous = lastFallbackLogMillis.get();
        if (previous == Long.MIN_VALUE || (now - previous) >= FALLBACK_LOG_INTERVAL_MS) {
            if (lastFallbackLogMillis.compareAndSet(previous, now)) {
                log.warn("Auth sliding-window Redis store unavailable ({}: {}); using local sliding-window fallback",
                        ex.getClass().getSimpleName(),
                        SensitiveDataMasker.mask(ex.getMessage()));
            }
        }
    }

    @SuppressWarnings("rawtypes")
    private static DefaultRedisScript<List> createScript() {
        DefaultRedisScript<List> script = new DefaultRedisScript<>();
        script.setResultType(List.class);
        script.setScriptText("""
                local key = KEYS[1]
                local now = tonumber(ARGV[1])
                local window = tonumber(ARGV[2])
                local maxRequests = tonumber(ARGV[3])
                local member = ARGV[4]

                local cutoff = now - window
                redis.call('ZREMRANGEBYSCORE', key, '-inf', cutoff)
                local current = redis.call('ZCARD', key)

                if current < maxRequests then
                    redis.call('ZADD', key, now, member)
                    redis.call('PEXPIRE', key, window + 1000)
                    return {1, maxRequests - current - 1, 0}
                else
                    local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
                    local retryAfterMs = window
                    if oldest and #oldest >= 2 then
                        local oldestScore = tonumber(oldest[2])
                        retryAfterMs = (oldestScore + window) - now
                        if retryAfterMs < 1 then
                            retryAfterMs = 1
                        end
                    end
                    return {0, 0, retryAfterMs}
                end
                """);
        return script;
    }
}
