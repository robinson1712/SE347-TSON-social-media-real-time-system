package com.socialapp.chat.client;

import org.springframework.cloud.openfeign.FeignClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;

/** fanpage-service private lookup: may userId send chat requests on behalf of fanpageId? */
@FeignClient(name = "fanpage-service", contextId = "chatFanpageClient")
public interface ChatFanpageClient {
    @GetMapping("/internal/fanpages/{fanpageId}/chat-access")
    ChatAccess chatAccess(@PathVariable("fanpageId") String fanpageId, @RequestParam("userId") String userId);

    record ChatAccess(boolean official, boolean manager) {}
}
