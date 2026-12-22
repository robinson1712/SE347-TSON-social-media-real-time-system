package com.socialapp.moderation.entity;

public enum ReportTargetType {
    POST,
    COMMENT,
    // REEL, STORY and GROUP are legacy-only (removed from P0): kept so
    // existing reports still load; ModerationService rejects new ones.
    REEL,
    STORY,
    USER,
    GROUP,
    FANPAGE,
    FANPAGE_PROMOTION
}
