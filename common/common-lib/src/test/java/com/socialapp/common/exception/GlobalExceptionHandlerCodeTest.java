package com.socialapp.common.exception;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.dto.ApiResponse;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class GlobalExceptionHandlerCodeTest {
    private final ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();

    @Test
    void errorCodeReachesTheResponseBody() throws Exception {
        var response = new GlobalExceptionHandler()
                .handleApiException(new ForbiddenException("No access", "PERMISSION_DENIED"));
        assertThat(response.getStatusCode().value()).isEqualTo(403);
        assertThat(response.getBody().code()).isEqualTo("PERMISSION_DENIED");
        assertThat(mapper.writeValueAsString(response.getBody())).contains("\"code\":\"PERMISSION_DENIED\"");
    }

    @Test
    void responsesWithoutCodeKeepTheirShape() throws Exception {
        String json = mapper.writeValueAsString(ApiResponse.success("ok"));
        assertThat(json).doesNotContain("\"code\"").contains("\"data\":\"ok\"");
        assertThat(mapper.writeValueAsString(new GlobalExceptionHandler()
                .handleApiException(new ForbiddenException("No access")).getBody())).doesNotContain("\"code\"");
    }
}
