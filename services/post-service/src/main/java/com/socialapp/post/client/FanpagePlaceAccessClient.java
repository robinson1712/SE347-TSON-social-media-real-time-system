package com.socialapp.post.client;

import org.springframework.cloud.openfeign.FeignClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;

/** PB-31: is this Fanpage the Official Fanpage of the Place, and does the user manage it. */
@FeignClient(name = "fanpage-service", contextId = "fanpagePlaceAccessClient")
public interface FanpagePlaceAccessClient {
    @GetMapping("/internal/fanpages/{fanpageId}/place-access")
    PlaceAccess get(@PathVariable("fanpageId") String fanpageId, @RequestParam("placeId") String placeId,
                    @RequestParam("userId") String userId);

    /** Places the Fanpage is the Official Fanpage of. */
    @GetMapping("/internal/fanpages/{fanpageId}/official-places")
    java.util.List<String> officialPlaces(@PathVariable("fanpageId") String fanpageId);

    record PlaceAccess(boolean officialForPlace, boolean manager) {}
}
