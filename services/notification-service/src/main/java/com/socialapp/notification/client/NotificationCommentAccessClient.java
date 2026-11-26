package com.socialapp.notification.client;

import com.socialapp.common.dto.ContentAccessResponse;
import org.springframework.cloud.openfeign.FeignClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;

/** comment-service private lookup: may viewerId read this comment (and the Post it belongs to)? */
@FeignClient(name = "comment-service", contextId = "notificationCommentAccessClient")
public interface NotificationCommentAccessClient {
    @GetMapping("/internal/comments/{id}/reaction-access")
    ContentAccessResponse check(@PathVariable("id") String commentId, @RequestParam("viewerId") String viewerId);
}
