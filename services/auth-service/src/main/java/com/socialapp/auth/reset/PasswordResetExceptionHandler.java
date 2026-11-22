package com.socialapp.auth.reset;
import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.exception.ApiException;
import org.springframework.core.annotation.Order;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
@RestControllerAdvice(assignableTypes=PasswordResetController.class)
@Order(0)
public class PasswordResetExceptionHandler {
    @ExceptionHandler(ApiException.class) public ResponseEntity<?> api(ApiException ex) {
        return ResponseEntity.status(ex.getStatus()).body(ApiResponse.error(ex.getMessage()));
    }
    @ExceptionHandler({org.springframework.web.bind.MethodArgumentNotValidException.class,
            org.springframework.http.converter.HttpMessageNotReadableException.class})
    public ResponseEntity<?> invalid() { return ResponseEntity.badRequest().body(ApiResponse.error("Dữ liệu đặt lại mật khẩu không hợp lệ")); }
    @ExceptionHandler(Exception.class) public ResponseEntity<?> unexpected() {
        return ResponseEntity.internalServerError().body(ApiResponse.error("Không xử lý được yêu cầu đặt lại mật khẩu"));
    }
}
