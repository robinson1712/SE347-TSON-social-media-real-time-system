package com.socialapp.post.client;

import com.socialapp.common.dto.ApiResponse;
import org.springframework.cloud.openfeign.FeignClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;

@FeignClient(name = "media-service", contextId = "proposalMediaMetadataClient")
public interface MediaMetadataClient {
    @GetMapping("/api/media/{id}")
    ApiResponse<MediaMetadata> get(@PathVariable("id") String id);

    record MediaMetadata(String id, String ownerId, String url, String contentType) {}
}
