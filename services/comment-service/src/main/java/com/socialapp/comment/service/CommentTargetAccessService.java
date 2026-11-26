package com.socialapp.comment.service;

import com.socialapp.comment.client.PostAccessClient;
import com.socialapp.common.dto.ContentAccessResponse;
import com.socialapp.common.enums.TargetType;
import com.socialapp.common.exception.BadRequestException;
import com.socialapp.common.exception.CodedApiException;
import com.socialapp.common.exception.ForbiddenException;
import com.socialapp.common.exception.ResourceNotFoundException;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

@Service
@RequiredArgsConstructor
public class CommentTargetAccessService {

    private final PostAccessClient postAccessClient;

    public ContentAccessResponse requireReadable(TargetType type, String targetId, String viewerId) {
        ContentAccessResponse result = check(type, targetId, viewerId);
        if (!result.exists()) {
            throw new ResourceNotFoundException("Comment target not found");
        }
        if (!result.accessible()) {
            throw new ForbiddenException("You do not have permission to view or comment on this content");
        }
        return result;
    }

    /** Readable target that still accepts new writes; a closed Place answers 409 PLACE_CLOSED (PB-50). */
    public ContentAccessResponse requireWritable(TargetType type, String targetId, String viewerId) {
        ContentAccessResponse result = requireReadable(type, targetId, viewerId);
        if (result.interactionClosed()) {
            throw CodedApiException.placeClosed();
        }
        return result;
    }

    public ContentAccessResponse check(TargetType type, String targetId, String viewerId) {
        ContentAccessResponse result = switch (type) {
            case POST -> postAccessClient.check(targetId, normalizedViewer(viewerId));
            // Reels and Stories were removed from the P0 scope; their enum
            // values remain only so legacy rows still load. Treat them as gone.
            case REEL, STORY -> new ContentAccessResponse(false, false, null);
            case COMMENT -> throw new BadRequestException("Comments cannot be used as content targets");
        };
        return result;
    }

    private String normalizedViewer(String viewerId) {
        return viewerId == null ? "" : viewerId;
    }
}
