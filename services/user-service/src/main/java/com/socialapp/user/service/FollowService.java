package com.socialapp.user.service;

import com.socialapp.common.event.FollowEvent;
import com.socialapp.common.event.KafkaTopics;
import com.socialapp.common.exception.ConflictException;
import com.socialapp.common.exception.UnauthorizedException;
import com.socialapp.user.dto.FollowStatusResponse;
import com.socialapp.user.entity.Follow;
import com.socialapp.user.repository.BlockRepository;
import com.socialapp.user.repository.FollowRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.List;

/**
 * A follow graph independent of friendship: you can follow someone (see
 * their public posts surface more) without being their friend, and you can
 * unfollow a friend without unfriending them. Friendship and follow are
 * kept in sync only when accepting a friend request (which auto-follows both
 * ways, see {@link #autoFollowBothDirections}) and when blocking (which
 * removes follows in both directions, see {@link #removeFollowsBothDirections},
 * and blocks new follows in either direction). Unfollowing never touches the
 * friendship, and removing a friendship never touches follows.
 */
@Service
@RequiredArgsConstructor
public class FollowService {

    private final FollowRepository followRepository;
    private final BlockRepository blockRepository;
    private final KafkaTemplate<String, Object> kafkaTemplate;

    @Transactional
    public void follow(String currentUserId, String targetId) {
        requireAuth(currentUserId);
        if (currentUserId.equals(targetId)) {
            throw new ConflictException("Cannot follow yourself");
        }
        if (blockRepository.existsEitherDirection(currentUserId, targetId)) {
            throw new ConflictException("Cannot follow user; a block exists between these users");
        }
        if (followRepository.existsByFollowerIdAndFolloweeId(currentUserId, targetId)) {
            return;
        }
        followRepository.save(Follow.builder().followerId(currentUserId).followeeId(targetId).build());
        FollowEvent event = new FollowEvent(currentUserId, targetId, Instant.now());
        com.socialapp.user.kafka.AfterCommit.run(() -> kafkaTemplate.send(KafkaTopics.FOLLOW, event));
    }

    @Transactional
    public void unfollow(String currentUserId, String targetId) {
        requireAuth(currentUserId);
        followRepository.findByFollowerIdAndFolloweeId(currentUserId, targetId)
                .ifPresent(followRepository::delete);
        // Deliberately no event — an unfollow notification would be a strange, slightly hostile
        // thing to surface (per the requested design: follow notifies, unfollow doesn't).
    }

    /** Across a Block (either direction) nothing about the other account is shown, counts included. */
    public FollowStatusResponse status(String currentUserId, String targetId) {
        if (currentUserId != null && !currentUserId.equals(targetId)
                && blockRepository.existsEitherDirection(currentUserId, targetId)) {
            return new FollowStatusResponse(false, 0, 0);
        }
        boolean following = currentUserId != null
                && followRepository.existsByFollowerIdAndFolloweeId(currentUserId, targetId);
        long followerCount = followRepository.countByFolloweeId(targetId);
        long followingCount = followRepository.countByFollowerId(targetId);
        return new FollowStatusResponse(following, followerCount, followingCount);
    }

    /** Fanout audience for a PUBLIC post of {@code userId}; blocked pairs are excluded. */
    public List<String> followerIds(String userId) {
        return followRepository.findActiveFollowerIds(userId);
    }

    /** Accounts whose PUBLIC posts {@code userId} receives through Follow; blocked pairs are excluded. */
    public List<String> followingIds(String userId) {
        return followRepository.findActiveFolloweeIds(userId);
    }

    /** Called from FriendshipService when a friend request is accepted — silent (no Kafka event/notification), since this is an implicit side effect of friending, not an explicit follow action. */
    @Transactional
    public void autoFollowBothDirections(String userA, String userB) {
        if (blockRepository.existsEitherDirection(userA, userB)) {
            return;
        }
        if (!followRepository.existsByFollowerIdAndFolloweeId(userA, userB)) {
            followRepository.save(Follow.builder().followerId(userA).followeeId(userB).build());
        }
        if (!followRepository.existsByFollowerIdAndFolloweeId(userB, userA)) {
            followRepository.save(Follow.builder().followerId(userB).followeeId(userA).build());
        }
    }

    /** Called from FriendshipService when either user blocks the other — silently removes follows in both directions without touching historical interactions. */
    @Transactional
    public void removeFollowsBothDirections(String userA, String userB) {
        followRepository.findByFollowerIdAndFolloweeId(userA, userB)
                .ifPresent(followRepository::delete);
        followRepository.findByFollowerIdAndFolloweeId(userB, userA)
                .ifPresent(followRepository::delete);
    }

    private void requireAuth(String currentUserId) {
        if (currentUserId == null || currentUserId.isBlank()) {
            throw new UnauthorizedException("Not authenticated");
        }
    }
}
