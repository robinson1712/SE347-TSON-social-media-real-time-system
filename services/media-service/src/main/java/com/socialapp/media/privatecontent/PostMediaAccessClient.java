package com.socialapp.media.privatecontent;
import org.springframework.cloud.openfeign.FeignClient;
import org.springframework.web.bind.annotation.*;
@FeignClient(name="post-service",contextId="postMediaAccess")
public interface PostMediaAccessClient {
    @GetMapping("/internal/posts/media-access")
    boolean canRead(@RequestParam("mediaUrl") String url,@RequestParam("ownerId") String ownerId,@RequestParam("viewerId") String viewerId);
}
