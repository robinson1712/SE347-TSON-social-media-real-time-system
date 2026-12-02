package com.socialapp.gateway.filter;

import org.springframework.core.Ordered;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ServerWebExchange;
import org.springframework.web.server.WebFilter;
import org.springframework.web.server.WebFilterChain;
import reactor.core.publisher.Mono;

import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

/**
 * Service-to-service endpoints live under {@code /internal/**} and trust their callers.
 * No gateway route points there today; this filter keeps it that way even if a future
 * route uses a broad pattern, by answering 404 for any path that resolves to
 * {@code /internal}, including encoded or traversal spellings.
 */
@Component
public class InternalPathBlockWebFilter implements WebFilter, Ordered {

    @Override
    public Mono<Void> filter(ServerWebExchange exchange, WebFilterChain chain) {
        if (isInternalPath(exchange.getRequest().getURI().getRawPath())) {
            return GatewayErrorWriter.writeError(exchange, HttpStatus.NOT_FOUND, "NOT_FOUND", "Not found");
        }
        return chain.filter(exchange);
    }

    static boolean isInternalPath(String rawPath) {
        if (rawPath == null) {
            return false;
        }
        String decoded = rawPath;
        try {
            // Decode twice so %252F-style double encoding cannot hide the segment.
            decoded = URLDecoder.decode(URLDecoder.decode(rawPath.replace("+", "%2B"), StandardCharsets.UTF_8)
                    .replace("+", "%2B"), StandardCharsets.UTF_8);
        } catch (IllegalArgumentException malformed) {
            return true;
        }
        String normalized = decoded.replace('\\', '/').toLowerCase(Locale.ROOT);
        for (String segment : normalized.split("/")) {
            int matrix = segment.indexOf(';');
            String name = matrix >= 0 ? segment.substring(0, matrix) : segment;
            if ("internal".equals(name)) {
                return true;
            }
        }
        return false;
    }

    @Override
    public int getOrder() {
        return Ordered.HIGHEST_PRECEDENCE + 10;
    }
}
