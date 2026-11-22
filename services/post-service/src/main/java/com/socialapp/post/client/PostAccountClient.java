package com.socialapp.post.client;

import com.socialapp.common.dto.ApiResponse;
import org.springframework.cloud.openfeign.FeignClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestHeader;

@FeignClient(name = "auth-service", contextId = "postAccountClient")
public interface PostAccountClient {
    // Calls the private service network with an actor derived from authenticated context.
    @GetMapping("/api/auth/me")
    ApiResponse<Account> get(@RequestHeader("X-User-Id") String actor);

    record Account(String id, String status) {}
}
