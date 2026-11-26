package com.socialapp.notification.client;

import com.socialapp.common.dto.ContentAccessResponse;
import org.springframework.cloud.openfeign.FeignClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;

/** post-service private lookup: may viewerId read this Post right now, and with the author shown? */
@FeignClient(name = "post-service", contextId = "notificationPostAccessClient")
public interface NotificationPostAccessClient {
    @GetMapping("/internal/posts/{id}/comment-access")
    ContentAccessResponse check(@PathVariable("id") String postId, @RequestParam("viewerId") String viewerId);
}
