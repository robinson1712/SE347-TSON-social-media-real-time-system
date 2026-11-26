package com.socialapp.gateway.observability;

import com.socialapp.gateway.filter.GatewayErrorWriter;
import io.netty.channel.ChannelException;
import io.netty.channel.ConnectTimeoutException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.web.reactive.error.ErrorWebExceptionHandler;
import org.springframework.cloud.gateway.support.NotFoundException;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpStatusCode;
import org.springframework.stereotype.Component;
import org.springframework.web.ErrorResponse;
import org.springframework.web.server.ServerWebExchange;
import reactor.core.publisher.Mono;
import reactor.netty.http.client.PrematureCloseException;

import java.io.IOException;
import java.net.ConnectException;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;
import java.util.List;
import java.util.concurrent.TimeoutException;

/**
 * Custom WebFlux {@link ErrorWebExceptionHandler} running at {@code @Order(-2)}
 * (higher priority than Spring Boot's {@code DefaultErrorWebExceptionHandler} at {@code -1},
 * and replacing it via {@code @ConditionalOnMissingBean(ErrorWebExceptionHandler.class)}).
 * <p>
 * Guarantees that upstream failures (connection refused, timeout, premature close) and
 * unhandled gateway errors never log raw URLs, query parameters, tokens, passwords or phone
 * numbers, and always return a structured {@code GatewayErrorResponse} JSON envelope with
 * {@code traceId} and {@code X-Request-Id}.
 */
@Component
@Order(-2)
public class GatewayErrorWebExceptionHandler implements ErrorWebExceptionHandler, Ordered {

    private static final Logger log = LoggerFactory.getLogger(GatewayErrorWebExceptionHandler.class);

    public record ErrorDescriptor(HttpStatusCode status, String code, String message) {
    }

    @Override
    public int getOrder() {
        return -2;
    }

    @Override
    public Mono<Void> handle(ServerWebExchange exchange, Throwable ex) {
        String requestId = ensureRequestId(exchange);
        ErrorDescriptor descriptor = resolveError(ex);

        String method = String.valueOf(exchange.getRequest().getMethod());
        String maskedPath = SensitiveDataMasker.maskPath(exchange.getRequest().getURI().getRawPath());
        String maskedQuery = SensitiveDataMasker.maskQuery(exchange.getRequest().getURI().getRawQuery());
        String maskedError = formatMaskedError(ex);

        if (descriptor.status().is5xxServerError()) {
            log.error("gateway_error requestId={} method={} path={} query={} status={} code={} error={}",
                    requestId, method, maskedPath, maskedQuery,
                    descriptor.status().value(), descriptor.code(), maskedError);
        } else {
            log.warn("gateway_error requestId={} method={} path={} query={} status={} code={} error={}",
                    requestId, method, maskedPath, maskedQuery,
                    descriptor.status().value(), descriptor.code(), maskedError);
        }

        if (exchange.getResponse().isCommitted()) {
            // Avoid delegating back to HttpWebHandlerAdapter which logs raw unmasked URIs.
            return exchange.getResponse().setComplete();
        }

        copySafeErrorHeaders(exchange, ex);
        return GatewayErrorWriter.writeError(
                exchange,
                descriptor.status(),
                descriptor.code(),
                descriptor.message()
        );
    }

    static ErrorDescriptor resolveError(Throwable ex) {
        if (ex instanceof ErrorResponse errorResponse) {
            HttpStatusCode status = errorResponse.getStatusCode();
            if (status.value() != HttpStatus.INTERNAL_SERVER_ERROR.value()) {
                return descriptorForStatus(status);
            }
            ErrorDescriptor upstream = resolveUpstreamCause(ex.getCause());
            if (upstream != null) {
                return upstream;
            }
            return descriptorForStatus(status);
        }

        ErrorDescriptor upstream = resolveUpstreamCause(ex);
        if (upstream != null) {
            return upstream;
        }
        return new ErrorDescriptor(
                HttpStatus.INTERNAL_SERVER_ERROR,
                "INTERNAL_SERVER_ERROR",
                "Gateway internal error"
        );
    }

    private static ErrorDescriptor resolveUpstreamCause(Throwable ex) {
        boolean hasConnectFailure = false;
        boolean hasIoFailure = false;
        Throwable cursor = ex;
        int depth = 0;
        while (cursor != null && depth < 32) {
            if (cursor instanceof TimeoutException
                    || cursor instanceof io.netty.handler.timeout.TimeoutException
                    || cursor instanceof SocketTimeoutException
                    || cursor instanceof ConnectTimeoutException) {
                return new ErrorDescriptor(
                        HttpStatus.GATEWAY_TIMEOUT,
                        "GATEWAY_TIMEOUT",
                        "Upstream service timed out"
                );
            }
            if (cursor instanceof ConnectException || cursor instanceof NotFoundException) {
                hasConnectFailure = true;
            } else if (cursor instanceof UnknownHostException
                    || cursor instanceof PrematureCloseException
                    || cursor instanceof IOException
                    || cursor instanceof ChannelException) {
                hasIoFailure = true;
            }
            cursor = cursor.getCause();
            depth++;
        }
        if (hasConnectFailure) {
            return new ErrorDescriptor(
                    HttpStatus.SERVICE_UNAVAILABLE,
                    "SERVICE_UNAVAILABLE",
                    "Upstream service is unavailable"
            );
        }
        if (hasIoFailure) {
            return new ErrorDescriptor(
                    HttpStatus.BAD_GATEWAY,
                    "BAD_GATEWAY",
                    "Upstream service communication error"
            );
        }
        return null;
    }

