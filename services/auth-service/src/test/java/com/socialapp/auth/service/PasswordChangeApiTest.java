package com.socialapp.auth.service;

import com.socialapp.auth.config.AdminBootstrapToken;
import com.socialapp.auth.config.SecurityConfig;
import com.socialapp.auth.dto.AuthResponse;
import com.socialapp.auth.dto.LoginRequest;
import com.socialapp.auth.dto.RefreshRequest;
import com.socialapp.auth.entity.Account;
import com.socialapp.auth.entity.AccountStatus;
import com.socialapp.auth.repository.AccountRepository;
import com.socialapp.auth.repository.RefreshTokenRepository;
import com.socialapp.auth.reset.*;
import com.socialapp.common.exception.ApiException;
import com.socialapp.common.exception.UnauthorizedException;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.common.security.JwtTokenProvider;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import static org.assertj.core.api.Assertions.*;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** In-session password change: acceptance criteria for current-password check, policy and session revocation. */
@DataJpaTest(showSql=false, properties={"spring.config.import=", "spring.jpa.hibernate.ddl-auto=create-drop", "spring.flyway.enabled=false",
    "security.password-reset.otp-ttl=10m", "security.password-reset.max-attempts=5",
    "security.password-reset.from=reset@example.test", "spring.mail.host=smtp.example.test"})
@Import({PasswordChangeService.class,PasswordChangeController.class,PasswordChangeAttemptLimiter.class,
    PasswordResetService.class,PasswordResetPolicy.class,SmtpOtpDelivery.class,PasswordResetExceptionHandler.class,
    PasswordResetConfig.class,PasswordResetRequestLimiter.class,SecurityConfig.class,AuthService.class,AdminBootstrapToken.class})
@Transactional(propagation=Propagation.NOT_SUPPORTED)
class PasswordChangeApiTest {
    @Autowired PasswordChangeService change;
    @Autowired PasswordChangeController controller;
    @Autowired PasswordResetExceptionHandler handler;
    @Autowired PasswordResetService reset;
    @Autowired PasswordResetOtpRepository otps;
    @Autowired AccountRepository accounts;
    @Autowired RefreshTokenRepository refresh;
    @Autowired PasswordEncoder encoder;
    @Autowired AuthService auth;
    @Autowired org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor passwordResetExecutor;
    @MockBean JavaMailSender mail;
    @MockBean Clock clock;
    @MockBean JwtTokenProvider tokens;
    @MockBean KafkaTemplate<String,Object> kafka;
    final AtomicReference<Instant> now=new AtomicReference<>(Instant.parse("2026-11-23T00:00:00Z"));
    final List<SimpleMailMessage> messages=new java.util.concurrent.CopyOnWriteArrayList<>();
    String id; MockMvc mvc;

    @BeforeEach void setup() {
        now.set(now.get().plus(Duration.ofHours(1)));
        otps.deleteAll(); refresh.deleteAll(); accounts.deleteAll();
        when(clock.instant()).thenAnswer(i->now.get());
        doAnswer(i->{messages.add(new SimpleMailMessage(i.getArgument(0,SimpleMailMessage.class)));return null;}).when(mail).send(any(SimpleMailMessage.class));
        when(tokens.generateAccessToken(anyString(),anyList())).thenAnswer(i->"access-"+UUID.randomUUID());
        when(tokens.generateRefreshToken(anyString())).thenAnswer(i->UUID.randomUUID().toString());
        when(tokens.getRefreshTokenExpirationMs()).thenReturn(3600000L);
        id=accounts.saveAndFlush(Account.builder().email("alice@example.test").passwordHash(encoder.encode("old-password"))
            .fullName("Alice").build()).getId();
        CurrentUserContext.setForTests(id,List.of("USER"));
        mvc=MockMvcBuilders.standaloneSetup(controller).setControllerAdvice(handler).build();
    }
    @AfterEach void clear() { CurrentUserContext.clearForTests(); }

    LoginRequest login(String password) { return new LoginRequest("alice@example.test",password); }
    String json(String current,String next) { return "{\"currentPassword\":\""+current+"\",\"newPassword\":\""+next+"\"}"; }
    void assertStatus(ThrowingCallable call,int status) {
        assertThatThrownBy(call).isInstanceOfSatisfying(ApiException.class,e->assertThat(e.getStatus().value()).isEqualTo(status));
    }

    @Test void correctCurrentPasswordChangesItRevokesOldSessionsAndKeepsCallerSignedIn() {
        AuthResponse phone=auth.login(login("old-password")), laptop=auth.login(login("old-password"));
        AuthResponse fresh=change.change(id,"old-password","new-password");
        assertThat(fresh.accountId()).isEqualTo(id);
        assertThat(fresh.refreshToken()).isNotIn(phone.refreshToken(),laptop.refreshToken());
        assertStatus(()->auth.login(login("old-password")),401);
        assertThat(auth.login(login("new-password")).accountId()).isEqualTo(id);
        for(var old:List.of(phone,laptop))
            assertThatThrownBy(()->auth.refresh(new RefreshRequest(old.refreshToken()))).isInstanceOf(UnauthorizedException.class);
        assertThat(auth.refresh(new RefreshRequest(fresh.refreshToken())).accessToken()).isNotBlank();
    }

