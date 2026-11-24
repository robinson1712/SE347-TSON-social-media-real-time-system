package com.socialapp.auth.service;

import com.socialapp.auth.config.*;
import com.socialapp.auth.dto.LoginRequest;
import com.socialapp.auth.entity.*;
import com.socialapp.auth.repository.*;
import com.socialapp.auth.reset.*;
import com.socialapp.common.exception.ApiException;
import com.socialapp.common.security.JwtTokenProvider;
import org.junit.jupiter.api.*;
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
import org.springframework.transaction.annotation.*;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.boot.test.mock.mockito.SpyBean;
import java.time.*;
import java.util.*;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicReference;
import java.util.concurrent.atomic.AtomicLong;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@DataJpaTest(showSql=false, properties={"spring.config.import=", "spring.jpa.hibernate.ddl-auto=create-drop", "spring.flyway.enabled=false",
    "security.password-reset.otp-ttl=10m", "security.password-reset.max-attempts=5",
    "security.password-reset.from=reset@example.test", "spring.mail.host=smtp.example.test"})
@Import({PasswordResetService.class,PasswordResetPolicy.class,SmtpOtpDelivery.class,PasswordResetController.class,
    PasswordResetExceptionHandler.class,PasswordResetConfig.class,PasswordResetRequestLimiter.class,SecurityConfig.class,AuthService.class,AdminBootstrapToken.class})
