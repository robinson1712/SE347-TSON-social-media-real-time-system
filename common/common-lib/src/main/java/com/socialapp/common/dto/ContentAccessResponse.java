package com.socialapp.common.dto;

/**
 * Minimal service-to-service result for checking access to a content target.
 *
 * <ul>
 *   <li>{@code accessible}: the viewer may read the target in full (author identity included).</li>
 *   <li>{@code interactionClosed} (PB-50): content at a PERMANENTLY_CLOSED Place stays readable,
 *       but every new write on it (comment, reaction, rating, edit) must be refused with
 *       {@code 409 PLACE_CLOSED}.</li>
 *   <li>{@code anonymousReadOnly} (PB-64): the viewer may only read an anonymous projection —
 *       a FRIENDS REVIEW read by an outsider at its Place. It is never interactive, and
 *       {@code ownerId} is withheld so the hidden author cannot be learned through another
 *       service (comments, replies, reactions).</li>
 * </ul>
 */
public record ContentAccessResponse(boolean exists, boolean accessible, String ownerId,
                                    boolean interactionClosed, boolean anonymousReadOnly) {

    public ContentAccessResponse(boolean exists, boolean accessible, String ownerId) {
        this(exists, accessible, ownerId, false, false);
    }

    public ContentAccessResponse(boolean exists, boolean accessible, String ownerId, boolean interactionClosed) {
        this(exists, accessible, ownerId, interactionClosed, false);
    }

    /** Full access or the anonymous read-only projection. */
    public boolean canRead() {
        return exists && (accessible || anonymousReadOnly);
    }

    /** Read in full but with author identity hidden from this viewer. */
    public boolean anonymousOnly() {
        return exists && !accessible && anonymousReadOnly;
    }
}
