package com.socialapp.common.enums;

public enum TargetType {
    POST,
    COMMENT,
    /** Legacy only: reels were removed from SE214 P0. Kept so stored rows still map. */
    REEL,
    /** Legacy only: stories were removed from SE214 P0. Kept so stored rows still map. */
    STORY
}
