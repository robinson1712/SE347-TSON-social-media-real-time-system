package com.socialapp.comment.service;

import com.socialapp.comment.client.PostAccessClient;
import com.socialapp.common.dto.ContentAccessResponse;
import com.socialapp.common.enums.TargetType;
import com.socialapp.common.exception.BadRequestException;
import com.socialapp.common.exception.CodedApiException;
import com.socialapp.common.exception.ResourceNotFoundException;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

@Service
@RequiredArgsConstructor
public class CommentTargetAccessService {

    private final PostAccessClient postAccessClient;

    /**
     * Reading comment history: full access, or the anonymous read-only projection of a FRIENDS
     * REVIEW at its Place (PB-64). History at a closed Place stays readable (PB-50).
     */
    public ContentAccessResponse requireReadable(TargetType type, String targetId, String viewerId) {
        ContentAccessResponse result = check(type, targetId, viewerId);
        if (!result.exists()) {
            throw new ResourceNotFoundException("Comment target not found");
        }
        if (!result.canRead()) {
            throw CodedApiException.permissionDenied("You do not have permission to view this content");
        }
        return result;
    }

    /**
     * New comment, reply or edit: full access is required (an anonymous reader is read-only →
     * 403 PERMISSION_DENIED) and the Place must still accept interactions (409 PLACE_CLOSED).
     */
    public ContentAccessResponse requireWritable(TargetType type, String targetId, String viewerId) {
        ContentAccessResponse result = requireReadable(type, targetId, viewerId);
        if (!result.accessible()) {
            throw CodedApiException.permissionDenied("You do not have permission to comment on this content");
        }
        if (result.interactionClosed()) {
            throw CodedApiException.placeClosed();
        }
        return result;
    }

    public ContentAccessResponse check(TargetType type, String targetId, String viewerId) {
        return switch (type) {
            case POST -> {
                ContentAccessResponse access = postAccessClient.check(targetId, normalizedViewer(viewerId));
                yield access == null ? new ContentAccessResponse(false, false, null) : access;
            }
            // Reels and Stories were removed from the P0 scope; their enum
            // values remain only so legacy rows still load. Treat them as gone.
            case REEL, STORY -> new ContentAccessResponse(false, false, null);
            case COMMENT -> throw new BadRequestException("Comments cannot be used as content targets");
        };
    }

    private String normalizedViewer(String viewerId) {
        return viewerId == null ? "" : viewerId;
    }
}
