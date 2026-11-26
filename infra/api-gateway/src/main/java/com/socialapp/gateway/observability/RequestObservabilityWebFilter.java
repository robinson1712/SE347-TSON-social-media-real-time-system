package com.socialapp.gateway.observability;

import io.netty.channel.ChannelException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.cloud.gateway.route.Route;
import org.springframework.cloud.gateway.support.NotFoundException;
import org.springframework.cloud.gateway.support.ServerWebExchangeUtils;
import org.springframework.core.Ordered;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.server.reactive.ServerHttpRequest;
import org.springframework.http.server.reactive.ServerHttpResponse;
import org.springframework.stereotype.Component;
import org.springframework.web.ErrorResponse;
import org.springframework.web.server.ServerWebExchange;
import org.springframework.web.server.WebFilter;
import org.springframework.web.server.WebFilterChain;
import reactor.core.publisher.Mono;

import java.io.IOException;
import java.net.ConnectException;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.time.Clock;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Pattern;

/**
 * Attaches and propagates a correlation ID ({@code X-Request-Id}), records
 * request latency and downstream service health transitions ({@code DOWN} and
 * {@code RECOVERED}), and sanitizes all logged fields so secrets, tokens,
 * passwords and phone numbers never reach log output.
 * <p>
 * Never reads or buffers request/response bodies so WebSocket upgrades and
 * large multipart media uploads stream untouched.
 */
@Component
public class RequestObservabilityWebFilter implements WebFilter, Ordered {

    public static final String REQUEST_ID_HEADER = "X-Request-Id";
    public static final String REQUEST_ID_ATTR = "gateway.requestId";

    private static final Logger log = LoggerFactory.getLogger(RequestObservabilityWebFilter.class);
    private static final Pattern SAFE_REQUEST_ID_PATTERN = Pattern.compile("^[A-Za-z0-9._:-]{1,128}$");

    private final UpstreamHealthTracker healthTracker;
    private final Clock clock;

    public RequestObservabilityWebFilter(UpstreamHealthTracker healthTracker, Clock clock) {
        this.healthTracker = healthTracker;
        this.clock = clock;
    }

    @Override
    public Mono<Void> filter(ServerWebExchange exchange, WebFilterChain chain) {
        long startedAtMillis = clock.millis();
        String incomingRequestId = exchange.getRequest().getHeaders().getFirst(REQUEST_ID_HEADER);
        String requestId = resolveRequestId(incomingRequestId);

        ServerHttpRequest mutatedRequest = exchange.getRequest().mutate()
                .headers(headers -> headers.set(REQUEST_ID_HEADER, requestId))
                .build();
        ServerWebExchange mutatedExchange = exchange.mutate().request(mutatedRequest).build();
        mutatedExchange.getAttributes().put(REQUEST_ID_ATTR, requestId);

        ServerHttpResponse response = mutatedExchange.getResponse();
        setRequestIdHeaderSafely(response, requestId);
        response.beforeCommit(() -> {
            setRequestIdHeaderSafely(response, requestId);
            return Mono.empty();
        });

        AtomicBoolean completed = new AtomicBoolean(false);
        return chain.filter(mutatedExchange)
                .doOnSuccess(ignored -> {
                    if (completed.compareAndSet(false, true)) {
                        recordSuccessOutcome(mutatedExchange, requestId, elapsedMillis(startedAtMillis));
                    }
                })
                .doOnError(ex -> {
                    if (completed.compareAndSet(false, true)) {
                        recordErrorOutcome(mutatedExchange, requestId, elapsedMillis(startedAtMillis), ex);
                    }
                })
                .doOnCancel(() -> {
                    if (completed.compareAndSet(false, true)) {
                        recordCancelledOutcome(mutatedExchange, requestId, elapsedMillis(startedAtMillis));
                    }
                });
    }

    @Override
    public int getOrder() {
        return Ordered.HIGHEST_PRECEDENCE + 10;
    }

    public static String resolveRequestId(String incoming) {
        if (incoming != null) {
            String trimmed = incoming.trim();
            if (SAFE_REQUEST_ID_PATTERN.matcher(trimmed).matches()) {
                return trimmed;
            }
        }
        return UUID.randomUUID().toString();
    }

