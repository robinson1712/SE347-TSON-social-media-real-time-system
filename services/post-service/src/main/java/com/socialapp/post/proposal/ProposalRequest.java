package com.socialapp.post.proposal;
import java.util.List;
public record ProposalRequest(String name, String primaryCategoryId, List<String> secondaryCategoryIds,
                              List<String> imageIds, String address, Double latitude, Double longitude) {}
