package com.socialapp.auth.service;

import com.socialapp.auth.config.AdminBootstrapToken;
import com.socialapp.auth.dto.AccessTokenResponse;
import com.socialapp.auth.dto.AccountResponse;
import com.socialapp.auth.dto.AuthResponse;
import com.socialapp.auth.dto.LoginRequest;
import com.socialapp.auth.dto.RefreshRequest;
import com.socialapp.auth.dto.RegisterRequest;
import com.socialapp.auth.entity.Account;
import com.socialapp.auth.entity.AccountStatus;
import com.socialapp.auth.entity.RefreshToken;
import com.socialapp.auth.repository.AccountRepository;
import com.socialapp.auth.repository.RefreshTokenRepository;
import com.socialapp.common.event.KafkaTopics;
import com.socialapp.common.event.UserRegisteredEvent;
import com.socialapp.common.exception.BadRequestException;
import com.socialapp.common.exception.ConflictException;
import com.socialapp.common.exception.ResourceNotFoundException;
import com.socialapp.common.exception.UnauthorizedException;
import com.socialapp.common.security.JwtTokenProvider;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

@Service
@RequiredArgsConstructor
@Slf4j
public class AuthService {

    private static final String ACTIVE_PHONE_UNIQUE_INDEX = "uk_accounts_active_phone";

    private final AccountRepository accountRepository;
    private final RefreshTokenRepository refreshTokenRepository;
    private final PasswordEncoder passwordEncoder;
    private final JwtTokenProvider jwtTokenProvider;
    private final KafkaTemplate<String, Object> kafkaTemplate;
    private final AdminBootstrapToken adminBootstrapToken;

    @Transactional
    public AuthResponse register(RegisterRequest request) {
        return createAccount(request, List.of("USER"));
    }

    /**
     * Creates the first administrator through a one-time operator-only path.
     * SERIALIZABLE protects the empty-admin check when multiple instances share a database.
     */
    @Transactional(isolation = Isolation.SERIALIZABLE)
    public AuthResponse bootstrapAdmin(RegisterRequest request, String suppliedToken) {
        if (!adminBootstrapToken.matches(suppliedToken)) {
            throw new UnauthorizedException("Invalid admin bootstrap token");
        }
        if (accountRepository.countByRole("ADMIN") > 0) {
            throw new ConflictException("Admin bootstrap has already been completed");
        }
        AuthResponse response = createAccount(request, List.of("USER", "ADMIN"));
        afterCommit(() -> log.info("Initial admin bootstrap completed for accountId={}", response.accountId()));
        return response;
    }

    private AuthResponse createAccount(RegisterRequest request, List<String> roles) {
        if (accountRepository.existsByEmail(request.email())) {
            throw new ConflictException("Email already in use");
        }
        String phone = normalizePhone(request.phone());
        if (accountRepository.existsByPhoneAndStatus(phone, AccountStatus.ACTIVE)) {
            throw new ConflictException("Phone number already in use");
        }

        Account account = Account.builder()
                .email(request.email())
                .passwordHash(passwordEncoder.encode(request.password()))
                .phone(phone)
                .fullName(request.fullName())
                .status(AccountStatus.ACTIVE)
                .roles(new ArrayList<>(roles))
                .build();
        try {
            // Flush now so a concurrent registration that passed the check above hits the
            // partial unique index (ActivePhoneUniqueIndex) here and gets 409, not a 500 at commit.
            account = accountRepository.saveAndFlush(account);
        } catch (DataIntegrityViolationException duplicate) {
            String detail = String.valueOf(duplicate.getMostSpecificCause().getMessage());
            throw new ConflictException(detail.contains(ACTIVE_PHONE_UNIQUE_INDEX)
                    ? "Phone number already in use" : "Email already in use");
        }

        UserRegisteredEvent event = new UserRegisteredEvent(account.getId(), account.getEmail(), account.getFullName(),
                request.gender(), request.dob(), Instant.now());
        afterCommit(() -> kafkaTemplate.send(KafkaTopics.USER_REGISTERED, event));

        return issueTokens(account);
    }

