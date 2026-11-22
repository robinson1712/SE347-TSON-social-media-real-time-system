package com.socialapp.post.proposal;
import org.springframework.core.annotation.Order;
import org.springframework.http.*;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.*;
import java.time.Instant;
import java.util.Map;
@RestControllerAdvice(assignableTypes=ProposalController.class)
@Order(0)
public class ProposalExceptionHandler {
    @ExceptionHandler(ProposalFailure.class) public ResponseEntity<?> handle(ProposalFailure ex) {
        return ResponseEntity.status(ex.status).body(Map.of("success",false,"code",ex.code,"message",ex.getMessage(),"timestamp",Instant.now()));
    }
    @ExceptionHandler(HttpMessageNotReadableException.class) public ResponseEntity<?> malformed() {
        return ResponseEntity.badRequest().body(Map.of("success",false,"code","INVALID_REQUEST","message","JSON không hợp lệ","timestamp",Instant.now()));
    }
}
