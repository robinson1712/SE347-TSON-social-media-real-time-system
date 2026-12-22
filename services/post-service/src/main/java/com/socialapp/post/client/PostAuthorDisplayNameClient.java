package com.socialapp.post.client;

import org.springframework.cloud.openfeign.FeignClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;

import java.util.Map;

@FeignClient(name = "user-service", contextId = "postAuthorDisplayNames")
public interface PostAuthorDisplayNameClient {

    @GetMapping("/internal/users/display-names")
    Map<String, String> getDisplayNames(@RequestParam("ids") String ids);
}
