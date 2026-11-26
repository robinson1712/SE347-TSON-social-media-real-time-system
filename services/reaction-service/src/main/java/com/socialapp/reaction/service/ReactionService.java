package com.socialapp.reaction.service;

import com.socialapp.common.enums.ReactionType;
import com.socialapp.common.enums.TargetType;
import com.socialapp.common.event.KafkaTopics;
import com.socialapp.common.event.ReactionEvent;
import com.socialapp.common.exception.BadRequestException;
import com.socialapp.common.exception.UnauthorizedException;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.reaction.dto.ReactionSummaryResponse;
import com.socialapp.reaction.dto.UpsertReactionRequest;
import com.socialapp.reaction.entity.Reaction;
import com.socialapp.reaction.repository.ReactionRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.EnumMap;
import java.util.Map;
import java.util.Optional;

@Service
@RequiredArgsConstructor
public class ReactionService {

    private final ReactionRepository reactionRepository;
    private final KafkaTemplate<String, Object> kafkaTemplate;
    private final ReactionTargetAccessService targetAccessService;

    public Reaction upsert(UpsertReactionRequest request) {
        if (request.targetType() == null || request.targetId() == null || request.type() == null) {
            throw new BadRequestException("targetType, targetId and type are required");
        }
        String userId = CurrentUserContext.getUserId();
        requireAuthenticated(userId);
        String targetOwnerId = targetAccessService
                .requireWritable(request.targetType(), request.targetId(), userId)
                .ownerId();
        if (targetOwnerId == null || targetOwnerId.isBlank()) {
            throw new IllegalStateException("Readable reaction target did not provide its owner");
        }

        Optional<Reaction> current = reactionRepository
                .findByTargetTypeAndTargetIdAndUserId(request.targetType(), request.targetId(), userId);
        if (current.isPresent() && current.get().getType() == request.type()) {
            // Same reaction sent again (double tap, client retry): nothing changed, so
            // no event is published and no counter downstream can move.
            return current.get();
        }
        String change = current.isPresent() ? ReactionEvent.TYPE_CHANGED : ReactionEvent.ADDED;
        Reaction reaction = current
                .map(existing -> {
                    existing.setType(request.type());
                    existing.setTargetOwnerId(targetOwnerId);
                    return existing;
                })
                .orElseGet(() -> Reaction.builder()
                        .targetType(request.targetType())
                        .targetId(request.targetId())
                        .targetOwnerId(targetOwnerId)
                        .userId(userId)
                        .type(request.type())
                        .build());

        Reaction saved;
        try {
            saved = reactionRepository.save(reaction);
        } catch (DataIntegrityViolationException concurrentInsert) {
            // A parallel request of the same user inserted first (unique target+user).
            // Treat this one as a retry of it: the stored row is the user's reaction.
            return reactionRepository
                    .findByTargetTypeAndTargetIdAndUserId(request.targetType(), request.targetId(), userId)
                    .orElseThrow(() -> concurrentInsert);
        }

        publishEvent(saved, change);
        return saved;
    }

    public void delete(TargetType targetType, String targetId) {
        String userId = CurrentUserContext.getUserId();
        requireAuthenticated(userId);
        Optional<Reaction> existing = reactionRepository.findByTargetTypeAndTargetIdAndUserId(targetType, targetId, userId);
        if (existing.isEmpty()) {
            // Retried remove: already gone, nothing to publish, counters stay put.
            return;
        }
        targetAccessService.requireNotClosed(targetType, targetId, userId);
        Reaction reaction = existing.get();
        reactionRepository.delete(reaction);
        publishEvent(reaction, ReactionEvent.REMOVED);
    }

    public Optional<Reaction> getMyReaction(TargetType targetType, String targetId) {
        String userId = CurrentUserContext.getUserId();
        requireAuthenticated(userId);
        targetAccessService.requireReadable(targetType, targetId, userId);
        return reactionRepository.findByTargetTypeAndTargetIdAndUserId(targetType, targetId, userId);
    }

    public ReactionSummaryResponse getSummary(TargetType targetType, String targetId) {
        targetAccessService.requireReadable(targetType, targetId, CurrentUserContext.getUserId());
        Map<ReactionType, Long> counts = new EnumMap<>(ReactionType.class);
        long total = 0;
        for (ReactionRepository.TypeCount tc : reactionRepository.countByTarget(targetType, targetId)) {
            counts.put(tc.getType(), tc.getCount());
            total += tc.getCount();
        }
        return new ReactionSummaryResponse(counts, total);
    }

    private void requireAuthenticated(String userId) {
        if (userId == null || userId.isBlank()) {
            throw new UnauthorizedException("Authentication required");
        }
    }

    private void publishEvent(Reaction reaction, String change) {
        long storedCount = reactionRepository.countByTargetTypeAndTargetId(
                reaction.getTargetType(), reaction.getTargetId());
        ReactionEvent event = new ReactionEvent(
                reaction.getId(),
                reaction.getTargetType().name(),
                reaction.getTargetId(),
                reaction.getTargetOwnerId(),
                reaction.getUserId(),
                reaction.getType().name(),
                ReactionEvent.REMOVED.equals(change),
                Instant.now(),
                change,
                storedCount);
        kafkaTemplate.send(KafkaTopics.REACTION, reaction.getTargetId(), event);
    }
}
