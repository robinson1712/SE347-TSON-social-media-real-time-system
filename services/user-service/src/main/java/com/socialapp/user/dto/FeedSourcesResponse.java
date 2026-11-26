package com.socialapp.user.dto;

import java.util.List;

/** Relations that decide which authors may appear in a user's feed right now. */
public record FeedSourcesResponse(List<String> friendIds, List<String> followingIds) {
}
