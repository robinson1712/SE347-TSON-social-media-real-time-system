package com.socialapp.auth.error;

import com.socialapp.common.exception.BadRequestException;

/** Số điện thoại thiếu hoặc không chuẩn hóa được; API auth trả 422 VALIDATION_ERROR cho trường {@code phone}. */
public class InvalidPhoneException extends BadRequestException {
    public InvalidPhoneException() {
        super("Phone number is required and must be valid");
    }
}
