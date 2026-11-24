package com.socialapp.auth.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.auth.config.AdminBootstrapToken;
import com.socialapp.auth.controller.AuthController;
import com.socialapp.auth.entity.AccountStatus;
import com.socialapp.auth.error.AuthExceptionHandler;
import com.socialapp.auth.repository.AccountRepository;
import com.socialapp.auth.repository.RefreshTokenRepository;
import com.socialapp.common.exception.GlobalExceptionHandler;
import com.socialapp.common.security.JwtTokenProvider;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Luồng HTTP đăng ký → đăng nhập → refresh → đăng xuất và tài khoản bị khóa trên PostgreSQL thật.
 * Cùng cấu hình Spring với RegisterPhonePostgresTest để dùng chung context và database kiểm thử.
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
class AuthFlowPostgresTest {
    private static final String PASSWORD = "  Mật-khẩu bí mật 123  ";

    @Autowired private AuthService service;
    @Autowired private AccountRepository accounts;
    @Autowired private RefreshTokenRepository refreshTokens;
    @MockBean private PasswordEncoder encoder;
    @MockBean private JwtTokenProvider tokens;
    @MockBean private KafkaTemplate<String, Object> kafka;

    private final ObjectMapper mapper = new ObjectMapper();
    private MockMvc mvc;

    @BeforeEach
    void setup() {
        refreshTokens.deleteAll();
        accounts.deleteAll();
        when(encoder.encode(anyString())).thenAnswer(call -> "hash:" + call.getArgument(0));
        when(encoder.matches(anyString(), anyString()))
                .thenAnswer(call -> call.getArgument(1).equals("hash:" + call.getArgument(0)));
        when(tokens.generateAccessToken(anyString(), anyList())).thenAnswer(call -> "access-" + UUID.randomUUID());
        when(tokens.generateRefreshToken(anyString())).thenAnswer(call -> "refresh-" + UUID.randomUUID());
        when(tokens.getRefreshTokenExpirationMs()).thenReturn(3_600_000L);
        mvc = MockMvcBuilders.standaloneSetup(new AuthController(service))
                .setControllerAdvice(new AuthExceptionHandler(), new GlobalExceptionHandler()).build();
    }

    private ResultActions call(String path, Map<String, ?> body) throws Exception {
        return mvc.perform(post(path).contentType(MediaType.APPLICATION_JSON).content(mapper.writeValueAsString(body)));
    }

    private Map<String, Object> registration(String email, String phone) {
        var body = new LinkedHashMap<String, Object>();
        if (email != null) body.put("email", email);
        body.put("password", PASSWORD);
        body.put("fullName", "  Người Dùng  ");
        if (phone != null) body.put("phone", phone);
        return body;
    }

    private JsonNode json(ResultActions result) throws Exception {
        return mapper.readTree(result.andReturn().getResponse().getContentAsByteArray());
    }

    private String body(ResultActions result) throws Exception {
        return result.andReturn().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
    }

    @Test
    void registrationReturnsSpecificCodesForMissingFieldsDuplicatePhoneAndValidData(CapturedOutput output) throws Exception {
        // AC6 theo thứ tự: thiếu email, thiếu SĐT, đủ hai trường, trùng SĐT.
        var missingEmail = call("/api/auth/register", registration(null, "0901234567"))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.success").value(false))
                .andExpect(jsonPath("$.code").value("VALIDATION_ERROR"))
                .andExpect(jsonPath("$.errors.email").exists());
        var missingPhone = call("/api/auth/register", registration("a@example.test", null))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("VALIDATION_ERROR"))
                .andExpect(jsonPath("$.errors.phone").exists());
        call("/api/auth/register", registration("a@example.test", "  090 123-4567 "))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.email").value("a@example.test"));
        var duplicatePhone = call("/api/auth/register", registration("b@example.test", "+84 90 123 4567"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("PHONE_ALREADY_IN_USE"));

        assertThat(accounts.count()).isEqualTo(1);
        assertThat(accounts.existsByPhoneAndStatus("+84901234567", AccountStatus.ACTIVE)).isTrue();
        assertThat(accounts.findByEmail("b@example.test")).isEmpty();
        // AC2: response và log không chứa mật khẩu hay số điện thoại người dùng gửi lên.
        for (var result : new ResultActions[]{missingEmail, missingPhone, duplicatePhone}) {
            assertThat(body(result)).doesNotContain(PASSWORD.strip(), "0901234567", "90 123 4567", "hash:");
        }
        assertThat(output.getAll()).doesNotContain(PASSWORD.strip());
    }

