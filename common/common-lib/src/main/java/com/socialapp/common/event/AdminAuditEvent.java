package com.socialapp.common.event;

import java.time.Instant;

/**
 * One administrative action (ban/unban, report decision, ...) and its outcome.
 * Published by the service that performed the action; moderation-service stores
 * it in admin_audit_logs. eventId makes redelivery idempotent.
 *
 * Never put passwords, tokens or personal data in reason/detail: reason is the
 * admin's free-text justification, detail is a short machine code such as
 * ALREADY_BANNED.
 */
public record AdminAuditEvent(
        String eventId,
        String actorId,
        String action,
        String targetType,
        String targetId,
        String outcome,
        String reason,
        String detail,
        String sourceService,
        Instant occurredAt
) {
    public static final String OUTCOME_SUCCESS = "SUCCESS";
    public static final String OUTCOME_FAILED = "FAILED";
    public static final String OUTCOME_DENIED = "DENIED";
}
