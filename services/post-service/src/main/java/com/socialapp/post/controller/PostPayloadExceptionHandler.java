package com.socialapp.post.controller;

import com.socialapp.post.service.PostPayloadFailure;
import org.springframework.core.annotation.Order;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

import java.time.Instant;
import java.util.Map;

@RestControllerAdvice
@Order(-1)
public class PostPayloadExceptionHandler {
    @ExceptionHandler(PostPayloadFailure.class)
    public ResponseEntity<?> handle(PostPayloadFailure failure) {
        return ResponseEntity.status(failure.status()).body(Map.of(
                "success", false, "message", failure.getMessage(), "code", failure.code(),
                "details", failure.details(), "timestamp", Instant.now()));
    }
}
