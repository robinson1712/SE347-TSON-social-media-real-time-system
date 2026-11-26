package com.socialapp.common.exception;

import org.springframework.http.HttpStatus;

public class ForbiddenException extends ApiException {
    public ForbiddenException(String message) {
        super(HttpStatus.FORBIDDEN, message);
    }

    public ForbiddenException(String message, String code) {
        super(HttpStatus.FORBIDDEN, message, code);
    }
}
