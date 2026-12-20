package com.socialapp.post.proposal;
import com.socialapp.common.dto.ApiResponse;
import org.springframework.cloud.openfeign.FeignClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
@FeignClient(name = "media-service", contextId = "proposalMedia")
public interface ProposalMediaClient {
    @GetMapping("/internal/media/{id}") ApiResponse<Media> get(@PathVariable("id") String id);
    record Media(String id, String ownerId, String contentType, String url) {
        public Media(String id, String ownerId, String contentType) {
            this(id, ownerId, contentType, null);
        }
    }
}
