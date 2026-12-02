package com.socialapp.post.client;

import com.socialapp.common.dto.ApiResponse;
import org.springframework.cloud.openfeign.FeignClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;

@FeignClient(name = "media-service", contextId = "postMediaClient")
public interface PostMediaClient {
    @GetMapping("/internal/media/{id}")
    ApiResponse<Media> get(@PathVariable("id") String id);

    record Media(String id, String ownerId, String url, String contentType) {}
}