    /**
     * Canonical E.164 form with Vietnam as the default country, so every way of writing one number
     * maps to one stored value: "090 123-4567", "0901234567", "84901234567", "0084901234567" and
     * "+84 90 123 4567" all become "+84901234567". A number without '+', "00", "0" or "84" in front is
     * ambiguous and is rejected rather than guessed.
     */
    static String normalizePhone(String raw) {
        String phone = raw == null ? "" : raw.trim().replaceAll("[\\s.()-]", "");
        if (phone.startsWith("00")) {
            phone = "+" + phone.substring(2);
        } else if (phone.startsWith("0")) {
            phone = "+84" + phone.substring(1);
        } else if (phone.startsWith("84")) {
            phone = "+" + phone;
        }
        boolean valid = phone.startsWith("+84")
                ? phone.matches("\\+84[1-9][0-9]{8}")      // Vietnam: 9 digits after the country code
                : phone.matches("\\+[1-9][0-9]{7,14}");    // other countries: E.164 length
        if (!valid) {
            throw new BadRequestException("Phone number is required and must be valid");
        }
        return phone;
    }

    // A failed SERIALIZABLE commit must not publish a user that never existed.
    // This does not replace a durable outbox: delivery after a process crash still needs one.
    private void afterCommit(Runnable action) {
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    action.run();
                }
            });
        } else {
            action.run();
        }
    }

    @Transactional
    public AuthResponse login(LoginRequest request) {
        // Same row lock as password change/reset: a login racing a change either finishes first
        // (its refresh token is then revoked by the change) or waits and verifies the new hash.
        Account account = accountRepository.findByEmailForUpdate(request.email())
                .orElseThrow(() -> new UnauthorizedException("Invalid credentials"));

        if (!passwordEncoder.matches(request.password(), account.getPasswordHash())) {
            throw new UnauthorizedException("Invalid credentials");
        }
        if (account.getStatus() != AccountStatus.ACTIVE) {
            throw new UnauthorizedException("Invalid credentials");
        }

        return issueTokens(account);
    }

    @Transactional
    public AccessTokenResponse refresh(RefreshRequest request) {
        RefreshToken tokenRow = refreshTokenRepository.findByToken(request.refreshToken())
                .orElseThrow(() -> new UnauthorizedException("Invalid refresh token"));

        if (tokenRow.isRevoked() || !tokenRow.getExpiresAt().isAfter(Instant.now())) {
            throw new UnauthorizedException("Refresh token expired or revoked");
        }

        Account account = accountRepository.findById(tokenRow.getAccountId())
                .orElseThrow(() -> new UnauthorizedException("Account not found"));
        if (account.getStatus() != AccountStatus.ACTIVE) {
            throw new UnauthorizedException("Account is not active");
        }

        String accessToken = jwtTokenProvider.generateAccessToken(account.getId(), account.getRoles());
        return new AccessTokenResponse(accessToken);
    }

    @Transactional
    public void logout(RefreshRequest request) {
        RefreshToken tokenRow = refreshTokenRepository.findByToken(request.refreshToken())
                .orElseThrow(() -> new UnauthorizedException("Invalid refresh token"));
        tokenRow.setRevoked(true);
        refreshTokenRepository.save(tokenRow);
    }

    public AccountResponse me(String accountId) {
        if (accountId == null) {
            throw new UnauthorizedException("Not authenticated");
        }
        Account account = accountRepository.findById(accountId)
                .orElseThrow(() -> new ResourceNotFoundException("Account not found"));
        return new AccountResponse(account.getId(), account.getEmail(), account.getRoles(), account.getStatus());
    }

    /** New token pair for an account whose credentials the caller has just verified. */
    public AuthResponse startSession(Account account) {
        return issueTokens(account);
    }

    private AuthResponse issueTokens(Account account) {
        String accessToken = jwtTokenProvider.generateAccessToken(account.getId(), account.getRoles());
        String refreshToken = jwtTokenProvider.generateRefreshToken(account.getId());

        RefreshToken tokenRow = RefreshToken.builder()
                .accountId(account.getId())
                .token(refreshToken)
                .expiresAt(Instant.now().plusMillis(jwtTokenProvider.getRefreshTokenExpirationMs()))
                .revoked(false)
                .build();
        refreshTokenRepository.save(tokenRow);

        return new AuthResponse(account.getId(), account.getEmail(), accessToken, refreshToken);
    }
}
