package com.socialapp.post.place;

import com.socialapp.common.exception.ApiException;
import org.springframework.http.HttpStatus;

final class PlaceRequestException extends ApiException {
    private final String code;

    PlaceRequestException(HttpStatus status, String code, String message) {
        super(status, message);
        this.code = code;
    }

    String code() {
        return code;
    }

    static PlaceRequestException invalid(String code, String message) {
        return new PlaceRequestException(HttpStatus.UNPROCESSABLE_ENTITY, code, message);
    }
}
