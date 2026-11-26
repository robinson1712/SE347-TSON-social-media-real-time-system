package com.socialapp.common.event;

import java.time.Instant;

/**
 * Published by reaction-service after a user's reaction on a target changes.
 *
 * <p>{@code change} tells consumers what happened to the reacting user's
 * single current reaction: {@link #ADDED}, {@link #TYPE_CHANGED} (e.g. LIKE to
 * LOVE, the total is unchanged) or {@link #REMOVED}.
 *
 * <p>{@code targetReactionCount} is the number of reactions actually stored for
 * the target right after the change. Consumers that keep a denormalised counter
 * must set it to this absolute value instead of applying +1/-1, so a redelivered
 * or retried event never counts twice and the counter always equals the stored
 * reactions. It is {@code null} only on events produced before this field
 * existed.
 */
public record ReactionEvent(String reactionId, String targetType, String targetId, String targetOwnerId,
                             String userId, String reactionType, boolean removed, Instant occurredAt,
                             String change, Long targetReactionCount) {

    public static final String ADDED = "ADDED";
    public static final String TYPE_CHANGED = "TYPE_CHANGED";
    public static final String REMOVED = "REMOVED";

    /** Legacy shape without change kind or absolute count. */
    public ReactionEvent(String reactionId, String targetType, String targetId, String targetOwnerId,
                         String userId, String reactionType, boolean removed, Instant occurredAt) {
        this(reactionId, targetType, targetId, targetOwnerId, userId, reactionType, removed, occurredAt,
                removed ? REMOVED : ADDED, null);
    }

    /** True only when a user reacted where they had no reaction before. */
    public boolean addsReaction() {
        return !removed && !TYPE_CHANGED.equals(change);
    }
}
