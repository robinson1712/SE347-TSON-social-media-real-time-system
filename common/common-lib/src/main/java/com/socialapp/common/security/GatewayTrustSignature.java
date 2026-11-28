package com.socialapp.common.security;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.Base64;

/**
 * Proof that the X-User-Id / X-User-Roles headers were written by api-gateway after it
 * validated the caller's JWT. The gateway signs {@code userId|roles|timestamp} with an
 * HMAC-SHA256 key derived from the shared JWT secret; {@link HeaderAuthFilter} recomputes
 * it, so a request sent straight to a service port cannot claim an identity.
 *
 * The key is derived (not the JWT secret itself) so a leaked signature never helps to
 * forge a JWT, and every deployment that already shares JWT_SECRET gets the check
 * without a new secret to distribute.
 */
public final class GatewayTrustSignature {

    public static final String SIGNATURE_HEADER = "X-Gateway-Auth";
    public static final String TIMESTAMP_HEADER = "X-Gateway-Timestamp";
    /** Accepted clock difference between gateway and service hosts. */
    public static final long MAX_SKEW_SECONDS = 300;

    private static final String ALGORITHM = "HmacSHA256";
    private static final String KEY_CONTEXT = "socialapp-gateway-trust:";

    private final byte[] key;

    public GatewayTrustSignature(String sharedSecret) {
        if (sharedSecret == null || sharedSecret.isBlank()) {
            throw new IllegalArgumentException("Gateway trust secret must not be blank");
        }
        this.key = (KEY_CONTEXT + sharedSecret).getBytes(StandardCharsets.UTF_8);
    }

    public String sign(String userId, String roles, long epochSeconds) {
        try {
            Mac mac = Mac.getInstance(ALGORITHM);
            mac.init(new SecretKeySpec(key, ALGORITHM));
            byte[] digest = mac.doFinal(payload(userId, roles, epochSeconds).getBytes(StandardCharsets.UTF_8));
            return Base64.getUrlEncoder().withoutPadding().encodeToString(digest);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("HmacSHA256 unavailable", e);
        }
    }

    /**
     * True only when the signature matches these exact header values and the timestamp
     * is within {@link #MAX_SKEW_SECONDS} of {@code nowEpochSeconds}.
     */
    public boolean verify(String userId, String roles, String timestamp, String signature, long nowEpochSeconds) {
        if (userId == null || timestamp == null || signature == null) {
            return false;
        }
        long issued;
        try {
            issued = Long.parseLong(timestamp.trim());
        } catch (NumberFormatException e) {
            return false;
        }
        if (Math.abs(nowEpochSeconds - issued) > MAX_SKEW_SECONDS) {
            return false;
        }
        byte[] expected = sign(userId, roles, issued).getBytes(StandardCharsets.UTF_8);
        return MessageDigest.isEqual(expected, signature.trim().getBytes(StandardCharsets.UTF_8));
    }

    private static String payload(String userId, String roles, long epochSeconds) {
        return userId + "|" + (roles == null ? "" : roles) + "|" + epochSeconds;
    }
}