@Transactional(propagation=Propagation.NOT_SUPPORTED)
class PasswordResetApiTest {
    @Autowired PasswordResetService reset;
    @Autowired AccountRepository accounts;
    @Autowired RefreshTokenRepository refresh;
    @Autowired PasswordResetOtpRepository otps;
    @Autowired PasswordEncoder encoder;
    @SpyBean PasswordEncoder encoderSpy;
    @Autowired PasswordResetPolicy policy;
    @Autowired AuthService auth;
    @Autowired PasswordResetController controller;
    @Autowired PasswordResetExceptionHandler handler;
    @Autowired(required=false) ThreadPoolTaskExecutor passwordResetExecutor;
    @MockBean JavaMailSender mail;
    @MockBean Clock clock;
    @MockBean JwtTokenProvider tokens;
    @MockBean KafkaTemplate<String,Object> kafka;
    final AtomicReference<Instant> now=new AtomicReference<>(Instant.parse("2026-11-21T00:00:00Z"));
    final List<SimpleMailMessage> messages=new CopyOnWriteArrayList<>();
    String id; MockMvc mvc;
    static final AtomicLong testTime=new AtomicLong();
    @BeforeEach void setup() {
        awaitRequests();
        now.set(Instant.parse("2026-11-21T00:00:00Z").plusSeconds(testTime.addAndGet(1200)));
        otps.deleteAll(); refresh.deleteAll(); accounts.deleteAll();
        when(clock.instant()).thenAnswer(i->now.get());
        doAnswer(i->{messages.add(new SimpleMailMessage(i.getArgument(0,SimpleMailMessage.class)));return null;}).when(mail).send(any(SimpleMailMessage.class));
        when(tokens.generateAccessToken(anyString(),anyList())).thenReturn("fixture-access");
        when(tokens.generateRefreshToken(anyString())).thenAnswer(i->UUID.randomUUID().toString());
        when(tokens.getRefreshTokenExpirationMs()).thenReturn(3600000L);
        id=accounts.saveAndFlush(Account.builder().email("alice@example.test").passwordHash(encoder.encode("old-password"))
            .fullName("Alice").build()).getId();
        mvc=MockMvcBuilders.standaloneSetup(controller).setControllerAdvice(handler).build();
    }
    @AfterEach void finishRequests() { awaitRequests(); }
    void awaitRequests() {
        if(passwordResetExecutor!=null) org.awaitility.Awaitility.await().atMost(Duration.ofSeconds(10))
            .until(()->passwordResetExecutor.getActiveCount()==0 && passwordResetExecutor.getThreadPoolExecutor().getQueue().isEmpty());
    }
    String code() { awaitRequests(); var m=java.util.regex.Pattern.compile("[0-9]{6}").matcher(messages.get(messages.size()-1).getText()); assertThat(m.find()).isTrue(); return m.group(); }
    String wrong(String code) { return code.equals("000000")?"111111":"000000"; }
    String lastRecipient() { awaitRequests(); return messages.get(messages.size()-1).getTo()[0]; }
    @Test void otpLookupIgnoresCaseAndSurroundingSpacesLikeLogin() {
        reset.request("  ALICE@Example.TEST "); String otp=code();
        assertThat(lastRecipient()).isEqualTo("alice@example.test");
        reset.reset(" Alice@EXAMPLE.test ",otp,"new-password");
        assertThat(auth.login(new LoginRequest("ALICE@example.test","new-password")).accountId()).isEqualTo(id);
    }
    @Test void legacyAccountStoredWithUppercaseStillReceivesAndConfirmsOtp() {
        String legacy=accounts.saveAndFlush(Account.builder().email("Bob.Legacy@Example.test")
            .passwordHash(encoder.encode("old-password")).fullName("Bob").build()).getId();
        reset.request("bob.legacy@example.test"); String otp=code();
        assertThat(lastRecipient()).isEqualTo("Bob.Legacy@Example.test");
        reset.reset("BOB.LEGACY@EXAMPLE.TEST",otp,"new-password");
        assertThat(auth.login(new LoginRequest("bob.legacy@example.test","new-password")).accountId()).isEqualTo(legacy);
        assertThat(auth.login(new LoginRequest("Bob.Legacy@Example.test","new-password")).accountId()).isEqualTo(legacy);
    }
    @Test void legacyEmailsDifferingOnlyByCaseAreMatchedExactlyNeverGuessed() {
        accounts.saveAndFlush(Account.builder().email("Carol@example.test").passwordHash(encoder.encode("old-password")).fullName("C1").build());
        accounts.saveAndFlush(Account.builder().email("carol@EXAMPLE.test").passwordHash(encoder.encode("old-password")).fullName("C2").build());
        reset.request("CAROL@example.test"); awaitRequests();
        assertThat(messages).isEmpty();
        reset.request("carol@EXAMPLE.test");
        assertThat(lastRecipient()).isEqualTo("carol@EXAMPLE.test");
        assertThat(messages).hasSize(1);
    }
    @Test void emailOtpChangesPasswordAndRevokesOldRefreshTokens() {
        var oldSession=auth.login(new LoginRequest("alice@example.test","old-password"));
        reset.request("alice@example.test"); String otp=code();
        assertThat(messages.get(0).getTo()).containsExactly("alice@example.test");
        var stored=otps.findById(id).orElseThrow();
        assertThat(stored.getCodeHash()).doesNotContain(otp); assertThat(encoder.matches(otp,stored.getCodeHash())).isTrue();
        reset.reset("alice@example.test",otp,"new-password");
        assertThat(auth.login(new LoginRequest("alice@example.test","new-password")).accountId()).isEqualTo(id);
        assertThatThrownBy(()->auth.login(new LoginRequest("alice@example.test","old-password"))).isInstanceOf(ApiException.class);
        assertThat(refresh.findByToken(oldSession.refreshToken()).orElseThrow().isRevoked()).isTrue();
        assertThat(otps.findById(id).orElseThrow().isUsed()).isTrue();
    }
    @Test void wrongOtpCommitsFailureBudgetAndNeverChangesPassword() {
        reset.request("alice@example.test"); String otp=code();
        for(int i=1;i<=5;i++) {
            assertThatThrownBy(()->reset.reset("alice@example.test",wrong(otp),"new-password"))
                .isInstanceOfSatisfying(ApiException.class,e->assertThat(e.getStatus().value()).isEqualTo(400));
            assertThat(otps.findById(id).orElseThrow().getFailedAttempts()).isEqualTo(i);
        }
        // The 6th wrong attempt exceeds the approved budget of 5 and is throttled without counting further.
        assertThatThrownBy(()->reset.reset("alice@example.test",wrong(otp),"new-password"))
            .isInstanceOfSatisfying(ApiException.class,e->assertThat(e.getStatus().value()).isEqualTo(429));
        assertThat(otps.findById(id).orElseThrow().getFailedAttempts()).isEqualTo(5);
        reset.request("alice@example.test"); awaitRequests(); assertThat(messages).hasSize(1);
        assertThatThrownBy(()->reset.reset("alice@example.test",otp,"new-password"))
            .isInstanceOfSatisfying(ApiException.class,e->assertThat(e.getStatus().value()).isEqualTo(429));
        assertThat(auth.login(new LoginRequest("alice@example.test","old-password")).accountId()).isEqualTo(id);
    }
    @Test void expiredAndConsumedOtpCannotBeReused() {
        reset.request("alice@example.test"); String expired=code(); now.set(now.get().plusSeconds(600));
        assertThatThrownBy(()->reset.reset("alice@example.test",expired,"new-password")).isInstanceOf(OtpRejectedException.class);
        reset.request("alice@example.test"); String valid=code();
        reset.reset("alice@example.test",valid,"new-password");
        assertThatThrownBy(()->reset.reset("alice@example.test",valid,"another-password")).isInstanceOf(OtpRejectedException.class);
    }
    @Test void otpForOneAccountCannotResetAnother() {
        var bob=accounts.saveAndFlush(Account.builder().email("bob@example.test").passwordHash(encoder.encode("bob-password")).fullName("Bob").build());
        reset.request("alice@example.test");
        assertThatThrownBy(()->reset.reset("bob@example.test",code(),"new-password")).isInstanceOf(OtpRejectedException.class);
        assertThat(encoder.matches("bob-password",accounts.findById(bob.getId()).orElseThrow().getPasswordHash())).isTrue();
    }
    @Test void unknownAndBannedAccountsDoNotReceiveOtp() throws Exception {
        mvc.perform(post("/api/auth/password-reset/request").contentType("application/json").content("{\"email\":\"missing@example.test\"}"))
            .andExpect(status().isAccepted()).andExpect(jsonPath("$.data").doesNotExist());
        var account=accounts.findById(id).orElseThrow();account.setStatus(AccountStatus.BANNED);accounts.saveAndFlush(account);
        reset.request("alice@example.test"); awaitRequests(); assertThat(messages).isEmpty();
        assertThatThrownBy(()->reset.reset("alice@example.test","123456","new-password")).isInstanceOf(OtpRejectedException.class);
    }
    @Test void smtpFailureCannotRevealWhetherEmailExists() throws Exception {
        doThrow(new org.springframework.mail.MailSendException("secret-otp-123456 SMTP credentials")).when(mail).send(any(SimpleMailMessage.class));
        String known=mvc.perform(post("/api/auth/password-reset/request").contentType("application/json").content("{\"email\":\"alice@example.test\"}"))
            .andExpect(status().isAccepted()).andReturn().getResponse().getContentAsString();
        String unknown=mvc.perform(post("/api/auth/password-reset/request").contentType("application/json").content("{\"email\":\"missing@example.test\"}"))
            .andExpect(status().isAccepted()).andReturn().getResponse().getContentAsString();
        var mapper=new com.fasterxml.jackson.databind.ObjectMapper();
        var knownBody=(com.fasterxml.jackson.databind.node.ObjectNode)mapper.readTree(known);
        var unknownBody=(com.fasterxml.jackson.databind.node.ObjectNode)mapper.readTree(unknown);
        knownBody.remove("timestamp"); unknownBody.remove("timestamp");
        assertThat(knownBody).isEqualTo(unknownBody);
        assertThat(known).doesNotContain("123456","credentials");
        awaitRequests();
        assertThat(otps.findById(id)).isPresent();
    }
    @Test void requestReturnsWhileOtpHashingIsBlocked() throws Exception {
        var entered=new CountDownLatch(1); var release=new CountDownLatch(1);
        doAnswer(call->{
            if(call.getArgument(0).toString().matches("[0-9]{6}")) {
                entered.countDown();
                assertThat(release.await(10,TimeUnit.SECONDS)).isTrue();
            }
            return call.callRealMethod();
        }).when(encoderSpy).encode(any(CharSequence.class));
        var caller=Executors.newSingleThreadExecutor();
        try {
            var response=caller.submit(()->mvc.perform(post("/api/auth/password-reset/request").contentType("application/json")
                .content("{\"email\":\"alice@example.test\"}")).andReturn().getResponse().getStatus());
            assertThat(entered.await(5,TimeUnit.SECONDS)).isTrue();
            assertThat(response.get(1,TimeUnit.SECONDS)).isEqualTo(202);
        } finally { release.countDown(); caller.shutdown(); assertThat(caller.awaitTermination(10,TimeUnit.SECONDS)).isTrue(); }
    }
    @Test void smtpRunsAfterOtpCommitWithoutHoldingTransaction() {
        doAnswer(call->{
            assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
            assertThat(otps.findById(id)).isPresent();
            messages.add(new SimpleMailMessage(call.getArgument(0,SimpleMailMessage.class)));
            return null;
        }).when(mail).send(any(SimpleMailMessage.class));
        reset.request("alice@example.test");
        awaitRequests();
        assertThat(messages).hasSize(1);
    }
    @Test void emailAdmissionLimitAlsoAppliesToUnknownAndCaseVariants() {
        for(String email:List.of("LATER@example.test","later@example.test","later@example.test")) {
            reset.request(email); awaitRequests();
        }
        accounts.saveAndFlush(Account.builder().email("later@example.test").passwordHash(encoder.encode("old-password")).fullName("Later").build());
        reset.request("later@example.test"); awaitRequests();
        assertThat(messages).isEmpty();
        now.set(now.get().plusSeconds(60));
        reset.request("later@example.test"); awaitRequests();
        assertThat(messages).hasSize(1);
    }
    @Test void fullBackgroundQueueKeepsTheSameAcceptedResponseForKnownAndUnknownEmail() throws Exception {
        var started=new CountDownLatch(2); var release=new CountDownLatch(1);
        Runnable blocking=()->{started.countDown();try {release.await(10,TimeUnit.SECONDS);} catch(InterruptedException ex) {Thread.currentThread().interrupt();}};
        try {
            passwordResetExecutor.execute(blocking); passwordResetExecutor.execute(blocking);
            assertThat(started.await(5,TimeUnit.SECONDS)).isTrue();
            for(int i=0;i<128;i++) passwordResetExecutor.execute(blocking);
            for(String email:List.of("alice@example.test","missing@example.test")) {
                mvc.perform(post("/api/auth/password-reset/request").contentType("application/json")
                    .content("{\"email\":\""+email+"\"}")).andExpect(status().isAccepted());
            }
            assertThat(otps.count()).isZero();
            assertThat(messages).isEmpty();
        } finally {release.countDown(); awaitRequests();}
    }
    @Test void apiNeverReturnsOtpPasswordOrHash() throws Exception {
        mvc.perform(post("/api/auth/password-reset/request").contentType("application/json").content("{\"email\":\"alice@example.test\"}"))
            .andExpect(status().isAccepted()).andExpect(jsonPath("$.data").doesNotExist());
        String otp=code();
        mvc.perform(post("/api/auth/password-reset/confirm").contentType("application/json")
            .content("{\"email\":\"alice@example.test\",\"otp\":\""+otp+"\",\"newPassword\":\"new-password\"}"))
            .andExpect(status().isOk()).andExpect(jsonPath("$.data").doesNotExist())
            .andExpect(content().string(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString(otp))))
            .andExpect(content().string(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("new-password"))));
    }
    @Test void rejectsWeakReusedPasswordAndMalformedSecretWithoutEchoingIt() throws Exception {
        reset.request("alice@example.test"); String otp=code();
        assertThatThrownBy(()->reset.reset("alice@example.test",otp,"old-password")).isInstanceOf(ApiException.class);
        assertThat(otps.findById(id).orElseThrow().isUsed()).isFalse();
        mvc.perform(post("/api/auth/password-reset/confirm").contentType("application/json")
            .content("{\"email\":\"alice@example.test\",\"otp\":\"sensitive-otp\",\"newPassword\":\"x\"}"))
            .andExpect(status().isBadRequest()).andExpect(content().string(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("sensitive-otp"))));
        assertThat(new PasswordResetController.ResetRequest("alice@example.test",otp,"new-password").toString()).doesNotContain(otp,"new-password","alice");
    }
    @Test void missingPolicyDisablesOnlyResetAndConfigControlsExpiryAndAttempts() {
        var ttl=policy.getOtpTtl();int max=policy.getMaxAttempts();
        try {
            policy.setMaxAttempts(0);
            assertThatThrownBy(()->reset.request("alice@example.test")).isInstanceOfSatisfying(ApiException.class,e->assertThat(e.getStatus().value()).isEqualTo(503));
            assertThat(auth.login(new LoginRequest("alice@example.test","old-password")).accountId()).isEqualTo(id);
            policy.setMaxAttempts(2);policy.setOtpTtl(Duration.ofSeconds(60));
            reset.request("alice@example.test");String otp=code();
            assertThat(otps.findById(id).orElseThrow().getExpiresAt()).isEqualTo(now.get().plusSeconds(60));
            for(int i=0;i<2;i++) assertThatThrownBy(()->reset.reset("alice@example.test",wrong(otp),"new-password"))
                .isInstanceOfSatisfying(ApiException.class,e->assertThat(e.getStatus().value()).isEqualTo(400));
            assertThatThrownBy(()->reset.reset("alice@example.test",otp,"new-password"))
                .isInstanceOfSatisfying(ApiException.class,e->assertThat(e.getStatus().value()).isEqualTo(429));
        } finally {policy.setOtpTtl(ttl);policy.setMaxAttempts(max);}
    }

    @Test void otpWorksJustBeforeTenMinutesButNotAtTheMark() {
        assertThat(policy.getOtpTtl()).isEqualTo(Duration.ofMinutes(10));
        assertThat(policy.getMaxAttempts()).isEqualTo(5);
        reset.request("alice@example.test"); String atMark=code(); Instant issued=now.get();
        now.set(issued.plus(Duration.ofMinutes(10)));
        assertThatThrownBy(()->reset.reset("alice@example.test",atMark,"new-password"))
            .isInstanceOfSatisfying(ApiException.class,e->assertThat(e.getStatus().value()).isEqualTo(400));
        assertThat(auth.login(new LoginRequest("alice@example.test","old-password")).accountId()).isEqualTo(id);
        reset.request("alice@example.test"); String beforeMark=code(); issued=now.get();
        now.set(issued.plus(Duration.ofMinutes(10)).minusMillis(1));
        reset.reset("alice@example.test",beforeMark,"new-password");
        assertThat(auth.login(new LoginRequest("alice@example.test","new-password")).accountId()).isEqualTo(id);
    }
    @Test void sixthWrongAttemptReturnsRateLimitedCodeAndThenUsedCodeStaysRejected() throws Exception {
        reset.request("alice@example.test"); String otp=code();
        String body="{\"email\":\"alice@example.test\",\"otp\":\""+wrong(otp)+"\",\"newPassword\":\"new-password\"}";
        for(int i=0;i<5;i++) mvc.perform(post("/api/auth/password-reset/confirm").contentType("application/json").content(body))
            .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").doesNotExist());
        String limited=mvc.perform(post("/api/auth/password-reset/confirm").contentType("application/json").content(body))
            .andExpect(status().isTooManyRequests()).andExpect(jsonPath("$.success").value(false))
            .andExpect(jsonPath("$.code").value("RATE_LIMITED")).andReturn().getResponse().getContentAsString();
        assertThat(limited).doesNotContain(otp,wrong(otp),"new-password","alice",id);
        // A fresh OTP after expiry works exactly once; replaying the consumed code is rejected and issues no session.
        now.set(now.get().plus(Duration.ofMinutes(10)));
        reset.request("alice@example.test"); String fresh=code();
        String ok="{\"email\":\"alice@example.test\",\"otp\":\""+fresh+"\",\"newPassword\":\"new-password\"}";
        mvc.perform(post("/api/auth/password-reset/confirm").contentType("application/json").content(ok))
            .andExpect(status().isOk()).andExpect(jsonPath("$.data").doesNotExist());
        String again="{\"email\":\"alice@example.test\",\"otp\":\""+fresh+"\",\"newPassword\":\"other-password\"}";
        mvc.perform(post("/api/auth/password-reset/confirm").contentType("application/json").content(again))
            .andExpect(status().isBadRequest()).andExpect(jsonPath("$.data").doesNotExist());
        assertThat(auth.login(new LoginRequest("alice@example.test","new-password")).accountId()).isEqualTo(id);
    }
    @Test void resetRevokesEveryOldSessionSoItCannotRefresh() {
        var first=auth.login(new LoginRequest("alice@example.test","old-password"));
        var second=auth.login(new LoginRequest("alice@example.test","old-password"));
        reset.request("alice@example.test"); reset.reset("alice@example.test",code(),"new-password");
        for(var session:List.of(first,second))
            assertThatThrownBy(()->auth.refresh(new com.socialapp.auth.dto.RefreshRequest(session.refreshToken())))
                .isInstanceOf(com.socialapp.common.exception.UnauthorizedException.class);
    }

}