    @Test void wrongCurrentPasswordIsRejectedAndChangesNothing() {
        var session=auth.login(login("old-password"));
        assertStatus(()->change.change(id,"not-my-password","new-password"),400);
        assertThat(auth.login(login("old-password")).accountId()).isEqualTo(id);
        assertThat(refresh.findByToken(session.refreshToken()).orElseThrow().isRevoked()).isFalse();
    }

    @Test void newPasswordMustMeetPolicyAndDifferFromCurrent() {
        assertStatus(()->change.change(id,"old-password","short"),400);
        assertStatus(()->change.change(id,"old-password","   "),400);
        assertStatus(()->change.change(id,"old-password","é".repeat(37)),400);
        assertStatus(()->change.change(id,"old-password","old-password"),400);
        assertThat(auth.login(login("old-password")).accountId()).isEqualTo(id);
    }

    @Test void sixthWrongCurrentPasswordIsRateLimitedUntilTheWindowEnds() throws Exception {
        for(int i=0;i<5;i++) mvc.perform(post("/api/auth/password/change").contentType("application/json").content(json("wrong-password","new-password")))
            .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").doesNotExist());
        mvc.perform(post("/api/auth/password/change").contentType("application/json").content(json("wrong-password","new-password")))
            .andExpect(status().isTooManyRequests()).andExpect(jsonPath("$.code").value("RATE_LIMITED"));
        // Even the right password is blocked while throttled, so guessing gains nothing.
        assertStatus(()->change.change(id,"old-password","new-password"),429);
        now.set(now.get().plus(Duration.ofMinutes(10)));
        assertThat(change.change(id,"old-password","new-password").accountId()).isEqualTo(id);
    }

    @Test void successResetsTheWrongAttemptBudget() {
        for(int i=0;i<4;i++) assertStatus(()->change.change(id,"wrong-password","new-password"),400);
        change.change(id,"old-password","new-password");
        for(int i=0;i<5;i++) assertStatus(()->change.change(id,"wrong-password","third-password"),400);
    }

    @Test void requiresAnActiveAuthenticatedAccount() throws Exception {
        CurrentUserContext.clearForTests();
        mvc.perform(post("/api/auth/password/change").contentType("application/json").content(json("old-password","new-password")))
            .andExpect(status().isUnauthorized());
        var account=accounts.findById(id).orElseThrow(); account.setStatus(AccountStatus.BANNED); accounts.saveAndFlush(account);
        assertStatus(()->change.change(id,"old-password","new-password"),401);
        assertThat(encoder.matches("old-password",accounts.findById(id).orElseThrow().getPasswordHash())).isTrue();
    }

    @Test void responseAndErrorsNeverContainPasswords() throws Exception {
        mvc.perform(post("/api/auth/password/change").contentType("application/json").content(json("wrong-secret-1","new-secret-1")))
            .andExpect(status().isBadRequest())
            .andExpect(content().string(not(containsString("wrong-secret-1")))).andExpect(content().string(not(containsString("new-secret-1"))));
        mvc.perform(post("/api/auth/password/change").contentType("application/json").content("{\"currentPassword\":\"leak-me\",\"newPassword\":"))
            .andExpect(status().isBadRequest()).andExpect(content().string(not(containsString("leak-me"))));
        mvc.perform(post("/api/auth/password/change").contentType("application/json").content(json("old-password","new-secret-2")))
            .andExpect(status().isOk()).andExpect(jsonPath("$.data.accountId").value(id))
            .andExpect(jsonPath("$.data.refreshToken").isNotEmpty())
            .andExpect(content().string(not(containsString("old-password")))).andExpect(content().string(not(containsString("new-secret-2"))));
        assertThat(new PasswordChangeController.ChangeRequest("old-password","new-secret-2").toString()).doesNotContain("old-password","new-secret-2");
    }

    @Test void pendingResetOtpDiesWithTheOldPassword() {
        reset.request("alice@example.test");
        org.awaitility.Awaitility.await().atMost(Duration.ofSeconds(10)).until(()->!messages.isEmpty());
        var matcher=java.util.regex.Pattern.compile("[0-9]{6}").matcher(messages.get(0).getText()); assertThat(matcher.find()).isTrue();
        change.change(id,"old-password","new-password");
        assertThatThrownBy(()->reset.reset("alice@example.test",matcher.group(),"third-password")).isInstanceOf(OtpRejectedException.class);
        assertThat(auth.login(login("new-password")).accountId()).isEqualTo(id);
        // The invalidated code is also expired, so a fresh reset email can be requested at once.
        reset.request("alice@example.test");
        org.awaitility.Awaitility.await().atMost(Duration.ofSeconds(10)).until(()->messages.size()==2);
    }

    @FunctionalInterface interface ThrowingCallable extends org.assertj.core.api.ThrowableAssert.ThrowingCallable {}
}
