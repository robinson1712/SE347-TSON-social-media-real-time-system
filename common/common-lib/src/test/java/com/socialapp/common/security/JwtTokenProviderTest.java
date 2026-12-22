package com.socialapp.common.security;

import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class JwtTokenProviderTest {

    private final JwtTokenProvider provider = new JwtTokenProvider(
            "test-secret-that-is-at-least-256-bits-long-for-hmac-sha-256", 60_000, 60_000);

    @Test
    void validatesOnlyAccessTokensForApiAuthorization() {
        String access = provider.generateAccessToken("user-1", List.of("USER"));
        String refresh = provider.generateRefreshToken("user-1");

        assertThat(provider.validateAccessToken(access)).isTrue();
        assertThat(provider.validateAccessToken(refresh)).isFalse();
        assertThat(provider.validateToken(refresh)).isTrue();
    }

    @Test
    void rejectsMalformedAndUnsignedTokens() {
        assertThat(provider.validateAccessToken("not-a-jwt")).isFalse();
    }

    @Test
    void rejectsBlankSecretInAnyProfile() {
        MockEnvironment localEnv = new MockEnvironment().withProperty("dummy", "1");
        assertThatThrownBy(() -> new JwtTokenProvider("   ", 60_000, 60_000, localEnv))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("blank");
        assertThatThrownBy(() -> new JwtTokenProvider("", 60_000, 60_000))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("blank");
    }

    @Test
    void rejectsHardcodedDefaultSecretInCloudFreeAndProdProfiles() {
        for (String profile : List.of("cloud-free", "prod", "production")) {
            MockEnvironment env = new MockEnvironment();
            env.setActiveProfiles(profile);
            assertThatThrownBy(() -> new JwtTokenProvider(
                    JwtTokenProvider.KNOWN_DEFAULT_SECRET, 60_000, 60_000, env))
                    .as("profile=%s", profile)
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("Default JWT_SECRET");
        }
    }

    @Test
    void allowsDefaultSecretInLocalProfileAndStrongSecretInCloudFree() {
        MockEnvironment localEnv = new MockEnvironment();
        localEnv.setActiveProfiles("local");
        var localProvider = new JwtTokenProvider(JwtTokenProvider.KNOWN_DEFAULT_SECRET, 60_000, 60_000, localEnv);
        assertThat(localProvider.validateAccessToken(localProvider.generateAccessToken("u-1", List.of("USER")))).isTrue();

        MockEnvironment cloudEnv = new MockEnvironment();
        cloudEnv.setActiveProfiles("cloud-free");
        var cloudProvider = new JwtTokenProvider(
                "test-secret-that-is-at-least-256-bits-long-for-hmac-sha-256", 60_000, 60_000, cloudEnv);
        assertThat(cloudProvider.validateAccessToken(cloudProvider.generateAccessToken("u-1", List.of("USER")))).isTrue();
    }
}
