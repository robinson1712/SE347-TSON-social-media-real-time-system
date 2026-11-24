package com.socialapp.auth.service;

import com.socialapp.auth.config.AdminBootstrapToken;
import com.socialapp.auth.dto.RegisterRequest;
import com.socialapp.auth.entity.AccountStatus;
import com.socialapp.auth.repository.AccountRepository;
import com.socialapp.auth.repository.RefreshTokenRepository;
import com.socialapp.common.event.KafkaTopics;
import com.socialapp.common.event.UserRegisteredEvent;
import com.socialapp.common.exception.ConflictException;
import com.socialapp.common.security.JwtTokenProvider;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/**
 * Proves the partial unique index, not the service pre-check, keeps one ACTIVE account per phone.
 * Same configuration as AdminBootstrapPostgresTest so both share one Spring context and database.
 */
@DataJpaTest(properties = {
        "spring.config.import=",
        "spring.datasource.url=${AUTH_TEST_POSTGRES_URL:jdbc:postgresql://127.0.0.1:5432/auth_bootstrap_test}",
        "spring.jpa.hibernate.ddl-auto=validate",
        "security.admin-bootstrap-token=postgres-test-bootstrap-secret-at-least-32-bytes"
})
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@EnabledIfEnvironmentVariable(named = "RUN_NATIVE_POSTGRES_TESTS", matches = "true")
@Import({AuthService.class, AdminBootstrapToken.class})
@Transactional(propagation = Propagation.NOT_SUPPORTED)
@ExtendWith(OutputCaptureExtension.class)
class RegisterPhonePostgresTest {
    @Autowired private AuthService service;
    @Autowired private AccountRepository accounts;
    @Autowired private RefreshTokenRepository refreshTokens;
    @MockBean private PasswordEncoder encoder;
    @MockBean private JwtTokenProvider tokens;
    @MockBean private KafkaTemplate<String, Object> kafka;

    @BeforeEach
    void cleanDatabase() {
        refreshTokens.deleteAll();
        accounts.deleteAll();
        when(tokens.generateAccessToken(anyString(), anyList())).thenReturn("test-access-token");
        when(tokens.generateRefreshToken(anyString())).thenAnswer(invocation -> "refresh-" + invocation.getArgument(0));
    }

    @Test
    void concurrentRegistrationsWithOnePhoneInDifferentNotationsCommitExactlyOneAccount(CapturedOutput output) throws Exception {
        // Both requests pass existsByPhoneAndStatus before either inserts: only the index can stop the second.
        CountDownLatch bothPassedPhoneCheck = new CountDownLatch(2);
        when(encoder.encode(anyString())).thenAnswer(invocation -> {
            bothPassedPhoneCheck.countDown();
            if (!bothPassedPhoneCheck.await(15, TimeUnit.SECONDS)) {
                throw new IllegalStateException("Both registrations did not reach the phone race");
            }
            return "test-password-hash";
        });
        var executor = Executors.newFixedThreadPool(2);
        try {
            var first = executor.submit(() -> attempt("first@example.test", "0901234567"));
            var second = executor.submit(() -> attempt("second@example.test", "+84 90 123 4567"));
            assertThat(first.get(30, TimeUnit.SECONDS) + second.get(30, TimeUnit.SECONDS)).isEqualTo(1);
            assertThat(accounts.existsByPhoneAndStatus("+84901234567", AccountStatus.ACTIVE)).isTrue();
            assertThat(accounts.count()).isEqualTo(1);
            assertThat(refreshTokens.count()).isEqualTo(1);
            verify(kafka, times(1)).send(eq(KafkaTopics.USER_REGISTERED), any(UserRegisteredEvent.class));
            // AC2: the losing insert hits uk_accounts_active_phone; the log may name the constraint
            // but must never contain the phone number (PostgreSQL "Detail: Key (phone)=(...)").
            assertThat(output.getAll()).contains("uk_accounts_active_phone")
                    .doesNotContain("+84901234567", "84901234567", "0901234567", "90 123 4567", "Key (phone)");
        } finally {
            executor.shutdownNow();
        }
    }

    @Test
    void phoneOfBannedAccountCanBeRegisteredAgain() {
        when(encoder.encode(anyString())).thenReturn("test-password-hash");
        service.register(new RegisterRequest("old@example.test", "password", "Old", "0901234567", null, null));
        var banned = accounts.findByEmail("old@example.test").orElseThrow();
        banned.setStatus(AccountStatus.BANNED);
        accounts.saveAndFlush(banned);

        service.register(new RegisterRequest("new@example.test", "password", "New", "0901234567", null, null));

        assertThat(accounts.count()).isEqualTo(2);
        assertThat(accounts.existsByPhoneAndStatus("+84901234567", AccountStatus.ACTIVE)).isTrue();
    }

    private int attempt(String email, String phone) {
        try {
            service.register(new RegisterRequest(email, "password", "User", phone, null, null));
            return 1;
        } catch (ConflictException duplicate) {
            assertThat(duplicate).hasMessage("Phone number already in use");
            return 0;
        }
    }
}
