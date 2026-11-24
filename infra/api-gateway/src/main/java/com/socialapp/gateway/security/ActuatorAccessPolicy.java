package com.socialapp.gateway.security;

import java.util.List;
import java.util.Locale;

/**
 * Shared access policy for gateway Actuator endpoints: only {@code /actuator/health}
 * (including readiness/liveness subpaths) and {@code /actuator/info} are public.
 * Operational endpoints such as {@code /actuator/gateway/**} and {@code /actuator/prometheus}
 * require an authenticated {@code ADMIN} access token.
 */
public final class ActuatorAccessPolicy {

    private ActuatorAccessPolicy() {
    }

    public static boolean isActuatorPath(String path) {
        if (path == null || path.isEmpty()) {
            return false;
        }
        String normalized = stripTrailingSlashes(path);
        return "/actuator".equals(normalized) || normalized.startsWith("/actuator/");
    }

    public static boolean isPublicActuatorPath(String path) {
        if (path == null || path.isEmpty() || containsTraversalOrMatrix(path)) {
            return false;
        }
        String normalized = stripTrailingSlashes(path);
        return "/actuator/health".equals(normalized)
                || normalized.startsWith("/actuator/health/")
                || "/actuator/info".equals(normalized);
    }

    public static boolean hasAdminRole(List<String> roles) {
        if (roles == null || roles.isEmpty()) {
            return false;
        }
        return roles.stream()
                .filter(role -> role != null && !role.isBlank())
                .map(role -> role.trim().toUpperCase(Locale.ROOT))
                .anyMatch(role -> "ADMIN".equals(role) || "ROLE_ADMIN".equals(role));
    }

    private static boolean containsTraversalOrMatrix(String path) {
        return path.contains("..")
                || path.contains(";")
                || path.contains("\\")
                || path.contains("%");
    }

    private static String stripTrailingSlashes(String path) {
        int end = path.length();
        while (end > 1 && path.charAt(end - 1) == '/') {
            end--;
        }
        return path.substring(0, end);
    }
}
