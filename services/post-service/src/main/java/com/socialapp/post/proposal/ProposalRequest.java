package com.socialapp.post.proposal;
import java.util.List;
import com.socialapp.post.dto.PlaceResponse;
public record ProposalRequest(String name, String primaryCategoryId, List<String> secondaryCategoryIds,
                              List<String> imageIds, String address, Double latitude, Double longitude) {
    public record Decision(String decision, PlaceResponse.Location location) {}
}
