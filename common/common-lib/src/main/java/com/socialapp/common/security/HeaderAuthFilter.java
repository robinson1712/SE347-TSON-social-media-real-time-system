package com.socialapp.common.security;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.annotation.Order;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.time.Instant;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.function.LongSupplier;

/**
 * Reads the X-User-Id / X-User-Roles headers set by api-gateway (after JWT
 * validation) and exposes them via {@link CurrentUserContext} for the
 * duration of the request.
 *
 * <p>api-gateway signs those headers ({@link GatewayTrustSignature}). A request
 * that carries a signature which does not match is always refused with 401.
 * Identity headers without a valid signature are refused as well, so a caller who
 * reaches a service port directly cannot pick whose identity to use. This is the
 * default of {@code app.security.require-gateway-auth}, so a service that starts
 * without Config Server (optional import) still fails closed. Only tests opt out
 * with {@code app.security.require-gateway-auth=false} or the no-arg constructor.
 * Requests without identity headers (internal Feign calls, health checks) pass
 * unchanged.</p>
 */
@Component
@Order(1)
public class HeaderAuthFilter extends OncePerRequestFilter {

    public static final String USER_ID_HEADER = "X-User-Id";
    public static final String USER_ROLES_HEADER = "X-User-Roles";

    private static final String DEFAULT_SECRET = "change-this-social-app-jwt-secret-key-must-be-at-least-256-bits";

    private final GatewayTrustSignature signature;
    private final boolean requireGatewayAuth;
    private final LongSupplier clock;

    /** Lenient filter without signature checks, for standalone MockMvc tests. */
    public HeaderAuthFilter() {
        this.signature = null;
        this.requireGatewayAuth = false;
        this.clock = () -> Instant.now().getEpochSecond();
    }

    @Autowired
    public HeaderAuthFilter(
            @Value("${jwt.secret:" + DEFAULT_SECRET + "}") String jwtSecret,
            @Value("${app.security.require-gateway-auth:true}") boolean requireGatewayAuth) {
        this(new GatewayTrustSignature(jwtSecret), requireGatewayAuth, () -> Instant.now().getEpochSecond());
    }

    public HeaderAuthFilter(GatewayTrustSignature signature, boolean requireGatewayAuth, LongSupplier clock) {
        this.signature = signature;
        this.requireGatewayAuth = requireGatewayAuth;
        this.clock = clock;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain filterChain)
            throws ServletException, IOException {
        try {
            String userId = request.getHeader(USER_ID_HEADER);
            String rolesHeader = request.getHeader(USER_ROLES_HEADER);
            if (!trusted(request, userId, rolesHeader)) {
                reject(response);
                return;
            }
            List<String> roles = (rolesHeader == null || rolesHeader.isBlank())
                    ? Collections.emptyList()
                    : Arrays.asList(rolesHeader.split(","));
            if (userId != null && !userId.isBlank()) {
                CurrentUserContext.set(userId.trim(), roles);
            }
            filterChain.doFilter(request, response);
        } finally {
            CurrentUserContext.clear();
        }
    }

    private boolean trusted(HttpServletRequest request, String userId, String rolesHeader) {
        if (signature == null) {
            return true;
        }
        String presented = request.getHeader(GatewayTrustSignature.SIGNATURE_HEADER);
        boolean claimsIdentity = userId != null || rolesHeader != null;
        if (presented == null) {
            return !(requireGatewayAuth && claimsIdentity);
        }
        return signature.verify(userId, rolesHeader,
                request.getHeader(GatewayTrustSignature.TIMESTAMP_HEADER), presented, clock.getAsLong());
    }

    private static void reject(HttpServletResponse response) throws IOException {
        response.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
        response.setContentType(MediaType.APPLICATION_JSON_VALUE);
        response.setCharacterEncoding("UTF-8");
        response.getWriter().write(
                "{\"success\":false,\"message\":\"Identity headers must come from api-gateway\",\"timestamp\":\""
                        + Instant.now() + "\",\"code\":\"UNAUTHENTICATED\"}");
    }
}