    private void recordSuccessOutcome(ServerWebExchange exchange, String requestId, long durationMs) {
        HttpStatusCode statusCode = exchange.getResponse().getStatusCode();
        int status = statusCode != null ? statusCode.value() : HttpStatus.OK.value();
        Route route = exchange.getAttribute(ServerWebExchangeUtils.GATEWAY_ROUTE_ATTR);
        String routeId = route != null ? route.getId() : "gateway";
        String serviceName = resolveServiceName(route);

        String method = String.valueOf(exchange.getRequest().getMethod());
        String maskedPath = SensitiveDataMasker.maskPath(exchange.getRequest().getURI().getRawPath());
        String maskedQuery = SensitiveDataMasker.maskQuery(exchange.getRequest().getURI().getRawQuery());

        if (serviceName != null) {
            if (isUpstreamFailureStatus(status)) {
                UpstreamHealthTracker.Transition transition = healthTracker.recordFailure(
                        serviceName, status, requestId, durationMs, "HTTP " + status);
                if (transition == UpstreamHealthTracker.Transition.DEGRADED_TO_DOWN) {
                    log.error("Upstream service DOWN service={} status={} durationMs={} requestId={} path={}",
                            serviceName, status, durationMs, requestId, maskedPath);
                } else {
                    log.warn("Upstream service still DOWN service={} status={} durationMs={} requestId={} path={}",
                            serviceName, status, durationMs, requestId, maskedPath);
                }
            } else {
                UpstreamHealthTracker.Transition transition = healthTracker.recordSuccess(
                        serviceName, status, requestId, durationMs);
                if (transition == UpstreamHealthTracker.Transition.RECOVERED_TO_UP) {
                    log.info("Upstream service RECOVERED service={} status={} durationMs={} requestId={} path={}",
                            serviceName, status, durationMs, requestId, maskedPath);
                }
            }
        }

        String targetService = serviceName != null ? serviceName : "gateway";
        if (status >= 500) {
            log.error("gateway_request requestId={} method={} path={} query={} route={} service={} status={} durationMs={}",
                    requestId, method, maskedPath, maskedQuery, routeId, targetService, status, durationMs);
        } else if (status == 401 || status == 403 || status == 429) {
            log.warn("gateway_request requestId={} method={} path={} query={} route={} service={} status={} durationMs={}",
                    requestId, method, maskedPath, maskedQuery, routeId, targetService, status, durationMs);
        } else {
            log.info("gateway_request requestId={} method={} path={} query={} route={} service={} status={} durationMs={}",
                    requestId, method, maskedPath, maskedQuery, routeId, targetService, status, durationMs);
        }
    }

    private void recordErrorOutcome(ServerWebExchange exchange, String requestId, long durationMs, Throwable ex) {
        Route route = exchange.getAttribute(ServerWebExchangeUtils.GATEWAY_ROUTE_ATTR);
        String routeId = route != null ? route.getId() : "gateway";
        String serviceName = resolveServiceName(route);
        int status = resolveExceptionStatus(ex, exchange);

        String method = String.valueOf(exchange.getRequest().getMethod());
        String maskedPath = SensitiveDataMasker.maskPath(exchange.getRequest().getURI().getRawPath());
        String maskedQuery = SensitiveDataMasker.maskQuery(exchange.getRequest().getURI().getRawQuery());
        String errorSummary = formatMaskedError(ex);

        if (serviceName != null && isUpstreamFailureException(status, ex)) {
            UpstreamHealthTracker.Transition transition = healthTracker.recordFailure(
                    serviceName, status, requestId, durationMs, errorSummary);
            if (transition == UpstreamHealthTracker.Transition.DEGRADED_TO_DOWN) {
                log.error("Upstream service DOWN service={} status={} durationMs={} requestId={} path={} error={}",
                        serviceName, status, durationMs, requestId, maskedPath, errorSummary);
            } else {
                log.warn("Upstream service still DOWN service={} status={} durationMs={} requestId={} path={} error={}",
                        serviceName, status, durationMs, requestId, maskedPath, errorSummary);
            }
        }

        String targetService = serviceName != null ? serviceName : "gateway";
        if (status >= 500) {
            log.error("gateway_request requestId={} method={} path={} query={} route={} service={} status={} durationMs={} error={}",
                    requestId, method, maskedPath, maskedQuery, routeId, targetService, status, durationMs, errorSummary);
        } else {
            log.warn("gateway_request requestId={} method={} path={} query={} route={} service={} status={} durationMs={} error={}",
                    requestId, method, maskedPath, maskedQuery, routeId, targetService, status, durationMs, errorSummary);
        }
    }

