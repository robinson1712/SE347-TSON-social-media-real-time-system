package com.socialapp.reaction.client;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.dto.ContentAccessResponse;
import org.springframework.cloud.openfeign.FeignClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;

import java.util.List;

@FeignClient(name = "post-service")
public interface PostAccessClient {

    @GetMapping("/internal/posts/{id}/comment-access")
    ContentAccessResponse check(@PathVariable("id") String id, @RequestParam("viewerId") String viewerId);

    @GetMapping("/internal/posts/batch")
    ApiResponse<List<VisiblePostSummary>> getVisibleBatch(
            @RequestParam("ids") String ids,
            @RequestParam("viewerId") String viewerId);

    @JsonIgnoreProperties(ignoreUnknown = true)
    record VisiblePostSummary(String id) {}
}
