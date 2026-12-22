package com.socialapp.feed.client;

import com.socialapp.common.dto.ApiResponse;
import com.socialapp.feed.dto.PostDto;
import lombok.extern.slf4j.Slf4j;
import org.springframework.cloud.openfeign.FallbackFactory;
import org.springframework.stereotype.Component;

import java.util.List;

/**
 * If post-service is unreachable while hydrating a feed page, return an empty
 * batch rather than a 500 — FeedQueryService tolerates ids that don't resolve
 * to a post, so the caller gets a temporarily short feed instead of an error.
 */
@Slf4j
@Component
public class PostClientFallbackFactory implements FallbackFactory<PostClient> {

    @Override
    public PostClient create(Throwable cause) {
        return new PostClient() {
            @Override
            public ApiResponse<List<PostDto>> getBatch(String ids, String viewerId) {
                log.warn("post-service unavailable while hydrating posts [{}]: {}", ids, cause.getMessage());
                return ApiResponse.success(List.of());
            }

            @Override
            public List<String> getRecentPublicReviewIds(String viewerId, int limit) {
                log.warn("post-service unavailable while loading recent public reviews for {}: {}",
                        viewerId, cause.getMessage());
                return List.of();
            }

            @Override
            public ApiResponse<List<PostDto>> getRecentByAuthor(String authorId, String viewerId, int limit) {
                log.warn("post-service unavailable while back-filling posts of {} for {}: {}",
                        authorId, viewerId, cause.getMessage());
                return ApiResponse.success(List.of());
            }
        };
    }
}
