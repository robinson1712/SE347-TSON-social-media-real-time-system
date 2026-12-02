package com.socialapp.feed.client;

import com.socialapp.feed.dto.FeedSourcesDto;
import org.springframework.cloud.openfeign.FeignClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;

import java.util.List;

@FeignClient(name = "user-service", fallbackFactory = UserClientFallbackFactory.class)
public interface UserClient {

    @GetMapping("/internal/users/{id}/friend-ids")
    List<String> getFriendIds(@PathVariable("id") String id);

    /** Users following {@code id} (block pairs excluded) — audience for its PUBLIC posts. */
    @GetMapping("/internal/users/{id}/follower-ids")
    List<String> getFollowerIds(@PathVariable("id") String id);

    /** Current Friend/Follow relations of a feed reader, used to filter the feed at read time. */
    @GetMapping("/internal/users/{id}/feed-sources")
    FeedSourcesDto getFeedSources(@PathVariable("id") String id);
}
