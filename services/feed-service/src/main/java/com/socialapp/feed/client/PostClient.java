package com.socialapp.feed.client;

import com.socialapp.common.dto.ApiResponse;
import com.socialapp.feed.dto.PostDto;
import org.springframework.cloud.openfeign.FeignClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;

import java.util.List;

@FeignClient(name = "post-service", fallbackFactory = PostClientFallbackFactory.class)
public interface PostClient {

    @GetMapping("/internal/posts/batch")
    ApiResponse<List<PostDto>> getBatch(@RequestParam("ids") String ids, @RequestParam("viewerId") String viewerId);

    /** Ids of the newest PUBLIC reviews by other people. */
    @GetMapping("/internal/posts/recent-public-reviews")
    List<String> getRecentPublicReviewIds(@RequestParam("viewerId") String viewerId, @RequestParam("limit") int limit);

    /** Newest posts of an author that the viewer is allowed to read. */
    @GetMapping("/internal/posts/author/{authorId}/recent")
    ApiResponse<List<PostDto>> getRecentByAuthor(@PathVariable("authorId") String authorId,
                                                 @RequestParam("viewerId") String viewerId,
                                                 @RequestParam("limit") int limit);
}
