package com.socialapp.reaction.service;

import com.socialapp.common.dto.ContentAccessResponse;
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
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.Optional;

@Service
@RequiredArgsConstructor
public class SavedItemService {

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
     * PB-66 AC4: re-verify current read permission for every saved row before returning it.
     * Revoked FRIENDS access, blocks, deleted/unpublished content, retired target types, or
     * downstream access lookup failures fail closed so unauthorized metadata is never returned.
     */
    public Page<SavedItem> listMine(Pageable pageable) {
        String userId = CurrentUserContext.getUserId();
        requireAuthenticated(userId);
        List<SavedItem> stored = savedItemRepository.findByUserIdOrderByCreatedAtDesc(userId);
        List<SavedItem> readable = stored == null
                ? List.of()
                : stored.stream()
                        .filter(item -> isCurrentlyReadable(item, userId))
                        .toList();

        if (pageable == null || pageable.isUnpaged()) {
            return new PageImpl<>(readable);
        }
        int total = readable.size();
        long offset = pageable.getOffset();
        List<SavedItem> slice = offset >= total
                ? List.of()
                : readable.subList((int) offset, (int) Math.min(offset + pageable.getPageSize(), total));
        return new PageImpl<>(slice, pageable, total);
    }

    private boolean isCurrentlyReadable(SavedItem item, String userId) {
        if (item == null || item.getTargetType() == null
                || item.getTargetId() == null || item.getTargetId().isBlank()) {
            return false;
        }
        try {
            ContentAccessResponse access = targetAccessService.requireReadable(
                    item.getTargetType(), item.getTargetId(), userId);
            return access != null && access.exists() && access.accessible();
        } catch (RuntimeException failure) {
            return false;
        }
    }

    private void requireAuthenticated(String userId) {
        if (userId == null || userId.isBlank()) {
            throw new UnauthorizedException("Authentication required");
        }
    }
}
