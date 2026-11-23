package com.socialapp.auth.controller;

import com.socialapp.auth.dto.RegisterRequest;
import com.socialapp.auth.error.AuthConflictException;
import com.socialapp.auth.error.AuthExceptionHandler;
import com.socialapp.auth.error.InvalidPhoneException;
import com.socialapp.auth.service.AuthService;
import com.socialapp.common.exception.GlobalExceptionHandler;
import com.socialapp.common.exception.UnauthorizedException;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class AuthControllerErrorTest {
    private final AuthService service = mock(AuthService.class);
    private final MockMvc mvc = MockMvcBuilders.standaloneSetup(new AuthController(service))
            .setControllerAdvice(new AuthExceptionHandler(), new GlobalExceptionHandler()).build();

    private String register(String email, String phone) {
        return "{" + (email == null ? "" : "\"email\":\"" + email + "\",")
                + "\"password\":\"secret-pass-1\",\"fullName\":\"User\""
                + (phone == null ? "" : ",\"phone\":\"" + phone + "\"") + "}";
    }

    @Test
    void missingEmailOrPhoneIsValidationErrorAndServiceIsNotCalled() throws Exception {
        mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON).content(register(null, "0901234567")))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.success").value(false))
                .andExpect(jsonPath("$.code").value("VALIDATION_ERROR"))
                .andExpect(jsonPath("$.errors.email").exists())
                .andExpect(jsonPath("$.errors.phone").doesNotExist());
        mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON).content(register("a@b.vn", "  ")))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("VALIDATION_ERROR"))
                .andExpect(jsonPath("$.errors.phone").exists());
        mvc.perform(post("/api/auth/login").contentType(MediaType.APPLICATION_JSON).content("{\"email\":\"a@b.vn\"}"))
                .andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.errors.password").exists());
        verify(service, never()).register(any());
        verify(service, never()).login(any());
    }

    @Test
    void serviceErrorsKeepStatusAndExposeStableCodes() throws Exception {
        when(service.register(any(RegisterRequest.class)))
                .thenThrow(new AuthConflictException(AuthConflictException.PHONE_ALREADY_IN_USE, "Phone number already in use"))
                .thenThrow(new AuthConflictException(AuthConflictException.EMAIL_ALREADY_IN_USE, "Email already in use"))
                .thenThrow(new InvalidPhoneException());
        var body = register("a@b.vn", "0901234567");
        mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("PHONE_ALREADY_IN_USE"))
                .andExpect(jsonPath("$.message").value("Phone number already in use"));
        mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("EMAIL_ALREADY_IN_USE"));
        mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.code").value("VALIDATION_ERROR"))
                .andExpect(jsonPath("$.errors.phone").exists());

        when(service.login(any())).thenThrow(new UnauthorizedException("Invalid credentials"));
        mvc.perform(post("/api/auth/login").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"a@b.vn\",\"password\":\"x\"}"))
                .andExpect(status().isUnauthorized()).andExpect(jsonPath("$.code").value("UNAUTHORIZED"));
    }

    @Test
    void unexpectedErrorDoesNotLeakInternalDetails() throws Exception {
        when(service.register(any())).thenThrow(new IllegalStateException("jdbc:postgresql://db password=hunter2"));
        var response = mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON)
                        .content(register("a@b.vn", "0901234567")))
                .andExpect(status().isInternalServerError())
                .andExpect(jsonPath("$.code").value("INTERNAL_ERROR"))
                .andReturn().getResponse().getContentAsString();
        assertThat(response).doesNotContain("hunter2", "jdbc", "secret-pass-1");
    }
}
