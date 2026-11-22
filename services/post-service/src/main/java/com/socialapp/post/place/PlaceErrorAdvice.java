package com.socialapp.post.place;

import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

import java.time.Instant;
import java.util.Map;

@Order(Ordered.HIGHEST_PRECEDENCE)
@RestControllerAdvice
class PlaceErrorAdvice {
    @ExceptionHandler(PlaceRequestException.class)
    ResponseEntity<Map<String, Object>> placeErrors(PlaceRequestException error) {
        return ResponseEntity.status(error.getStatus()).body(Map.of(
                "success", false, "message", error.getMessage(), "code", error.code(), "timestamp", Instant.now()));
    }
}
