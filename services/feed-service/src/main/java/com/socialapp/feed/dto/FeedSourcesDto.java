package com.socialapp.feed.dto;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

import java.util.List;

@JsonIgnoreProperties(ignoreUnknown = true)
public record FeedSourcesDto(List<String> friendIds, List<String> followingIds) {
}
