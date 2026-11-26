package com.socialapp.user.dto;

public record FriendshipStatusResponse(RelationshipStatus status, String friendshipId, boolean blocked) {
    public FriendshipStatusResponse(RelationshipStatus status, String friendshipId) {
        this(status, friendshipId, false);
    }
}
