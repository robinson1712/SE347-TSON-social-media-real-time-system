package com.socialapp.user.service;

import com.socialapp.common.exception.ConflictException;
import com.socialapp.user.dto.FollowStatusResponse;
import com.socialapp.user.entity.Follow;
import com.socialapp.user.entity.Friendship;
import com.socialapp.user.entity.FriendshipStatus;
import com.socialapp.user.repository.BlockRepository;
import com.socialapp.user.repository.FollowRepository;
import com.socialapp.user.repository.FriendshipRepository;
import com.socialapp.user.repository.UserProfileRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.kafka.core.KafkaTemplate;

import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** PB-63 AC5 unit tests aligned with PB-28's unified block/follow contract. */
@ExtendWith(MockitoExtension.class)
class UserProfileFollowBlockTest {

    @Mock
    private FollowRepository followRepository;
    @Mock
    private BlockRepository blockRepository;
    @Mock
    private FriendshipRepository friendshipRepository;
    @Mock
    private UserProfileRepository userProfileRepository;

    private KafkaTemplate<String, Object> kafkaTemplate;
    private FollowService followService;

    @BeforeEach
    void setUp() {
        @SuppressWarnings("unchecked")
        KafkaTemplate<String, Object> mockKafka = mock(KafkaTemplate.class);
        kafkaTemplate = mockKafka;
        followService = new FollowService(followRepository, blockRepository, kafkaTemplate);
    }

    @Test
    void follow_blockedEitherDirection_throwsConflictAndNeverSavesOrPublishes() {
        when(blockRepository.existsEitherDirection("user-b", "user-a")).thenReturn(true);

        assertThatThrownBy(() -> followService.follow("user-b", "user-a"))
                .isInstanceOf(ConflictException.class);

        verify(followRepository, never()).save(any());
        verify(kafkaTemplate, never()).send(any(String.class), any());
    }

    @Test
    void status_blockedViewer_returnsFollowingFalseWithoutThrowing() {
        when(blockRepository.existsEitherDirection("user-b", "user-a")).thenReturn(true);
        when(followRepository.countByFolloweeId("user-a")).thenReturn(2L);
        when(followRepository.countByFollowerId("user-a")).thenReturn(1L);

        FollowStatusResponse status = followService.status("user-b", "user-a");

        assertThat(status.following()).isFalse();
        assertThat(status.followerCount()).isEqualTo(2L);
        assertThat(status.followingCount()).isEqualTo(1L);
        verify(followRepository, never()).existsByFollowerIdAndFolloweeId(any(), any());
    }

    @Test
    void removeFollowsBothDirections_deletesBothDirectionsWhenPresent() {
        Follow aToB = Follow.builder().id("f-1").followerId("user-a").followeeId("user-b").build();
        Follow bToA = Follow.builder().id("f-2").followerId("user-b").followeeId("user-a").build();
        when(followRepository.findByFollowerIdAndFolloweeId("user-a", "user-b")).thenReturn(Optional.of(aToB));
        when(followRepository.findByFollowerIdAndFolloweeId("user-b", "user-a")).thenReturn(Optional.of(bToA));

        followService.removeFollowsBothDirections("user-a", "user-b");

        verify(followRepository).delete(aToB);
        verify(followRepository).delete(bToA);
    }

    @Test
    void block_removesFriendshipAndBothDirectionFollows() {
        FollowService followMock = mock(FollowService.class);
        FriendshipService friendshipService = new FriendshipService(
                friendshipRepository, blockRepository, userProfileRepository, kafkaTemplate, followMock);
        Friendship existing = Friendship.builder()
                .id("fr-1").requesterId("user-a").addresseeId("user-b").status(FriendshipStatus.ACCEPTED).build();
        when(blockRepository.existsByBlockerIdAndBlockedId("user-a", "user-b")).thenReturn(false);
        when(friendshipRepository.findAnyBetween("user-a", "user-b")).thenReturn(Optional.of(existing));

        friendshipService.block("user-a", "user-b");

        verify(friendshipRepository).delete(existing);
        verify(followMock).removeFollowsBothDirections("user-a", "user-b");
    }
}
