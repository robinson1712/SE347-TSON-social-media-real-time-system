package com.socialapp.common.dto;

/**
 * Minimal service-to-service result for checking access to a content target.
 *
 * <p>{@code accessible} means the viewer may read the target. {@code interactionClosed}
 * is reported separately (PB-50): content at a PERMANENTLY_CLOSED Place stays readable,
 * but every new write on it (comment, reaction, rating, edit) must be refused with
 * {@code 409 PLACE_CLOSED}.
 */
public record ContentAccessResponse(boolean exists, boolean accessible, String ownerId, boolean interactionClosed) {

    public ContentAccessResponse(boolean exists, boolean accessible, String ownerId) {
        this(exists, accessible, ownerId, false);
    }
}
