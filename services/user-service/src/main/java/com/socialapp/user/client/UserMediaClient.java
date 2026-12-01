package com.socialapp.user.client;

import com.socialapp.common.dto.ApiResponse;
import org.springframework.cloud.openfeign.FeignClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;

@FeignClient(name = "media-service", contextId = "userMediaClient")
public interface UserMediaClient {

    @GetMapping("/internal/media/{id}")
    ApiResponse<MediaMetadata> getById(@PathVariable("id") String id);

    @GetMapping("/internal/media/by-url")
    ApiResponse<MediaMetadata> getByUrl(@RequestParam("url") String url);

    record MediaMetadata(
            String id,
            String ownerId,
            String url,
            String contentType,
            String purpose
    ) {
    }
}
