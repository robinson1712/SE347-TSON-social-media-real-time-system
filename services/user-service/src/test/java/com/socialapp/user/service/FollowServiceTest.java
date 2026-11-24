package com.socialapp.user.service;

import com.socialapp.common.event.FollowEvent;
import com.socialapp.common.event.KafkaTopics;
import com.socialapp.common.exception.ConflictException;
import com.socialapp.common.exception.UnauthorizedException;
import com.socialapp.user.dto.FollowStatusResponse;
import com.socialapp.user.entity.Follow;
import com.socialapp.user.repository.BlockRepository;
import com.socialapp.user.repository.FollowRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.kafka.core.KafkaTemplate;

import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Unit tests for FollowService — a follow graph deliberately kept separate
 * from Friendship: follow/unfollow can happen independently of friend
 * status, only follow (not unfollow) publishes a Kafka event, blocking
 * prevents follows in either direction and clears both-way follows, and
 * autoFollowBothDirections (called from FriendshipService.accept) is
 * idempotent and silent.
 */
@ExtendWith(MockitoExtension.class)
class FollowServiceTest {

    @Mock
    private FollowRepository followRepository;
    @Mock
    private BlockRepository blockRepository;

    private KafkaTemplate<String, Object> kafkaTemplate;
    private FollowService followService;

    @BeforeEach
    void setUp() {
        kafkaTemplate = mock(KafkaTemplate.class);
        followService = new FollowService(followRepository, blockRepository, kafkaTemplate);
    }

    @Test
    void follow_newFollow_savesAndPublishesEvent() {
        when(followRepository.existsByFollowerIdAndFolloweeId("user-1", "user-2")).thenReturn(false);

        followService.follow("user-1", "user-2");

        verify(followRepository).save(any(Follow.class));
        ArgumentCaptor<FollowEvent> captor = ArgumentCaptor.forClass(FollowEvent.class);
        verify(kafkaTemplate).send(eq(KafkaTopics.FOLLOW), captor.capture());
        assertThat(captor.getValue().followerId()).isEqualTo("user-1");
        assertThat(captor.getValue().followeeId()).isEqualTo("user-2");
    }

    @Test
    void follow_alreadyFollowing_isIdempotent_noSaveNoEvent() {
        when(followRepository.existsByFollowerIdAndFolloweeId("user-1", "user-2")).thenReturn(true);

        followService.follow("user-1", "user-2");

        verify(followRepository, never()).save(any());
        verify(kafkaTemplate, never()).send(any(String.class), any());
    }

    @Test
    void follow_self_throwsConflict() {
        assertThatThrownBy(() -> followService.follow("user-1", "user-1"))
                .isInstanceOf(ConflictException.class);
        verify(followRepository, never()).save(any());
    }

    @Test
    void follow_notAuthenticated_throwsUnauthorized() {
        assertThatThrownBy(() -> followService.follow(null, "user-2"))
                .isInstanceOf(UnauthorizedException.class);
    }

    @Test
    void unfollow_existingFollow_deletesAndPublishesNoEvent() {
        Follow existing = Follow.builder().id("f-1").followerId("user-1").followeeId("user-2").build();
        when(followRepository.findByFollowerIdAndFolloweeId("user-1", "user-2"))
                .thenReturn(java.util.Optional.of(existing));

        followService.unfollow("user-1", "user-2");

        verify(followRepository).delete(existing);
        verify(kafkaTemplate, never()).send(any(String.class), any());
    }

    @Test
    void unfollow_notFollowing_isNoOp() {
        when(followRepository.findByFollowerIdAndFolloweeId("user-1", "user-2"))
                .thenReturn(java.util.Optional.empty());

        followService.unfollow("user-1", "user-2");

        verify(followRepository, never()).delete(any(Follow.class));
    }

    @Test
    void status_reflectsFollowingFlagAndCounts() {
        when(followRepository.existsByFollowerIdAndFolloweeId("user-1", "user-2")).thenReturn(true);
        when(followRepository.countByFolloweeId("user-2")).thenReturn(5L);
        when(followRepository.countByFollowerId("user-2")).thenReturn(3L);

        FollowStatusResponse status = followService.status("user-1", "user-2");

        assertThat(status.following()).isTrue();
        assertThat(status.followerCount()).isEqualTo(5L);
        assertThat(status.followingCount()).isEqualTo(3L);
    }

