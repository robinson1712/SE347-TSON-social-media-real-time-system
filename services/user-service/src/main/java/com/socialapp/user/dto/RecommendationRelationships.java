package com.socialapp.user.dto;

import java.util.List;
import java.util.Map;
import java.util.Set;

/** Minimal relationship snapshot for recommendation-service on the private service network. */
public record RecommendationRelationships(List<String> friendIds, Set<String> blockedIds, Map<String, String> friendNames) {}