    private void recordCancelledOutcome(ServerWebExchange exchange, String requestId, long durationMs) {
        Route route = exchange.getAttribute(ServerWebExchangeUtils.GATEWAY_ROUTE_ATTR);
        String routeId = route != null ? route.getId() : "gateway";
        String serviceName = resolveServiceName(route);
        String method = String.valueOf(exchange.getRequest().getMethod());
        String maskedPath = SensitiveDataMasker.maskPath(exchange.getRequest().getURI().getRawPath());
        log.info("gateway_request requestId={} method={} path={} route={} service={} status=CANCELLED durationMs={}",
                requestId, method, maskedPath, routeId, serviceName != null ? serviceName : "gateway", durationMs);
    }

    private long elapsedMillis(long startedAtMillis) {
        return Math.max(0L, clock.millis() - startedAtMillis);
    }

    private static void setRequestIdHeaderSafely(ServerHttpResponse response, String requestId) {
        if (response.isCommitted()) {
            return;
        }
        try {
            response.getHeaders().set(REQUEST_ID_HEADER, requestId);
        } catch (UnsupportedOperationException ignored) {
            // Read-only headers after WebSocket upgrade or downstream commit.
        }
    }

    private static String resolveServiceName(Route route) {
        if (route == null) {
            return null;
        }
        URI uri = route.getUri();
        if (uri != null) {
            String scheme = uri.getScheme();
            if ("lb".equalsIgnoreCase(scheme) || "lb:ws".equalsIgnoreCase(scheme) || "lb:wss".equalsIgnoreCase(scheme)) {
                if (uri.getHost() != null && !uri.getHost().isBlank()) {
                    return uri.getHost().toLowerCase(Locale.ROOT);
                }
            }
        }
        return route.getId();
    }

    private static boolean isUpstreamFailureStatus(int status) {
        return status == HttpStatus.BAD_GATEWAY.value()
                || status == HttpStatus.SERVICE_UNAVAILABLE.value()
                || status == HttpStatus.GATEWAY_TIMEOUT.value();
    }

    private static boolean isUpstreamFailureException(int status, Throwable ex) {
        if (isUpstreamFailureStatus(status)) {
            return true;
        }
        Throwable cursor = ex;
        int depth = 0;
        while (cursor != null && depth < 32) {
            if (cursor instanceof ConnectException
                    || cursor instanceof TimeoutException
                    || cursor instanceof io.netty.handler.timeout.TimeoutException
                    || cursor instanceof SocketTimeoutException
                    || cursor instanceof NotFoundException
                    || cursor instanceof IOException
                    || cursor instanceof ChannelException) {
                return true;
            }
            cursor = cursor.getCause();
            depth++;
        }
        return false;
    }

    private static int resolveExceptionStatus(Throwable ex, ServerWebExchange exchange) {
        if (ex instanceof ErrorResponse errorResponse) {
            return errorResponse.getStatusCode().value();
        }
        int resolved = GatewayErrorWebExceptionHandler.resolveError(ex).status().value();
        if (resolved != HttpStatus.INTERNAL_SERVER_ERROR.value()) {
            return resolved;
        }
        HttpStatusCode existing = exchange.getResponse().getStatusCode();
        if (existing != null && existing.value() >= 400) {
            return existing.value();
        }
        return resolved;
    }

    private static String formatMaskedError(Throwable ex) {
        return GatewayErrorWebExceptionHandler.formatMaskedError(ex);
    }
}
