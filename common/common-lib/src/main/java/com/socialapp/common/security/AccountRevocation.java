package com.socialapp.common.security;

/**
 * Shared Redis key contract for accounts whose access must stop before their
 * current access tokens expire. auth-service sets the key when an admin bans an
 * account (TTL = access-token lifetime, after which no pre-ban token is still
 * valid) and deletes it on unban; api-gateway rejects requests whose user id
 * has the key.
 */
public final class AccountRevocation {

    public static final String KEY_PREFIX = "auth:revoked-account:";

    private AccountRevocation() {
    }

    public static String key(String accountId) {
        return KEY_PREFIX + accountId;
    }
}
