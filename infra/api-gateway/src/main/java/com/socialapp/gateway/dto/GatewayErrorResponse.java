package com.socialapp.gateway.dto;

import com.fasterxml.jackson.annotation.JsonInclude;

import java.time.Instant;

/**
 * Standard JSON error envelope returned directly by api-gateway (e.g. 401, 403, 429).
 * Matches the SE347 error contract ({@code success}, {@code code}, {@code message},
 * {@code traceId}, {@code timestamp}) consumed by frontend-web and downstream clients.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record GatewayErrorResponse(
        boolean success,
        String code,
        String message,
        String traceId,
        Instant timestamp
) {
    public static GatewayErrorResponse of(String code, String message, String traceId) {
        return new GatewayErrorResponse(false, code, message, traceId, Instant.now());
    }
}
