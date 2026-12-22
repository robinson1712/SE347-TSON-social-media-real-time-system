package com.socialapp.feed.dto;

/** Why a post is in the feed or ranked higher, shown as a label. Ordinary network posts have no reason. */
public enum FeedReason {
    /** A friend's review with 4 or 5 stars. */
    FRIEND_RATED,
    /** A PUBLIC post that a current friend liked. The label never says which friend. */
    FRIEND_LIKED,
    /** A recent PUBLIC review by someone outside the viewer's network. */
    DISCOVER
}
