package com.socialapp.reaction.service;

import com.socialapp.common.enums.TargetType;
import com.socialapp.common.exception.BadRequestException;
import com.socialapp.common.exception.UnauthorizedException;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.reaction.dto.SaveItemRequest;
import com.socialapp.reaction.entity.SavedItem;
import com.socialapp.reaction.repository.SavedItemRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Slice;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

@Service
@RequiredArgsConstructor
public class SavedItemService {

    /**
     * Read at least {@code pageSize + 1} rows per DB chunk (minimum 21, capped at 101 so a single
     * {@code /internal/posts/batch} call can validate the entire chunk and determine {@code hasNext}
     * in one round-trip for common page sizes like 20 or 100).
     */
    static final int MIN_CHUNK_SIZE = 21;
    static final int MAX_CHUNK_SIZE = ReactionTargetAccessService.POST_BATCH_SIZE;

    private final SavedItemRepository savedItemRepository;
    private final ReactionTargetAccessService targetAccessService;

    public SavedItem save(SaveItemRequest request) {
        if (request == null || request.targetType() == null
                || request.targetId() == null || request.targetId().isBlank()) {
            throw new BadRequestException("targetType and targetId are required");
        }
        String userId = CurrentUserContext.getUserId();
        requireAuthenticated(userId);
        String targetId = request.targetId().trim();
        String targetOwnerId = targetAccessService
                .requireReadable(request.targetType(), targetId, userId)
                .ownerId();
        if (targetOwnerId == null || targetOwnerId.isBlank()) {
            throw new IllegalStateException("Readable saved target did not provide its owner");
        }

        Optional<SavedItem> existing = savedItemRepository.findByTargetTypeAndTargetIdAndUserId(
                request.targetType(), targetId, userId);
        if (existing.isPresent()) {
            SavedItem saved = existing.get();
            if (!targetOwnerId.equals(saved.getTargetOwnerId())) {
                saved.setTargetOwnerId(targetOwnerId);
                return savedItemRepository.save(saved);
            }
            return saved;
        }

        try {
            return savedItemRepository.save(SavedItem.builder()
                    .targetType(request.targetType())
                    .targetId(targetId)
                    .targetOwnerId(targetOwnerId)
                    .userId(userId)
                    .build());
        } catch (DataIntegrityViolationException e) {
            // Two concurrent taps on the same item raced past the findBy check
            // above — the unique constraint caught it, so the row is already there.
            return savedItemRepository
                    .findByTargetTypeAndTargetIdAndUserId(request.targetType(), targetId, userId)
                    .orElseThrow(() -> e);
        }
    }

    @Transactional
    public void unsave(TargetType targetType, String targetId) {
        if (targetType == null || targetId == null || targetId.isBlank()) {
            throw new BadRequestException("targetType and targetId are required");
        }
        String userId = CurrentUserContext.getUserId();
        requireAuthenticated(userId);
        savedItemRepository.deleteByTargetTypeAndTargetIdAndUserId(targetType, targetId.trim(), userId);
    }

    public Optional<SavedItem> getMine(TargetType targetType, String targetId) {
        if (targetType == null || targetId == null || targetId.isBlank()) {
            throw new BadRequestException("targetType and targetId are required");
        }
        String userId = CurrentUserContext.getUserId();
        requireAuthenticated(userId);
        String normalizedTargetId = targetId.trim();
        targetAccessService.requireReadable(targetType, normalizedTargetId, userId);
        return savedItemRepository.findByTargetTypeAndTargetIdAndUserId(targetType, normalizedTargetId, userId);
    }

    /**
     * PB-66 AC4: scan saved items in deterministic DB chunks ({@code createdAt DESC, id DESC}),
     * batch-verify POST read permissions via {@code /internal/posts/batch} once per chunk, and stop
     * as soon as the requested page plus one lookahead readable item (to compute {@code hasNext}
     * accurately) has been collected.
     *
     * <p>Revoked FRIENDS access, blocks, deleted/unpublished content and retired types are omitted
     * (fail-closed). Upstream timeouts, connectivity errors or 5xx responses propagate as HTTP 503
     * instead of returning an empty 200 list.
     */
    public Page<SavedItem> listMine(Pageable pageable) {
        String userId = CurrentUserContext.getUserId();
        requireAuthenticated(userId);

        boolean unpaged = pageable == null || pageable.isUnpaged();
        long offset = unpaged ? 0L : pageable.getOffset();
        int pageSize = unpaged ? Integer.MAX_VALUE : pageable.getPageSize();
        int chunkSize = unpaged
                ? MAX_CHUNK_SIZE
                : Math.min(Math.max(pageSize + 1, MIN_CHUNK_SIZE), MAX_CHUNK_SIZE);

        List<SavedItem> pageContent = new ArrayList<>(unpaged ? 20 : pageSize);
        Map<String, Boolean> commentReadableCache = new HashMap<>();
        long visibleSeen = 0L;
        boolean hasMoreVisible = false;

        for (int chunkPage = 0; ; chunkPage++) {
            Slice<SavedItem> dbSlice = savedItemRepository.findByUserIdOrderByCreatedAtDescIdDesc(
                    userId, PageRequest.of(chunkPage, chunkSize));
            if (dbSlice == null || !dbSlice.hasContent()) {
                break;
            }
            List<SavedItem> chunk = dbSlice.getContent();
            List<String> postIds = chunk.stream()
                    .filter(item -> item != null
                            && item.getTargetType() == TargetType.POST
                            && item.getTargetId() != null
                            && !item.getTargetId().isBlank())
                    .map(item -> item.getTargetId().trim())
                    .distinct()
                    .toList();
            Set<String> readablePostIds = postIds.isEmpty()
                    ? Set.of()
                    : targetAccessService.findReadablePostIds(postIds, userId);

            for (SavedItem item : chunk) {
                if (!isItemReadableInChunk(item, readablePostIds, commentReadableCache, userId)) {
                    continue;
                }
                visibleSeen++;
                if (visibleSeen <= offset) {
                    continue;
                }
                if (pageContent.size() < pageSize) {
                    pageContent.add(item);
                } else {
                    hasMoreVisible = true;
                    break;
                }
            }

            if (hasMoreVisible || !dbSlice.hasNext()) {
                break;
            }
        }

        if (unpaged) {
            return new PageImpl<>(pageContent);
        }
        // When we stop early on the (offset + pageSize + 1)-th readable item, report that lower bound
        // so Page#hasNext / Page#isLast is exact without scanning the rest of the table.
        // Once all DB chunks are exhausted, visibleSeen is the exact total of readable items.
        long total = hasMoreVisible ? offset + pageSize + 1 : visibleSeen;
        return new PageImpl<>(pageContent, pageable, total);
    }

    private boolean isItemReadableInChunk(
            SavedItem item,
            Set<String> readablePostIds,
            Map<String, Boolean> commentReadableCache,
            String userId) {
        if (item == null || item.getTargetType() == null
                || item.getTargetId() == null || item.getTargetId().isBlank()) {
            return false;
        }
        String trimmedId = item.getTargetId().trim();
        return switch (item.getTargetType()) {
            case POST -> readablePostIds.contains(trimmedId);
            case REEL, STORY -> false;
            case COMMENT -> commentReadableCache.computeIfAbsent(
                    trimmedId,
                    id -> targetAccessService.isTargetCurrentlyReadable(TargetType.COMMENT, id, userId));
        };
    }

    private void requireAuthenticated(String userId) {
        if (userId == null || userId.isBlank()) {
            throw new UnauthorizedException("Authentication required");
        }
    }
}
