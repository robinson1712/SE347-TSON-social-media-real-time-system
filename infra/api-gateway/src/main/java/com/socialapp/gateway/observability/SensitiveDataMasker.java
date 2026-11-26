package com.socialapp.gateway.observability;

import java.util.Arrays;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/**
 * Masks credentials, tokens, passwords and phone numbers so that gateway logs
 * and error diagnostics never expose sensitive values verbatim.
 */
public final class SensitiveDataMasker {

    public static final String REDACTED = "[REDACTED]";
    public static final String REDACTED_JWT = "[REDACTED_JWT]";
    public static final String REDACTED_PHONE = "[REDACTED_PHONE]";

    private static final Set<String> SENSITIVE_HEADER_NAMES = Set.of(
            "authorization",
            "proxy-authorization",
            "cookie",
            "set-cookie",
            "x-api-key",
            "x-admin-bootstrap-token"
    );

    private static final Set<String> SENSITIVE_PARAM_KEYS = Set.of(
            "password",
            "currentpassword",
            "newpassword",
            "confirmpassword",
            "passwd",
            "pwd",
            "token",
            "accesstoken",
            "refreshtoken",
            "idtoken",
            "authorization",
            "auth",
            "secret",
            "apikey",
            "otp",
            "phone",
            "phonenumber",
            "mobile",
            "sdt",
            "tel",
            "cookie"
    );

    private static final Pattern BEARER_OR_BASIC_PATTERN = Pattern.compile(
            "(?i)\\b(Bearer|Basic)\\s+[A-Za-z0-9._~+/=-]+"
    );

    private static final Pattern WS_AUTH_PROTOCOL_PATTERN = Pattern.compile(
            "(?i)(^|[\\s,;])auth\\.[^\\s,;]+"
    );

    private static final Pattern JWT_PATTERN = Pattern.compile(
            "eyJ[A-Za-z0-9_-]{4,}\\.[A-Za-z0-9_-]{4,}\\.[A-Za-z0-9_-]{4,}"
    );

    private static final Pattern JSON_SENSITIVE_FIELD_PATTERN = Pattern.compile(
            "(?i)(\"(?:password|currentPassword|newPassword|confirmPassword|passwd|pwd|token|accessToken|access_token|refreshToken|refresh_token|idToken|id_token|authorization|secret|apiKey|api_key|otp|phone|phoneNumber|phone_number|mobile|sdt|tel)\"\\s*:\\s*\")([^\"]*)(\")"
    );

    private static final Pattern KEY_VALUE_SENSITIVE_PATTERN = Pattern.compile(
            "(?i)(?<![A-Za-z0-9_])(password|current_?password|new_?password|confirm_?password|passwd|pwd|access_?token|refresh_?token|id_?token|token|authorization|secret|api_?key|otp|phone_?number|phone|mobile|sdt|tel)(\\s*[=:]\\s*)([^&\\s,;\"'}\\]]+)"
    );

    private static final Pattern URL_ENCODED_E164_PHONE_PATTERN = Pattern.compile(
            "(?i)%2B[1-9][0-9]{8,14}(?![0-9])"
    );

    private static final Pattern STANDALONE_PHONE_PATTERN = Pattern.compile(
            "(?<![A-Za-z0-9_.-])(?:\\+[1-9][0-9 .-]{7,15}[0-9]|0[1-9][0-9 .-]{7,11}[0-9]|84[1-9][0-9]{8})(?![A-Za-z0-9_.-])"
    );

    private static final Pattern IPV4_PATTERN = Pattern.compile(
            "^\\d{1,3}(?:\\.\\d{1,3}){3}$"
    );

    private SensitiveDataMasker() {
    }

    public static String mask(String input) {
        if (input == null || input.isEmpty()) {
            return "";
        }
        String sanitized = input.replace('\r', ' ').replace('\n', ' ');
        sanitized = BEARER_OR_BASIC_PATTERN.matcher(sanitized).replaceAll("$1 " + REDACTED);
        sanitized = WS_AUTH_PROTOCOL_PATTERN.matcher(sanitized).replaceAll("$1auth." + REDACTED);
        sanitized = JWT_PATTERN.matcher(sanitized).replaceAll(REDACTED_JWT);
        sanitized = JSON_SENSITIVE_FIELD_PATTERN.matcher(sanitized).replaceAll("$1" + REDACTED + "$3");
        sanitized = KEY_VALUE_SENSITIVE_PATTERN.matcher(sanitized).replaceAll("$1$2" + REDACTED);
        sanitized = URL_ENCODED_E164_PHONE_PATTERN.matcher(sanitized).replaceAll(REDACTED_PHONE);
        sanitized = maskStandalonePhones(sanitized);
        return sanitized;
    }

    public static String maskPath(String path) {
        if (path == null || path.isEmpty()) {
            return "/";
        }
        return mask(path);
    }

    public static String maskQuery(String rawQuery) {
        if (rawQuery == null || rawQuery.isBlank()) {
            return "";
        }
        return Arrays.stream(rawQuery.split("&"))
                .map(SensitiveDataMasker::maskQueryPair)
                .collect(Collectors.joining("&"));
    }

    public static String maskHeaderValue(String headerName, String value) {
        if (value == null || value.isEmpty()) {
            return "";
        }
        if (headerName != null) {
            String lower = headerName.toLowerCase(Locale.ROOT);
            if (SENSITIVE_HEADER_NAMES.contains(lower)) {
                return REDACTED;
            }
            if ("sec-websocket-protocol".equals(lower)) {
                return Arrays.stream(value.split(","))
                        .map(String::trim)
                        .map(protocol -> protocol.toLowerCase(Locale.ROOT).startsWith("auth.")
                                ? "auth." + REDACTED
                                : mask(protocol))
                        .collect(Collectors.joining(", "));
            }
        }
        return mask(value);
    }

    private static String maskQueryPair(String pair) {
        int eq = pair.indexOf('=');
        if (eq < 0) {
            return mask(pair);
        }
        String rawKey = pair.substring(0, eq);
        String rawValue = pair.substring(eq + 1);
        String normalizedKey = rawKey.replace("_", "").replace("-", "").toLowerCase(Locale.ROOT);
        if (SENSITIVE_PARAM_KEYS.contains(normalizedKey)) {
            return rawKey + "=" + REDACTED;
        }
        return rawKey + "=" + mask(rawValue);
    }

    private static String maskStandalonePhones(String text) {
        Matcher matcher = STANDALONE_PHONE_PATTERN.matcher(text);
        StringBuffer out = new StringBuffer();
        while (matcher.find()) {
            String candidate = matcher.group();
            if (isLikelyPhoneNumber(candidate)) {
                matcher.appendReplacement(out, Matcher.quoteReplacement(REDACTED_PHONE));
            } else {
                matcher.appendReplacement(out, Matcher.quoteReplacement(candidate));
            }
        }
        matcher.appendTail(out);
        return out.toString();
    }

    private static boolean isLikelyPhoneNumber(String candidate) {
        if (IPV4_PATTERN.matcher(candidate).matches()) {
            return false;
        }
        String digits = candidate.replaceAll("[^0-9]", "");
        if (candidate.startsWith("+")) {
            return digits.length() >= 9 && digits.length() <= 15;
        }
        if (candidate.startsWith("0")) {
            return digits.length() >= 9 && digits.length() <= 11;
        }
        return candidate.startsWith("84") && digits.length() == 11;
    }
}
