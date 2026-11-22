package com.socialapp.notification.document;

public enum NotificationType {
    FRIEND_REQUEST,
    COMMENT,
    REACTION,
    /** Legacy only (groups removed from SE214 P0); kept so stored notifications load. */
    GROUP,
    /** Legacy only (dating removed from SE214 P0); kept so stored notifications load. */
    MATCH,
    MESSAGE,
    TAG,
    FOLLOW
}
