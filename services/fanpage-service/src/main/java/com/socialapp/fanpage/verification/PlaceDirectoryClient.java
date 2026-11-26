package com.socialapp.fanpage.verification;

import com.socialapp.common.dto.ApiResponse;
import org.springframework.cloud.openfeign.FeignClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;

/** Public Place read of post-service: only approved ACTIVE Places are returned. */
@FeignClient(name = "post-service", contextId = "fanpagePlaceDirectoryClient")
public interface PlaceDirectoryClient {
    @GetMapping("/api/places/{id}")
    ApiResponse<Place> get(@PathVariable("id") String id);

    record Place(String id, String name, String primaryCategoryId, String recordStatus) {}
}
