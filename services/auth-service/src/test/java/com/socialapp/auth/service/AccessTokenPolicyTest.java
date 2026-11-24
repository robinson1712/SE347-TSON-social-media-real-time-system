package com.socialapp.auth.service;

import com.socialapp.auth.config.AdminBootstrapToken;
import com.socialapp.auth.dto.LoginRequest;
import com.socialapp.auth.dto.RefreshRequest;
import com.socialapp.auth.entity.Account;
import com.socialapp.auth.entity.AccountStatus;
import com.socialapp.auth.entity.RefreshToken;
import com.socialapp.auth.repository.AccountRepository;
import com.socialapp.auth.repository.RefreshTokenRepository;
import com.socialapp.common.exception.UnauthorizedException;
import com.socialapp.common.security.JwtTokenProvider;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * Chính sách phiên hiện hành (AC4) với JwtTokenProvider thật:
 * access token là JWT không trạng thái, sống đúng {@code jwt.access-expiration-ms} (mặc định 15 phút);
 * đăng xuất thu hồi refresh token ngay, còn access token đã cấp hết hiệu lực khi tới hạn.
 */
class AccessTokenPolicyTest {
    private static final String SECRET = "test-secret-that-is-at-least-256-bits-long-for-hmac-sha-256";
    private static final long DEFAULT_ACCESS_TTL_MS = 900_000;

    private final AccountRepository accounts = mock(AccountRepository.class);
    private final RefreshTokenRepository refreshTokens = mock(RefreshTokenRepository.class);
    private final PasswordEncoder encoder = mock(PasswordEncoder.class);
    private final Map<String, RefreshToken> stored = new HashMap<>();
    private final Account active = Account.builder().id("acc-1").email("a@example.test").passwordHash("hash")
            .status(AccountStatus.ACTIVE).roles(List.of("USER")).build();

    @BeforeEach
    void setup() {
        when(accounts.findByEmailForSignInForUpdate("a@example.test")).thenReturn(Optional.of(active));
        when(accounts.findById("acc-1")).thenReturn(Optional.of(active));
        when(encoder.matches("password", "hash")).thenReturn(true);
        when(refreshTokens.save(any(RefreshToken.class))).thenAnswer(call -> {
            RefreshToken row = call.getArgument(0);
            stored.put(row.getToken(), row);
            return row;
        });
        when(refreshTokens.findByToken(anyString())).thenAnswer(call -> Optional.ofNullable(stored.get(call.getArgument(0))));
    }

    private AuthService service(JwtTokenProvider tokens) {
        return new AuthService(accounts, refreshTokens, encoder, tokens, mock(KafkaTemplate.class),
                new AdminBootstrapToken("test-bootstrap-token-value-with-32-bytes-or-more"));
    }

    @Test
    void activeAccountGetsAUserAccessTokenThatLivesExactlyTheConfiguredTtl() {
        var tokens = new JwtTokenProvider(SECRET, DEFAULT_ACCESS_TTL_MS, 604_800_000);
        var session = service(tokens).login(new LoginRequest("a@example.test", "password"));

        assertThat(tokens.validateAccessToken(session.accessToken())).isTrue();
        assertThat(tokens.getUserId(session.accessToken())).isEqualTo("acc-1");
        // Gateway chuyển vai trò này thành X-User-Roles; tạo bài chỉ cần người dùng đã xác thực.
        assertThat(tokens.getRoles(session.accessToken())).containsExactly("USER");
        var claims = tokens.parseClaims(session.accessToken());
        assertThat(claims.getExpiration().getTime() - claims.getIssuedAt().getTime()).isEqualTo(DEFAULT_ACCESS_TTL_MS);
    }

    @Test
    void logoutRevokesTheRefreshTokenImmediatelyWhileTheIssuedAccessTokenRunsToItsExpiry() {
        var tokens = new JwtTokenProvider(SECRET, DEFAULT_ACCESS_TTL_MS, 604_800_000);
        var auth = service(tokens);
        var session = auth.login(new LoginRequest("a@example.test", "password"));

        auth.logout(new RefreshRequest(session.refreshToken()));

        assertThatThrownBy(() -> auth.refresh(new RefreshRequest(session.refreshToken())))
                .isInstanceOf(UnauthorizedException.class);
        // Chính sách hiện hành: không có blacklist, access token đã cấp vẫn hợp lệ tới khi hết hạn.
        assertThat(tokens.validateAccessToken(session.accessToken())).isTrue();
    }

    @Test
    void accessTokenIsRejectedOnceItsLifetimeHasPassed() {
        var expiredOnIssue = new JwtTokenProvider(SECRET, -1_000, 604_800_000);
        var session = service(expiredOnIssue).login(new LoginRequest("a@example.test", "password"));

        assertThat(expiredOnIssue.validateAccessToken(session.accessToken())).isFalse();
    }
}
