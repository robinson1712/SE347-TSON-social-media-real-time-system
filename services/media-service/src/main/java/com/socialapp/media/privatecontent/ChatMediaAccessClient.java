package com.socialapp.media.privatecontent;

import org.springframework.cloud.openfeign.FeignClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;

import java.util.Map;

@FeignClient(name = "chat-service", contextId = "chatMediaAccess")
public interface ChatMediaAccessClient {

    @GetMapping("/internal/chat/media-access")
    Map<String, Object> checkAccess(
            @RequestParam("mediaId") String mediaId,
            @RequestParam("viewerId") String viewerId);
}
