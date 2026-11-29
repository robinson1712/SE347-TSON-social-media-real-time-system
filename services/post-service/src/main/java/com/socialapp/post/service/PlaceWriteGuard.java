package com.socialapp.post.service;

import java.util.Map;

/**
 * PB-50: one rule for every write that touches a Place, evaluated against the Place row
 * read (and locked) inside the writing transaction, so a session holding stale ACTIVE
 * data cannot slip a write past a Place an admin has just closed.
 *
 * <ul>
 *   <li>ACTIVE: every write is allowed.</li>
 *   <li>TEMPORARILY_CLOSED: new SHARE and edits of existing Posts are allowed; a new REVIEW
 *       is refused so the Place rating R stays as it was.</li>
 *   <li>PERMANENTLY_CLOSED / RELOCATED: read only, every new write is refused.</li>
 * </ul>
 * Fanpage replies (PB-32) reuse {@link #requireOpen(Map)}.
 */
public final class PlaceWriteGuard {

    /**
     * CREATE_PROMOTION (PB-48 AC4): a Fanpage promotion, offer or event is published only while the Place is
     * ACTIVE; a temporarily closed Place does not advertise, and closed or relocated Places refuse it.
     */
    public enum Write { CREATE_SHARE, CREATE_REVIEW, CREATE_PROMOTION, EDIT, INTERACT }

    private PlaceWriteGuard() {
    }

    /** Throws 404 PLACE_NOT_FOUND for a missing/merged Place and 409 PLACE_CLOSED when the write is not allowed. */
    public static void require(Map<String, Object> place, Write write) {
        if (place == null || !"ACTIVE".equals(place.get("record_status"))) {
            throw new PostPayloadFailure(404, "PLACE_NOT_FOUND", "Place not found");
        }
        String status = (String) place.get("business_status");
        if (!allows(status, write)) {
            throw new PostPayloadFailure(409, "PLACE_CLOSED", "Place does not allow this action",
                    Map.of("businessStatus", status));
        }
    }

    /** Any interaction that is not a new REVIEW. */
    public static void requireOpen(Map<String, Object> place) {
        require(place, Write.INTERACT);
    }

    static boolean allows(String businessStatus, Write write) {
        if ("ACTIVE".equals(businessStatus)) return true;
        if (write == Write.CREATE_PROMOTION) return false;
        if ("TEMPORARILY_CLOSED".equals(businessStatus)) return write != Write.CREATE_REVIEW;
        return false;
    }
}
