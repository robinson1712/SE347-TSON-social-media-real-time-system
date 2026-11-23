package com.socialapp.auth.error;

import com.socialapp.common.exception.ConflictException;

/** 409 có mã lỗi cụ thể để client phân biệt trùng email với trùng số điện thoại. */
public class AuthConflictException extends ConflictException {
    public static final String PHONE_ALREADY_IN_USE = "PHONE_ALREADY_IN_USE";
    public static final String EMAIL_ALREADY_IN_USE = "EMAIL_ALREADY_IN_USE";

    private final String code;

    public AuthConflictException(String code, String message) {
        super(message);
        this.code = code;
    }

    public String getCode() {
        return code;
    }
}
