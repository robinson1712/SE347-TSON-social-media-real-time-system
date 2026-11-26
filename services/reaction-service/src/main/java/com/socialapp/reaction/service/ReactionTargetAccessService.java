package com.socialapp.reaction.service;

import com.socialapp.common.dto.ContentAccessResponse;
import com.socialapp.common.enums.TargetType;
import com.socialapp.common.exception.CodedApiException;
import com.socialapp.common.exception.ForbiddenException;
import com.socialapp.common.exception.ResourceNotFoundException;
import com.socialapp.reaction.client.CommentAccessClient;
import com.socialapp.reaction.client.PostAccessClient;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

@Service
@RequiredArgsConstructor
public class ReactionTargetAccessService {

    private final PostAccessClient postAccessClient;
    private final CommentAccessClient commentAccessClient;

    public ContentAccessResponse requireReadable(TargetType type, String targetId, String viewerId) {
        if (type == null || targetId == null || targetId.isBlank()) {
            throw new ResourceNotFoundException("Reaction target not found");
        }
        ContentAccessResponse access = check(type, targetId, viewerId);
        if (access == null || !access.exists()) {
            throw new ResourceNotFoundException("Reaction target not found");
        }
        if (!access.accessible()) {
            throw new ForbiddenException("You do not have permission to interact with this content", "PERMISSION_DENIED");
        }
        return access;
    }

    /** Readable target that still accepts new writes; a closed Place answers 409 PLACE_CLOSED (PB-50). */
    public ContentAccessResponse requireWritable(TargetType type, String targetId, String viewerId) {
        ContentAccessResponse access = requireReadable(type, targetId, viewerId);
        if (access.interactionClosed()) {
            throw CodedApiException.placeClosed();
        }
        return access;
    }

    /** A user may always take back their own reaction unless the Place is closed (no new events then). */
    public void requireNotClosed(TargetType type, String targetId, String viewerId) {
        ContentAccessResponse access = check(type, targetId, viewerId);
        if (access != null && access.exists() && access.interactionClosed()) {
            throw CodedApiException.placeClosed();
        }
    }

    private ContentAccessResponse check(TargetType type, String targetId, String viewerId) {
        String normalizedViewer = viewerId == null ? "" : viewerId;
        return switch (type) {
            case POST -> postAccessClient.check(targetId, normalizedViewer);
            // Reels and Stories were removed from the P0 scope; their enum
            // values remain only so legacy rows still load. Treat them as gone.
            case REEL, STORY -> new ContentAccessResponse(false, false, null);
            case COMMENT -> commentAccessClient.check(targetId, normalizedViewer);
        };
    }
}