    @Test
    void invalidPhoneAndEmailAreValidationErrorsWithoutEchoingInput() throws Exception {
        var invalidPhone = call("/api/auth/register", registration("a@example.test", "12345678"))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("VALIDATION_ERROR"))
                .andExpect(jsonPath("$.errors.phone").exists());
        assertThat(body(invalidPhone)).doesNotContain("12345678");
        call("/api/auth/register", registration("not-an-email", "0901234567"))
                .andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.errors.email").exists());
        call("/api/auth/register", registration("a@example.test", "phone<script>"))
                .andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.errors.phone").exists());
        mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"a@example.test\",\"password\":\"" + PASSWORD + "\""))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("MALFORMED_REQUEST"))
                .andExpect(result -> assertThat(result.getResponse().getContentAsString()).doesNotContain(PASSWORD.strip()));
        assertThat(accounts.count()).isZero();
    }

    @Test
    void emailIsTrimmedAndCaseInsensitiveWhilePasswordIsKeptExactly() throws Exception {
        call("/api/auth/register", registration("  New.User@Example.TEST ", "0901234567")).andExpect(status().isOk());
        var stored = accounts.findByEmail("new.user@example.test").orElseThrow();
        assertThat(stored.getFullName()).isEqualTo("Người Dùng");
        assertThat(stored.getPhone()).isEqualTo("+84901234567");
        assertThat(stored.getPasswordHash()).isEqualTo("hash:" + PASSWORD);

        call("/api/auth/register", registration("NEW.user@example.test", "0912345678"))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("EMAIL_ALREADY_IN_USE"));
        call("/api/auth/login", Map.of("email", " NEW.USER@example.test ", "password", PASSWORD))
                .andExpect(status().isOk());
        call("/api/auth/login", Map.of("email", "new.user@example.test", "password", PASSWORD.strip()))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void sessionLifecycleRevokesRefreshTokenOnLogout() throws Exception {
        call("/api/auth/register", registration("a@example.test", "0901234567")).andExpect(status().isOk());
        var login = json(call("/api/auth/login", Map.of("email", "a@example.test", "password", PASSWORD))
                .andExpect(status().isOk())).get("data");
        String refresh = login.get("refreshToken").asText();
        assertThat(login.get("accessToken").asText()).startsWith("access-");

        call("/api/auth/refresh", Map.of("refreshToken", refresh)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.accessToken").exists());
        call("/api/auth/logout", Map.of("refreshToken", refresh)).andExpect(status().isOk());
        call("/api/auth/refresh", Map.of("refreshToken", refresh)).andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("UNAUTHORIZED"));
        call("/api/auth/refresh", Map.of("refreshToken", "refresh-unknown")).andExpect(status().isUnauthorized());

        // Phiên khác của cùng tài khoản không bị ảnh hưởng và có thể đăng nhập lại.
        var again = json(call("/api/auth/login", Map.of("email", "a@example.test", "password", PASSWORD))
                .andExpect(status().isOk())).get("data");
        call("/api/auth/refresh", Map.of("refreshToken", again.get("refreshToken").asText())).andExpect(status().isOk());
    }

    @Test
    void restrictedAccountGetsNoTokenAtLoginOrRefresh() throws Exception {
        var registered = json(call("/api/auth/register", registration("a@example.test", "0901234567"))
                .andExpect(status().isOk())).get("data");
        String oldRefresh = registered.get("refreshToken").asText();
        var account = accounts.findByEmail("a@example.test").orElseThrow();
        account.setStatus(AccountStatus.BANNED);
        accounts.saveAndFlush(account);

        call("/api/auth/login", Map.of("email", "a@example.test", "password", PASSWORD))
                .andExpect(status().isUnauthorized()).andExpect(jsonPath("$.data").doesNotExist());
        call("/api/auth/refresh", Map.of("refreshToken", oldRefresh))
                .andExpect(status().isUnauthorized()).andExpect(jsonPath("$.data").doesNotExist());
        assertThat(refreshTokens.count()).isEqualTo(1);

        // Số điện thoại của tài khoản bị khóa được dùng lại cho tài khoản mới hoạt động.
        call("/api/auth/register", registration("b@example.test", "0901234567")).andExpect(status().isOk());
    }
}