    private static ErrorDescriptor descriptorForStatus(HttpStatusCode statusCode) {
        int code = statusCode.value();
        return switch (code) {
            case 400 -> new ErrorDescriptor(statusCode, "BAD_REQUEST", "Invalid request");
            case 401 -> new ErrorDescriptor(statusCode, "UNAUTHENTICATED", "Missing or invalid access token");
            case 403 -> new ErrorDescriptor(statusCode, "PERMISSION_DENIED", "Access denied");
            case 404 -> new ErrorDescriptor(statusCode, "NOT_FOUND", "Resource not found");
            case 405 -> new ErrorDescriptor(statusCode, "METHOD_NOT_ALLOWED", "Method not allowed");
            case 409 -> new ErrorDescriptor(statusCode, "CONFLICT", "Request conflict");
            case 413 -> new ErrorDescriptor(statusCode, "PAYLOAD_TOO_LARGE", "Payload too large");
            case 415 -> new ErrorDescriptor(statusCode, "UNSUPPORTED_MEDIA_TYPE", "Unsupported media type");
            case 429 -> new ErrorDescriptor(statusCode, "RATE_LIMITED", "Too many requests");
            case 502 -> new ErrorDescriptor(statusCode, "BAD_GATEWAY", "Upstream service communication error");
            case 503 -> new ErrorDescriptor(statusCode, "SERVICE_UNAVAILABLE", "Upstream service is unavailable");
            case 504 -> new ErrorDescriptor(statusCode, "GATEWAY_TIMEOUT", "Upstream service timed out");
            default -> {
                HttpStatus resolved = HttpStatus.resolve(code);
                String errorCode = resolved != null
                        ? resolved.name()
                        : (statusCode.is5xxServerError() ? "INTERNAL_SERVER_ERROR" : "CLIENT_ERROR");
                String message = statusCode.is5xxServerError()
                        ? "Gateway internal error"
                        : "Request rejected";
                yield new ErrorDescriptor(statusCode, errorCode, message);
            }
        };
    }

    private static String ensureRequestId(ServerWebExchange exchange) {
        Object attr = exchange.getAttribute(RequestObservabilityWebFilter.REQUEST_ID_ATTR);
        if (attr instanceof String id && !id.isBlank()) {
            return id;
        }
        String fromResponse = exchange.getResponse().getHeaders()
                .getFirst(RequestObservabilityWebFilter.REQUEST_ID_HEADER);
        if (fromResponse != null && !fromResponse.isBlank()) {
            exchange.getAttributes().put(RequestObservabilityWebFilter.REQUEST_ID_ATTR, fromResponse);
            return fromResponse;
        }
        String resolved = RequestObservabilityWebFilter.resolveRequestId(
                exchange.getRequest().getHeaders().getFirst(RequestObservabilityWebFilter.REQUEST_ID_HEADER));
        exchange.getAttributes().put(RequestObservabilityWebFilter.REQUEST_ID_ATTR, resolved);
        return resolved;
    }

    private static void copySafeErrorHeaders(ServerWebExchange exchange, Throwable ex) {
        if (!(ex instanceof ErrorResponse errorResponse)) {
            return;
        }
        HttpHeaders source = errorResponse.getHeaders();
        HttpHeaders target = exchange.getResponse().getHeaders();
        copyHeaderIfPresent(source, target, HttpHeaders.ALLOW);
        copyHeaderIfPresent(source, target, HttpHeaders.RETRY_AFTER);
    }

    private static void copyHeaderIfPresent(HttpHeaders source, HttpHeaders target, String headerName) {
        List<String> values = source.get(headerName);
        if (values != null && !values.isEmpty()) {
            target.put(headerName, values);
        }
    }

    static String formatMaskedError(Throwable ex) {
        if (ex == null) {
            return "UnknownError";
        }
        String name = ex.getClass().getSimpleName();
        String maskedMessage = SensitiveDataMasker.mask(ex.getMessage());
        StringBuilder sb = new StringBuilder();
        sb.append(maskedMessage.isEmpty() ? name : name + ": " + maskedMessage);

        Throwable cause = ex.getCause();
        int depth = 0;
        while (cause != null && cause != ex && depth < 5) {
            String causeName = cause.getClass().getSimpleName();
            String causeMsg = SensitiveDataMasker.mask(cause.getMessage());
            String causePart = causeMsg.isEmpty() ? causeName : causeName + ": " + causeMsg;
            if (!sb.toString().contains(causePart)) {
                sb.append(" | cause=").append(causePart);
            }
            cause = cause.getCause();
            depth++;
        }
        return sb.toString();
    }
}
