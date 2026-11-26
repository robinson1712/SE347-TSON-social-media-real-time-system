package com.socialapp.gateway.filter;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.fasterxml.jackson.databind.json.JsonMapper;
import com.socialapp.gateway.dto.GatewayErrorResponse;
import com.socialapp.gateway.observability.RequestObservabilityWebFilter;
import org.springframework.core.io.buffer.DataBuffer;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.http.server.reactive.ServerHttpResponse;
import org.springframework.web.server.ServerWebExchange;
import reactor.core.publisher.Mono;

import java.nio.charset.StandardCharsets;

/**
 * Writes structured JSON error responses from gateway filters and exception handlers
 * while keeping {@code X-Request-Id} and ISO-8601 timestamps consistent.
 */
public final class GatewayErrorWriter {

    private static final ObjectMapper OBJECT_MAPPER = JsonMapper.builder()
            .findAndAddModules()
            .disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS)
            .build();

    private GatewayErrorWriter() {
    }

    public static Mono<Void> writeError(ServerWebExchange exchange, HttpStatusCode status, String code, String message) {
        ServerHttpResponse response = exchange.getResponse();
        response.setStatusCode(status);
        response.getHeaders().remove(HttpHeaders.CONTENT_LENGTH);
        response.getHeaders().setContentType(MediaType.APPLICATION_JSON);

        String requestId = resolveRequestId(exchange);
        if (requestId != null && !requestId.isBlank()) {
            response.getHeaders().set(RequestObservabilityWebFilter.REQUEST_ID_HEADER, requestId);
        }

        try {
            byte[] bytes = OBJECT_MAPPER.writeValueAsBytes(GatewayErrorResponse.of(code, message, requestId));
            DataBuffer buffer = response.bufferFactory().wrap(bytes);
            return response.writeWith(Mono.just(buffer));
        } catch (Exception e) {
            String safeCode = code == null ? "ERROR" : code.replace("\"", "");
            String fallback = "{\"success\":false,\"code\":\"" + safeCode + "\",\"message\":\"Request rejected\"}";
            DataBuffer buffer = response.bufferFactory().wrap(fallback.getBytes(StandardCharsets.UTF_8));
            return response.writeWith(Mono.just(buffer));
        }
    }

    public static String resolveRequestId(ServerWebExchange exchange) {
        Object attr = exchange.getAttribute(RequestObservabilityWebFilter.REQUEST_ID_ATTR);
        if (attr instanceof String id && !id.isBlank()) {
            return id;
        }
        String fromResponse = exchange.getResponse().getHeaders().getFirst(RequestObservabilityWebFilter.REQUEST_ID_HEADER);
        if (fromResponse != null && !fromResponse.isBlank()) {
            return fromResponse;
        }
        return exchange.getRequest().getHeaders().getFirst(RequestObservabilityWebFilter.REQUEST_ID_HEADER);
    }
}
