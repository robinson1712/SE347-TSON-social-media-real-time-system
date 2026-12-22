package com.socialapp.fanpage.client;

import com.socialapp.common.dto.ApiResponse;
import org.springframework.cloud.openfeign.FeignClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;

@FeignClient(name = "post-service", contextId = "fanpagePlaceClient")
public interface PlaceClient {

    @GetMapping("/api/places/{id}")
    ApiResponse<PlaceDto> getPlace(@PathVariable("id") String id);

    record PlaceDto(
            String id,
            String name,
            String primaryCategoryId,
            String businessStatus
    ) {}
}
