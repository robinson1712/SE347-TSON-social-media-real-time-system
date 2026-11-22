package com.socialapp.auth.reset;
import com.socialapp.common.exception.ApiException;
import org.springframework.http.HttpStatus;
/** Only expected OTP failures commit the attempt counter. Other failures roll back. */
public class OtpRejectedException extends ApiException {
    public OtpRejectedException(HttpStatus status) { super(status, "OTP không hợp lệ, đã hết hạn hoặc đã dùng"); }
}
