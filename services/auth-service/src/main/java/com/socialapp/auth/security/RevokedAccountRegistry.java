package com.socialapp.auth.security;

import com.socialapp.common.security.AccountRevocation;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;

import java.time.Duration;

/**
 * Tells api-gateway to stop accepting access tokens of a banned account right away,
 * instead of waiting for them to expire. Login and refresh are blocked by the account
 * status in the database regardless; this only closes the access-token window.
 * If Redis is unavailable the ban still holds and old access tokens expire on their own.
 */
@Slf4j
@Component
public class RevokedAccountRegistry {

    /** Covers clock skew between auth-service and the gateway. */
    private static final Duration TTL_MARGIN = Duration.ofMinutes(1);

    private final ObjectProvider<StringRedisTemplate> redis;
    private final Duration ttl;

    public RevokedAccountRegistry(ObjectProvider<StringRedisTemplate> redis,
                                  @Value("${jwt.access-expiration-ms:900000}") long accessTokenExpirationMs) {
        this.redis = redis;
        this.ttl = Duration.ofMillis(accessTokenExpirationMs).plus(TTL_MARGIN);
    }

    public void markRevoked(String accountId) {
        StringRedisTemplate template = redis.getIfAvailable();
        if (template == null) {
            log.warn("Redis not configured; access tokens of banned account {} stay valid until they expire", accountId);
            return;
        }
        try {
            template.opsForValue().set(AccountRevocation.key(accountId), "1", ttl);
        } catch (RuntimeException ex) {
            log.warn("Could not publish revocation of account {} to Redis ({}); access tokens expire within {}",
                    accountId, ex.getClass().getSimpleName(), ttl);
        }
    }

    public void clear(String accountId) {
        StringRedisTemplate template = redis.getIfAvailable();
        if (template == null) {
            return;
        }
        try {
            template.delete(AccountRevocation.key(accountId));
        } catch (RuntimeException ex) {
            log.warn("Could not clear revocation of account {} in Redis ({}); it expires within {}",
                    accountId, ex.getClass().getSimpleName(), ttl);
        }
    }
}
