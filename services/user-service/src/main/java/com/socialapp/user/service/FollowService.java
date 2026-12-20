package com.socialapp.user.service;

import com.socialapp.common.dto.PageResponse;
import com.socialapp.common.event.FollowEvent;
import com.socialapp.common.event.KafkaTopics;
import com.socialapp.common.exception.ConflictException;
import com.socialapp.common.exception.UnauthorizedException;
import com.socialapp.user.dto.FollowStatusResponse;
import com.socialapp.user.dto.UserProfileResponse;
import com.socialapp.user.entity.Follow;
import com.socialapp.user.entity.UserProfile;
import com.socialapp.user.repository.BlockRepository;
import com.socialapp.user.repository.FollowRepository;
import com.socialapp.user.repository.UserProfileRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.stream.Collectors;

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
public class FollowService {

    /** Dedicated topic so unfollow events can trigger feed eviction without emitting follow notifications. */
    public static final String UNFOLLOW_TOPIC = KafkaTopics.UNFOLLOW;

    private final FollowRepository followRepository;
    private final BlockRepository blockRepository;
    private final UserProfileRepository userProfileRepository;
    private final KafkaTemplate<String, Object> kafkaTemplate;

    public FollowService(
            FollowRepository followRepository,
            BlockRepository blockRepository,
            KafkaTemplate<String, Object> kafkaTemplate) {
        this(followRepository, blockRepository, null, kafkaTemplate);
    }

    @Autowired
    public FollowService(
            FollowRepository followRepository,
            BlockRepository blockRepository,
            UserProfileRepository userProfileRepository,
            KafkaTemplate<String, Object> kafkaTemplate) {
        this.followRepository = followRepository;
        this.blockRepository = blockRepository;
        this.userProfileRepository = userProfileRepository;
        this.kafkaTemplate = kafkaTemplate;
    }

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
                .ifPresent(existing -> {
                    followRepository.delete(existing);
                    FollowEvent event = new FollowEvent(currentUserId, targetId, Instant.now());
                    com.socialapp.user.kafka.AfterCommit.run(() -> kafkaTemplate.send(UNFOLLOW_TOPIC, event));
                });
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

    /**
     * Called from FriendshipService when a friend request is accepted. Saves any missing follow
     * directions silently; {@code FriendshipConsumer} in feed-service handles mutual feed backfill
     * on {@code FRIEND_REQUEST ACCEPTED}, and {@code NotificationEventListener.onFollow} is reserved
     * for explicit follows only.
     */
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

    @Transactional(readOnly = true)
    public PageResponse<UserProfileResponse> listFollowing(String currentUserId, Pageable pageable) {
        requireAuth(currentUserId);
        Pageable effectivePageable = (pageable == null || pageable.getSort().isUnsorted())
                ? PageRequest.of(
                        pageable == null ? 0 : pageable.getPageNumber(),
                        pageable == null ? 20 : pageable.getPageSize(),
                        Sort.by(Sort.Direction.DESC, "createdAt"))
                : pageable;
        Page<Follow> page = followRepository.findActiveFollowing(currentUserId, effectivePageable);
        List<String> followeeIds = page.getContent().stream()
                .map(Follow::getFolloweeId)
                .distinct()
                .collect(Collectors.toList());
        Map<String, UserProfile> profilesById = (followeeIds.isEmpty() || userProfileRepository == null)
                ? Map.of()
                : userProfileRepository.findByIdIn(followeeIds).stream()
                        .collect(Collectors.toMap(UserProfile::getId, p -> p));
        List<UserProfileResponse> content = followeeIds.stream()
                .map(profilesById::get)
                .filter(Objects::nonNull)
                .map(UserProfileResponse::from)
                .collect(Collectors.toList());
        return PageResponse.from(new PageImpl<>(content, effectivePageable, page.getTotalElements()));
    }

    private void requireAuth(String currentUserId) {
        if (currentUserId == null || currentUserId.isBlank()) {
            throw new UnauthorizedException("Not authenticated");
        }
    }
}
