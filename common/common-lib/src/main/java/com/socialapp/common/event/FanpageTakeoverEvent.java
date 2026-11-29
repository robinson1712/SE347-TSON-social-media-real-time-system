package com.socialapp.common.event;

import java.time.Instant;

/**
 * Published by fanpage-service when an Admin approval makes {@code fanpageId} the Official
 * Fanpage of {@code placeId} for the first time. PENDING, REJECTED and CONFLICT decisions never
 * produce it. {@code verificationId} identifies the takeover; consumers derive idempotency keys from it.
 */
public record FanpageTakeoverEvent(String verificationId, String fanpageId, String fanpageName,
                                   String placeId, Instant approvedAt) {
}
