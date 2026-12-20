package com.socialapp.common.security;

import io.jsonwebtoken.Claims;
import io.jsonwebtoken.JwtException;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Component;

import javax.crypto.SecretKey;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Date;
import java.util.List;
import java.util.Set;
import java.util.UUID;

/**
 * Shared JWT issuing/validation logic. auth-service uses it to issue tokens,
 * api-gateway uses it to validate every incoming request.
 */
@Component
public class JwtTokenProvider {

    public static final String KNOWN_DEFAULT_SECRET =
            "change-this-social-app-jwt-secret-key-must-be-at-least-256-bits";

    private static final Set<String> NON_LOCAL_PROFILES = Set.of("cloud-free", "prod", "production");

    private final SecretKey signingKey;
    private final long accessTokenExpirationMs;
    private final long refreshTokenExpirationMs;

    public JwtTokenProvider(
            String secret,
            long accessTokenExpirationMs,
            long refreshTokenExpirationMs) {
        this(secret, accessTokenExpirationMs, refreshTokenExpirationMs, null);
    }

    @Autowired
    public JwtTokenProvider(
            @Value("${jwt.secret:" + KNOWN_DEFAULT_SECRET + "}") String secret,
            @Value("${jwt.access-expiration-ms:900000}") long accessTokenExpirationMs,
            @Value("${jwt.refresh-expiration-ms:604800000}") long refreshTokenExpirationMs,
            Environment environment) {
        validateSecret(secret, environment);
        this.signingKey = Keys.hmacShaKeyFor(secret.getBytes(StandardCharsets.UTF_8));
        this.accessTokenExpirationMs = accessTokenExpirationMs;
        this.refreshTokenExpirationMs = refreshTokenExpirationMs;
    }

    public static void validateSecret(String secret, Environment environment) {
        if (secret == null || secret.isBlank()) {
            throw new IllegalStateException("JWT secret must not be blank");
        }
        if (isNonLocalProfile(environment) && KNOWN_DEFAULT_SECRET.equals(secret.trim())) {
            throw new IllegalStateException(
                    "Default JWT_SECRET is forbidden when running with a non-local profile (cloud-free/prod)");
        }
    }

    public static boolean isNonLocalProfile(Environment environment) {
        if (environment == null) {
            return false;
        }
        return Arrays.stream(environment.getActiveProfiles())
                .filter(profile -> profile != null && !profile.isBlank())
                .map(profile -> profile.trim().toLowerCase())
                .anyMatch(NON_LOCAL_PROFILES::contains);
    }

    public String generateAccessToken(String userId, List<String> roles) {
        Date now = new Date();
        return Jwts.builder()
                .id(UUID.randomUUID().toString())
                .subject(userId)
                .claim("roles", roles)
                .claim("type", "access")
                .issuedAt(now)
                .expiration(new Date(now.getTime() + accessTokenExpirationMs))
                .signWith(signingKey)
                .compact();
    }

    public String generateRefreshToken(String userId) {
        Date now = new Date();
        return Jwts.builder()
                .id(UUID.randomUUID().toString())
                .subject(userId)
                .claim("type", "refresh")
                .issuedAt(now)
                .expiration(new Date(now.getTime() + refreshTokenExpirationMs))
                .signWith(signingKey)
                .compact();
    }

    public boolean validateToken(String token) {
        try {
            Jwts.parser().verifyWith(signingKey).build().parseSignedClaims(token);
            return true;
        } catch (JwtException | IllegalArgumentException e) {
            return false;
        }
    }

    /** Returns true only for a valid, unexpired access token. Refresh tokens must never authorize API calls. */
    public boolean validateAccessToken(String token) {
        try {
            Claims claims = Jwts.parser().verifyWith(signingKey).build().parseSignedClaims(token).getPayload();
            return "access".equals(claims.get("type", String.class))
                    && claims.getSubject() != null
                    && !claims.getSubject().isBlank();
        } catch (JwtException | IllegalArgumentException e) {
            return false;
        }
    }

    public Claims parseClaims(String token) {
        return Jwts.parser().verifyWith(signingKey).build().parseSignedClaims(token).getPayload();
    }

    public String getUserId(String token) {
        return parseClaims(token).getSubject();
    }

    @SuppressWarnings("unchecked")
    public List<String> getRoles(String token) {
        return (List<String>) parseClaims(token).get("roles", List.class);
    }

    public long getAccessTokenExpirationMs() {
        return accessTokenExpirationMs;
    }

    public long getRefreshTokenExpirationMs() {
        return refreshTokenExpirationMs;
    }
}
