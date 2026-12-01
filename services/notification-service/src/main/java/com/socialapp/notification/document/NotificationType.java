package com.socialapp.notification.document;

public enum NotificationType {
    FRIEND_REQUEST,
    COMMENT,
    REACTION,
    /** Legacy only (groups removed from P0); kept so stored notifications load. */
    GROUP,
    /** Legacy only (dating removed from P0); kept so stored notifications load. */
    MATCH,
    MESSAGE,
    TAG,
    FOLLOW,
    PLACE_PROPOSAL_APPROVED,
    PLACE_PROPOSAL_REJECTED,
    PENDING_POST_PUBLISHED,
    PENDING_POST_DISCARDED,
    /** PB-65: a stranger or an Official Fanpage asked to message you. */
    CHAT_REQUEST,
    /** PB-65: your chat request was accepted. */
    CHAT_REQUEST_ACCEPTED,
    /** An Official Fanpage took over a Place where the recipient had written a REVIEW (PB-56). */
    FANPAGE_TAKEOVER
}
