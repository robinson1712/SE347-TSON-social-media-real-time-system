package com.socialapp.common.event;

public final class KafkaTopics {

    private KafkaTopics() {
    }

    public static final String USER_REGISTERED = "user-registered-events";
    public static final String FRIEND_REQUEST = "friend-request-events";
    public static final String POST_CREATED = "post-created-events";
    public static final String COMMENT_CREATED = "comment-created-events";
    public static final String COMMENT_DELETED = "comment-deleted-events";
    public static final String REACTION = "reaction-events";
    /** A user changed the type of an existing reaction. Apart from REACTION, whose events count as +1 or -1. */
    public static final String REACTION_CHANGED = "reaction-changed-events";
    public static final String PAGE = "page-events";
    public static final String MESSAGE = "message-events";
    public static final String CONTENT_REMOVED = "content-removed-events";
    public static final String POST_TAGGED = "post-tagged-events";
    public static final String FOLLOW = "follow-events";
    public static final String UNFOLLOW = "unfollow-events";
    public static final String PLACE_PROPOSAL_NOTIFICATION = "place-proposal-notification-events";
    public static final String ADMIN_AUDIT = "admin-audit-events";
    public static final String CHAT_REQUEST = "chat-request-events";
    /** An Official Fanpage took over a Place; post-service notifies its earlier REVIEW authors (PB-56). */
    public static final String FANPAGE_TAKEOVER = "fanpage-takeover-events";
}
