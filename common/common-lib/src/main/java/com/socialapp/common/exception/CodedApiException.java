package com.socialapp.common.exception;

import org.springframework.http.HttpStatus;

import java.util.Map;

/** An API error that carries a stable machine-readable code (for example {@code PLACE_CLOSED}). */
public class CodedApiException extends ApiException {

    private final String code;
    private final Map<String, Object> details;

    public CodedApiException(HttpStatus status, String code, String message) {
        this(status, code, message, Map.of());
    }

    public CodedApiException(HttpStatus status, String code, String message, Map<String, Object> details) {
        super(status, message);
        this.code = code;
        this.details = details == null ? Map.of() : Map.copyOf(details);
    }

    public String getCode() {
        return code;
    }

    public Map<String, Object> getDetails() {
        return details;
    }

    /** 403 with a stable code, for actions the caller is not allowed to perform on this content. */
    public static CodedApiException permissionDenied(String message) {
        return new CodedApiException(HttpStatus.FORBIDDEN, "PERMISSION_DENIED", message);
    }

    /** 409 for any new write on content whose Place no longer accepts interactions. */
    public static CodedApiException placeClosed() {
        return new CodedApiException(HttpStatus.CONFLICT, "PLACE_CLOSED",
                "This Place is closed and no longer accepts new interactions");
    }
}
