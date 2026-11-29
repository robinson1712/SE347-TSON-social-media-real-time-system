package com.socialapp.post.client;

import com.socialapp.common.dto.ApiResponse;
import org.springframework.cloud.openfeign.FeignClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;

@FeignClient(name = "auth-service", contextId = "postAccountClient")
public interface PostAccountClient {
    /** Account status for an actor already authenticated by api-gateway; service-to-service only. */
    @GetMapping("/internal/auth/accounts/{id}")
    ApiResponse<Account> get(@PathVariable("id") String actor);

    record Account(String id, String status) {}
}
