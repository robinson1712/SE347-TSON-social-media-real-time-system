package com.socialapp.common.exception;

import io.github.resilience4j.circuitbreaker.CallNotPermittedException;
import io.github.resilience4j.circuitbreaker.CircuitBreaker;
import org.junit.jupiter.api.Test;
import org.springframework.cloud.client.circuitbreaker.NoFallbackAvailableException;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.resource.NoResourceFoundException;

import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class GlobalExceptionHandlerTest {

    enum SampleEnum { POST, COMMENT }

    @RestController
    @RequestMapping("/test")
    static class SampleController {

        @GetMapping("/required")
        String required(@RequestParam SampleEnum targetType) {
            return targetType.name();
        }

        @PostMapping("/json")
        String json(@RequestBody Map<String, Object> body) {
            return body.toString();
        }

        @GetMapping("/missing-resource")
        String missingResource() throws NoResourceFoundException {
            throw new NoResourceFoundException(HttpMethod.GET, "api/missing");
        }

        @GetMapping("/unavailable")
        String unavailable() {
            throw new ServiceUnavailableException("Downstream unavailable");
        }

        @GetMapping("/boom")
        String boom() {
            throw new IllegalStateException("jdbc:postgresql://secret-host/db password=leak");
        }

        @GetMapping("/no-fallback")
        String noFallback() {
            throw new NoFallbackAvailableException("No fallback available.", new RuntimeException("timeout"));
        }

        @GetMapping("/circuit-open")
        String circuitOpen() {
            throw CallNotPermittedException.createCallNotPermittedException(CircuitBreaker.ofDefaults("user-service"));
        }

        @GetMapping("/wrapped-no-fallback")
        String wrappedNoFallback() {
            throw new RuntimeException("wrapper",
                    new NoFallbackAvailableException("No fallback available.", new RuntimeException("timeout")));
        }
    }

    private final MockMvc mvc = MockMvcBuilders.standaloneSetup(new SampleController())
            .setControllerAdvice(new GlobalExceptionHandler())
            .build();

    @Test
    void missingRequiredRequestParameterReturns400InsteadOf500() throws Exception {
        mvc.perform(get("/test/required"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.success").value(false));
    }

    @Test
    void invalidEnumParameterReturns400InsteadOf500() throws Exception {
        mvc.perform(get("/test/required").param("targetType", "INVALID"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.success").value(false))
                .andExpect(jsonPath("$.message").value("Invalid parameter: targetType"));
    }

    @Test
    void malformedJsonBodyReturns400InsteadOf500() throws Exception {
        mvc.perform(post("/test/json")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{broken"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.success").value(false))
                .andExpect(jsonPath("$.message").value("Malformed or invalid request payload"));
    }

    @Test
    void unsupportedHttpMethodReturns405InsteadOf500() throws Exception {
        mvc.perform(get("/test/json"))
                .andExpect(status().isMethodNotAllowed())
                .andExpect(jsonPath("$.success").value(false));
    }

    @Test
    void noResourceFoundReturns404InsteadOf500() throws Exception {
        mvc.perform(get("/test/missing-resource"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.success").value(false))
                .andExpect(jsonPath("$.message").value("Resource not found"));
    }

    @Test
    void serviceUnavailableExceptionReturns503() throws Exception {
        mvc.perform(get("/test/unavailable"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.success").value(false))
                .andExpect(jsonPath("$.message").value("Downstream unavailable"));
    }

    @Test
    void genericExceptionReturnsSanitized500WithoutLeakingInternalMessage() throws Exception {
        String body = mvc.perform(get("/test/boom"))
                .andExpect(status().isInternalServerError())
                .andExpect(jsonPath("$.success").value(false))
                .andExpect(jsonPath("$.message").value("Internal server error"))
                .andReturn().getResponse().getContentAsString();
        assertThat(body).doesNotContain("jdbc", "secret-host", "password=leak");
    }

    @Test
    void circuitBreakerAndNoFallbackExceptionsReturn503ServiceTemporarilyUnavailable() throws Exception {
        for (String path : new String[]{"/test/no-fallback", "/test/circuit-open", "/test/wrapped-no-fallback"}) {
            String body = mvc.perform(get(path))
                    .andExpect(status().isServiceUnavailable())
                    .andExpect(jsonPath("$.success").value(false))
                    .andExpect(jsonPath("$.message").value("Service temporarily unavailable"))
                    .andReturn().getResponse().getContentAsString();
            assertThat(body).doesNotContain("No fallback available");
        }
    }
}
