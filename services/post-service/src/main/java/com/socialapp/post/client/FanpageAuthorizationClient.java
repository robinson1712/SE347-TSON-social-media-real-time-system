package com.socialapp.post.client;

import org.springframework.cloud.openfeign.FeignClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;

@FeignClient(name = "fanpage-service")
public interface FanpageAuthorizationClient {

    @GetMapping("/internal/pages/{pageId}/managers/{userId}/can-post")
    boolean canManagePosts(@PathVariable("pageId") String pageId, @PathVariable("userId") String userId);

    /**
     * Is {@code fanpageId} the verified Official Fanpage of {@code placeId}, and does {@code userId} manage it?
     * Callers fail closed: any error means "no".
     */
    @GetMapping("/internal/fanpages/{fanpageId}/place-access")
    FanpagePlaceAccess getPlaceAccess(@PathVariable("fanpageId") String fanpageId,
                                      @RequestParam("placeId") String placeId,
                                      @RequestParam("userId") String userId);

    record FanpagePlaceAccess(boolean officialForPlace, boolean manager) {
    }
}
