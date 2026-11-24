package com.socialapp.media.entity;

public enum MediaPurpose {
    AVATAR,
    COVER,
    POST,
    /** Legacy only (removed from P0); kept so existing rows still load. */
    STORY,
    /** Legacy only (removed from P0); kept so existing rows still load. */
    REEL,
    CHAT,
    PAGE,
    /** Legacy only (removed from P0); kept so existing rows still load. */
    GROUP
}