    @Test
    void status_anonymousCaller_followingIsFalseWithoutQuerying() {
        when(followRepository.countByFolloweeId("user-2")).thenReturn(0L);
        when(followRepository.countByFollowerId("user-2")).thenReturn(0L);

        FollowStatusResponse status = followService.status(null, "user-2");

        assertThat(status.following()).isFalse();
        verify(followRepository, never()).existsByFollowerIdAndFolloweeId(any(), any());
    }

    @Test
    void autoFollowBothDirections_createsBothMissingFollowsWithoutEvents() {
        when(followRepository.existsByFollowerIdAndFolloweeId("user-1", "user-2")).thenReturn(false);
        when(followRepository.existsByFollowerIdAndFolloweeId("user-2", "user-1")).thenReturn(false);

        followService.autoFollowBothDirections("user-1", "user-2");

        verify(followRepository, org.mockito.Mockito.times(2)).save(any(Follow.class));
        verify(kafkaTemplate, never()).send(any(String.class), any());
    }

    @Test
    void autoFollowBothDirections_oneDirectionAlreadyExists_onlyCreatesMissingOne() {
        when(followRepository.existsByFollowerIdAndFolloweeId("user-1", "user-2")).thenReturn(true);
        when(followRepository.existsByFollowerIdAndFolloweeId("user-2", "user-1")).thenReturn(false);

        followService.autoFollowBothDirections("user-1", "user-2");

        verify(followRepository, org.mockito.Mockito.times(1)).save(any(Follow.class));
    }

    @Test
    void follow_blockExists_throwsConflictAndNeverSavesOrPublishes() {
        when(blockRepository.existsEitherDirection("user-1", "user-2")).thenReturn(true);

        assertThatThrownBy(() -> followService.follow("user-1", "user-2"))
                .isInstanceOf(ConflictException.class);

        verify(followRepository, never()).save(any());
        verify(kafkaTemplate, never()).send(any(String.class), any());
    }

    @Test
    void status_whenBlocked_returnsFollowingFalseWithoutTrustingStaleFollow() {
        when(blockRepository.existsEitherDirection("user-1", "user-2")).thenReturn(true);
        when(followRepository.countByFolloweeId("user-2")).thenReturn(0L);
        when(followRepository.countByFollowerId("user-2")).thenReturn(0L);

        FollowStatusResponse status = followService.status("user-1", "user-2");

        assertThat(status.following()).isFalse();
        verify(followRepository, never()).existsByFollowerIdAndFolloweeId(any(), any());
    }

    @Test
    void autoFollowBothDirections_whenBlocked_savesNothing() {
        when(blockRepository.existsEitherDirection("user-1", "user-2")).thenReturn(true);

        followService.autoFollowBothDirections("user-1", "user-2");

        verify(followRepository, never()).save(any());
        verify(kafkaTemplate, never()).send(any(String.class), any());
    }

    @Test
    void removeFollowsBothDirections_deletesBothDirectionsWithoutEvents() {
        Follow aToB = Follow.builder().id("f-ab").followerId("user-1").followeeId("user-2").build();
        Follow bToA = Follow.builder().id("f-ba").followerId("user-2").followeeId("user-1").build();
        when(followRepository.findByFollowerIdAndFolloweeId("user-1", "user-2")).thenReturn(Optional.of(aToB));
        when(followRepository.findByFollowerIdAndFolloweeId("user-2", "user-1")).thenReturn(Optional.of(bToA));

        followService.removeFollowsBothDirections("user-1", "user-2");

        verify(followRepository).delete(aToB);
        verify(followRepository).delete(bToA);
        verify(kafkaTemplate, never()).send(any(String.class), any());
    }

    @Test
    void removeFollowsBothDirections_onlyOneDirectionExists_deletesExistingOnly() {
        Follow aToB = Follow.builder().id("f-ab").followerId("user-1").followeeId("user-2").build();
        when(followRepository.findByFollowerIdAndFolloweeId("user-1", "user-2")).thenReturn(Optional.of(aToB));
        when(followRepository.findByFollowerIdAndFolloweeId("user-2", "user-1")).thenReturn(Optional.empty());

        followService.removeFollowsBothDirections("user-1", "user-2");

        verify(followRepository).delete(aToB);
        verify(followRepository, org.mockito.Mockito.times(1)).delete(any(Follow.class));
    }
}
