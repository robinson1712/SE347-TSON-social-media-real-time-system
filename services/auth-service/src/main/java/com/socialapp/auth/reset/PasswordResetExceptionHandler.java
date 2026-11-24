package com.socialapp.auth.reset;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.socialapp.common.exception.ApiException;
import org.springframework.core.annotation.Order;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import java.time.Instant;
/**
 * Password endpoints never fall through to the global handler, whose 500 body echoes
 * exception text that could contain request secrets.
 */
@RestControllerAdvice(assignableTypes={PasswordResetController.class, PasswordChangeController.class})
@Order(0)
public class PasswordResetExceptionHandler {
    public static final String RATE_LIMITED = "RATE_LIMITED";

    /** ApiResponse error envelope plus a machine-readable code for throttled requests. */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record ErrorBody(boolean success, String code, String message, Instant timestamp) {
        static ErrorBody of(HttpStatusCode status, String message) {
            return new ErrorBody(false, status.value()==429 ? RATE_LIMITED : null, message, Instant.now());
        }
    }

    @ExceptionHandler(ApiException.class) public ResponseEntity<ErrorBody> api(ApiException ex) {
        return ResponseEntity.status(ex.getStatus()).body(ErrorBody.of(ex.getStatus(), ex.getMessage()));
    }
    @ExceptionHandler({org.springframework.web.bind.MethodArgumentNotValidException.class,
            org.springframework.http.converter.HttpMessageNotReadableException.class})
    public ResponseEntity<ErrorBody> invalid() {
        return ResponseEntity.badRequest().body(ErrorBody.of(HttpStatus.BAD_REQUEST, "Dữ liệu mật khẩu không hợp lệ"));
    }
    @ExceptionHandler(Exception.class) public ResponseEntity<ErrorBody> unexpected() {
        return ResponseEntity.internalServerError().body(ErrorBody.of(HttpStatus.INTERNAL_SERVER_ERROR, "Không xử lý được yêu cầu về mật khẩu"));
    }
}
