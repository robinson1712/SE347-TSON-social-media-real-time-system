package com.socialapp.post.proposal;
import org.springframework.http.HttpStatus;
class ProposalFailure extends RuntimeException {
    final HttpStatus status;
    final String code;
    ProposalFailure(HttpStatus status, String code, String message) {
        super(message); this.status = status; this.code = code;
    }
}
