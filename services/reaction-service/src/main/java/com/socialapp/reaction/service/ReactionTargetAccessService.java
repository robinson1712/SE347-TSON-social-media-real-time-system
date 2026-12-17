package com.socialapp.reaction.service;

import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.dto.ContentAccessResponse;
import com.socialapp.common.enums.TargetType;
import com.socialapp.common.exception.ApiException;
import com.socialapp.common.exception.BadRequestException;
import com.socialapp.common.exception.CodedApiException;
import com.socialapp.common.exception.ForbiddenException;
import com.socialapp.common.exception.ResourceNotFoundException;
import com.socialapp.common.exception.ServiceUnavailableException;
import com.socialapp.reaction.client.CommentAccessClient;
import com.socialapp.reaction.client.PostAccessClient;
import feign.FeignException;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

@Slf4j
@Service
@RequiredArgsConstructor
public class ReactionTargetAccessService {

    static final int POST_BATCH_SIZE = 101;
    private static final String VISIBILITY_UNAVAILABLE_MESSAGE =
            "Unable to verify saved item visibility right now; please retry";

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

    /**
     * Batch-verify current read permission for POST targets via post-service's internal batch
     * endpoint (which applies {@code PostService#canView}). Missing/revoked posts are simply omitted
     * from the returned set (fail-closed), while transport/timeout/5xx failures propagate as HTTP 503
     * so callers never mistake an upstream outage for an empty saved list.
     */
    public Set<String> findReadablePostIds(Collection<String> postIds, String viewerId) {
        if (postIds == null || postIds.isEmpty()) {
            return Set.of();
        }
        List<String> distinctIds = postIds.stream()
                .filter(id -> id != null && !id.isBlank())
                .map(String::trim)
                .distinct()
                .toList();
        if (distinctIds.isEmpty()) {
            return Set.of();
        }
        String normalizedViewer = viewerId == null ? "" : viewerId;
        Set<String> readable = new HashSet<>();
        for (int start = 0; start < distinctIds.size(); start += POST_BATCH_SIZE) {
            List<String> subBatch = distinctIds.subList(start, Math.min(start + POST_BATCH_SIZE, distinctIds.size()));
            ApiResponse<List<PostAccessClient.VisiblePostSummary>> response;
            try {
                response = postAccessClient.getVisibleBatch(String.join(",", subBatch), normalizedViewer);
            } catch (ServiceUnavailableException ex) {
                throw ex;
            } catch (RuntimeException failure) {
                throw new ServiceUnavailableException(VISIBILITY_UNAVAILABLE_MESSAGE);
            }
            if (response == null || !response.success() || response.data() == null) {
                throw new ServiceUnavailableException(VISIBILITY_UNAVAILABLE_MESSAGE);
            }
            for (PostAccessClient.VisiblePostSummary post : response.data()) {
                if (post != null && post.id() != null && !post.id().isBlank()) {
                    readable.add(post.id().trim());
                }
            }
        }
        return readable;
    }

    /**
     * Single-target visibility check for non-POST saved items (e.g. COMMENT).
     * Fail-closed (returns {@code false}) only for retired types or explicit 400/403/404 denials;
     * upstream timeout/connection/5xx failures throw {@link ServiceUnavailableException} (HTTP 503).
     */
    public boolean isTargetCurrentlyReadable(TargetType type, String targetId, String viewerId) {
        if (type == null || targetId == null || targetId.isBlank()) {
            return false;
        }
        if (type == TargetType.REEL || type == TargetType.STORY) {
            return false;
        }
        try {
            ContentAccessResponse access = requireReadable(type, targetId.trim(), viewerId);
            return access != null && access.exists() && access.accessible();
        } catch (ForbiddenException | ResourceNotFoundException | BadRequestException denied) {
            return false;
        } catch (FeignException feignException) {
            int status = feignException.status();
            if (status == 400 || status == 403 || status == 404) {
                return false;
            }
            throw new ServiceUnavailableException(VISIBILITY_UNAVAILABLE_MESSAGE);
        } catch (ServiceUnavailableException ex) {
            throw ex;
        } catch (RuntimeException failure) {
            throw new ServiceUnavailableException(VISIBILITY_UNAVAILABLE_MESSAGE);
        }
    }

    private ContentAccessResponse check(TargetType type, String targetId, String viewerId) {
        String normalizedViewer = viewerId == null ? "" : viewerId;
        try {
            return switch (type) {
                case POST -> postAccessClient.check(targetId, normalizedViewer);
                // Reels and Stories were removed from the P0 scope; their enum
                // values remain only so legacy rows still load. Treat them as gone.
                case REEL, STORY -> new ContentAccessResponse(false, false, null);
                case COMMENT -> commentAccessClient.check(targetId, normalizedViewer);
            };
        } catch (ApiException ex) {
            throw ex;
        } catch (FeignException ex) {
            int status = ex.status();
            if (status == 400 || status == 403 || status == 404) {
                throw ex;
            }
            log.warn("Downstream reaction access check failed for {} {}: {}", type, targetId, ex.toString());
            throw new ServiceUnavailableException(VISIBILITY_UNAVAILABLE_MESSAGE);
        } catch (RuntimeException ex) {
            log.warn("Downstream reaction access check unavailable for {} {}: {}", type, targetId, ex.toString());
            throw new ServiceUnavailableException(VISIBILITY_UNAVAILABLE_MESSAGE);
        }
    }
}
