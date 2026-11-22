package com.socialapp.post.proposal;
import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.Instant;
import java.util.List;
@JsonInclude(JsonInclude.Include.NON_NULL)
public record ProposalView(String id, String status, String name, String primaryCategoryId,
    List<String> secondaryCategoryIds, List<String> imageIds, String address, Double latitude,
    Double longitude, Instant createdAt, String placeId, String rejectionReason) {}
