package com.socialapp.auth.error;

import com.socialapp.auth.controller.AdminAccountController;
import com.socialapp.auth.controller.AuthController;
import com.socialapp.auth.controller.InternalAuthController;
import com.socialapp.auth.dto.RegisterRequest;
import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.exception.ApiException;
import lombok.extern.slf4j.Slf4j;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

import java.util.Map;
import java.util.TreeMap;
import java.util.stream.Collectors;

/**
 * Mã lỗi ổn định cho đăng ký/đăng nhập/phiên. Body lỗi không chứa mật khẩu, token, OTP hay giá trị
 * người dùng nhập; lỗi bất ngờ chỉ ghi loại exception vào log.
 */
@Slf4j
@Order(Ordered.HIGHEST_PRECEDENCE)
@RestControllerAdvice(assignableTypes = {AuthController.class, InternalAuthController.class, AdminAccountController.class})
public class AuthExceptionHandler {
    public static final String VALIDATION_ERROR = "VALIDATION_ERROR";
    public static final String MALFORMED_REQUEST = "MALFORMED_REQUEST";

    @ExceptionHandler(MethodArgumentNotValidException.class)
    public ResponseEntity<?> invalid(MethodArgumentNotValidException ex) {
        if (ex.getParameter().getParameterType() != RegisterRequest.class) {
            // Login/refresh/logout giữ hợp đồng cũ: 400 với envelope ApiResponse. 422 VALIDATION_ERROR chỉ dành cho đăng ký.
            String message = ex.getBindingResult().getFieldErrors().stream()
                    .map(error -> error.getField() + ": " + error.getDefaultMessage())
                    .collect(Collectors.joining(", "));
            return ResponseEntity.badRequest().body(ApiResponse.error(message));
        }
        Map<String, String> errors = new TreeMap<>();
        ex.getBindingResult().getFieldErrors()
                .forEach(error -> errors.merge(error.getField(), String.valueOf(error.getDefaultMessage()),
                        (first, second) -> first + "; " + second));
        return validation(errors);
    }

    @ExceptionHandler(InvalidPhoneException.class)
    public ResponseEntity<AuthErrorResponse> invalidPhone(InvalidPhoneException ex) {
        return validation(Map.of("phone", ex.getMessage()));
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    public ResponseEntity<AuthErrorResponse> unreadable() {
        return ResponseEntity.badRequest().body(AuthErrorResponse.of(MALFORMED_REQUEST, "Malformed request body"));
    }

    @ExceptionHandler(AuthConflictException.class)
    public ResponseEntity<AuthErrorResponse> conflict(AuthConflictException ex) {
        return ResponseEntity.status(HttpStatus.CONFLICT).body(AuthErrorResponse.of(ex.getCode(), ex.getMessage()));
    }

    @ExceptionHandler(ApiException.class)
    public ResponseEntity<AuthErrorResponse> api(ApiException ex) {
        String code = ex.getCode() != null ? ex.getCode() : ex.getStatus().name();
        return ResponseEntity.status(ex.getStatus())
                .body(AuthErrorResponse.of(code, ex.getMessage()));
    }

    @ExceptionHandler(Exception.class)
    public ResponseEntity<AuthErrorResponse> unexpected(Exception ex) {
        log.error("Unexpected auth error: {}", ex.getClass().getName());
        return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                .body(AuthErrorResponse.of("INTERNAL_ERROR", "Could not process the request"));
    }

    private static ResponseEntity<AuthErrorResponse> validation(Map<String, String> errors) {
        return ResponseEntity.status(HttpStatus.UNPROCESSABLE_ENTITY)
                .body(AuthErrorResponse.of(VALIDATION_ERROR, "Invalid request data", errors));
    }
}
