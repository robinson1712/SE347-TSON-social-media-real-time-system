package com.socialapp.gateway.config;

import com.socialapp.common.security.JwtTokenProvider;
import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class GatewayConfigSecretValidationTest {

    @Test
    void gatewayJwtProviderFailsFastOnDefaultOrBlankSecretInCloudFreeAndProd() {
        GatewayConfig config = new GatewayConfig();
        MockEnvironment cloudEnv = new MockEnvironment();
        cloudEnv.setActiveProfiles("cloud-free");

        assertThatThrownBy(() -> config.jwtTokenProvider(
                JwtTokenProvider.KNOWN_DEFAULT_SECRET, 900_000L, 604_800_000L, cloudEnv))
                .isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> config.jwtTokenProvider("   ", 900_000L, 604_800_000L, cloudEnv))
                .isInstanceOf(IllegalStateException.class);

        MockEnvironment prodEnv = new MockEnvironment();
        prodEnv.setActiveProfiles("prod");
        assertThatThrownBy(() -> config.jwtTokenProvider(
                JwtTokenProvider.KNOWN_DEFAULT_SECRET, 900_000L, 604_800_000L, prodEnv))
                .isInstanceOf(IllegalStateException.class);

        MockEnvironment localEnv = new MockEnvironment();
        assertThat(config.jwtTokenProvider(
                JwtTokenProvider.KNOWN_DEFAULT_SECRET, 900_000L, 604_800_000L, localEnv)).isNotNull();

        assertThat(config.jwtTokenProvider(
                "production-strong-secret-at-least-256-bits-long-for-hmac-sha256",
                900_000L, 604_800_000L, cloudEnv)).isNotNull();
    }
}
