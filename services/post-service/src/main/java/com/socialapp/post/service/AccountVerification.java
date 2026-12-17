package com.socialapp.post.service;

import com.socialapp.common.dto.ApiResponse;
import com.socialapp.post.client.PostAccountClient;
import feign.FeignException;
import lombok.extern.slf4j.Slf4j;

/**
 * Translates downstream auth-service outages / circuit-breaker trips into a clean 503 instead of
 * leaking raw 500 "No fallback available." responses, while still letting 401/403/404 fall through
 * to the caller's normal inactive-account 403 check.
 */
@Slf4j
final class AccountVerification {

    private AccountVerification() {
    }

    static ApiResponse<PostAccountClient.Account> fetch(PostAccountClient accounts, String actor) {
        try {
            return accounts.get(actor);
        } catch (PostPayloadFailure failure) {
            throw failure;
        } catch (RuntimeException failure) {
            for (Throwable cause = failure; cause != null; cause = cause.getCause()) {
                if (cause instanceof FeignException feign
                        && (feign.status() == 401 || feign.status() == 403 || feign.status() == 404)) {
                    return null;
                }
            }
            log.warn("auth-service account verification unavailable: {}", failure.toString());
            throw new PostPayloadFailure(503, "SERVICE_UNAVAILABLE", "Cannot verify the account right now, please retry");
        }
    }
}
