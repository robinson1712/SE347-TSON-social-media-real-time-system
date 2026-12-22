package com.socialapp.fanpage.client;

import com.socialapp.common.dto.ApiResponse;
import org.springframework.cloud.openfeign.FeignClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;

@FeignClient(name = "media-service", contextId = "fanpageMediaClient")
public interface FanpageMediaClient {

    @GetMapping("/internal/media/{id}")
    ApiResponse<Media> get(@PathVariable("id") String id);

    record Media(String id, String ownerId, String url, String contentType, String purpose) {
        public Media(String id, String ownerId, String url, String contentType) {
            this(id, ownerId, url, contentType, null);
        }
    }
}
