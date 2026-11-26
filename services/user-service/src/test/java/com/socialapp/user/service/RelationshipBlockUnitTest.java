package com.socialapp.user.service;

import com.socialapp.common.exception.ConflictException;
import com.socialapp.common.exception.UnauthorizedException;
import com.socialapp.user.dto.FollowStatusResponse;
import com.socialapp.user.dto.FriendshipStatusResponse;
import com.socialapp.user.dto.RelationshipStatus;
import com.socialapp.user.entity.Block;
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
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.kafka.core.KafkaTemplate;

import java.time.Instant;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * PB-28 unit tests verifying bidirectional block enforcement across
 * FollowService and FriendshipService.
 */
@ExtendWith(MockitoExtension.class)
class RelationshipBlockUnitTest {

    @Mock
    private FollowRepository followRepository;
    @Mock
    private BlockRepository blockRepository;
    @Mock
    private FriendshipRepository friendshipRepository;
    @Mock
    private UserProfileRepository userProfileRepository;
    @Mock
    private FollowService followServiceMock;

    private KafkaTemplate<String, Object> kafkaTemplate;
    private FollowService followService;
    private FriendshipService friendshipService;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        kafkaTemplate = mock(KafkaTemplate.class);
        followService = new FollowService(followRepository, blockRepository, kafkaTemplate);
        friendshipService = new FriendshipService(
                friendshipRepository, blockRepository, userProfileRepository, kafkaTemplate, followServiceMock);
    }

    @Test
    void follow_blockExists_throwsConflictAndNeverSavesOrPublishes() {
        when(blockRepository.existsEitherDirection("user-1", "user-2")).thenReturn(true);

        assertThatThrownBy(() -> followService.follow("user-1", "user-2"))
                .isInstanceOf(ConflictException.class);

        verify(followRepository, never()).save(any());
        verify(kafkaTemplate, never()).send(any(String.class), any());
    }

    /** PB-54 AC1/AC4: the blocked user cannot use Follow or a friend request to rebuild a relation. */
    @Test
    void pb54_blockedUserCannotFollowOrSendFriendRequestInEitherDirection() {
        when(blockRepository.existsEitherDirection(any(String.class), any(String.class))).thenReturn(true);
        when(friendshipRepository.findAnyBetween(any(String.class), any(String.class))).thenReturn(java.util.Optional.empty());

        for (String[] pair : new String[][]{{"B", "A"}, {"A", "B"}}) {
            assertThatThrownBy(() -> followService.follow(pair[0], pair[1])).isInstanceOf(ConflictException.class);
            assertThatThrownBy(() -> friendshipService.sendFriendRequest(pair[0], pair[1])).isInstanceOf(ConflictException.class);
        }
        verify(followRepository, never()).save(any());
        verify(friendshipRepository, never()).save(any());
        verify(followRepository, never()).delete(any());
        verify(kafkaTemplate, never()).send(any(String.class), any());
        verify(kafkaTemplate, never()).send(any(String.class), any(), any());
    }

    @Test
    void follow_blankUser_throwsUnauthorized() {
        assertThatThrownBy(() -> followService.follow("   ", "user-2"))
                .isInstanceOf(UnauthorizedException.class);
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
        verify(followRepository, times(1)).delete(any(Follow.class));
    }

    @Test
    void block_removesExistingFriendshipAndFollowsBothDirectionsWithoutEvents() {
        Friendship existingFriendship = friendship("f-1", "user-1", "user-2", FriendshipStatus.ACCEPTED);
        when(blockRepository.existsByBlockerIdAndBlockedId("user-1", "user-2")).thenReturn(false);
        when(friendshipRepository.findAnyBetween("user-1", "user-2")).thenReturn(Optional.of(existingFriendship));

        friendshipService.block("user-1", "user-2");

        ArgumentCaptor<Block> blockCaptor = ArgumentCaptor.forClass(Block.class);
        verify(blockRepository).save(blockCaptor.capture());
        assertThat(blockCaptor.getValue().getBlockerId()).isEqualTo("user-1");
        assertThat(blockCaptor.getValue().getBlockedId()).isEqualTo("user-2");
        verify(friendshipRepository).delete(existingFriendship);
        verify(followServiceMock).removeFollowsBothDirections("user-1", "user-2");
        verify(kafkaTemplate, never()).send(anyString(), any());
    }

    @Test
    void block_alreadyBlocked_stillRemovesFriendshipAndFollowsBothDirections() {
        Friendship existingFriendship = friendship("f-1", "user-1", "user-2", FriendshipStatus.ACCEPTED);
        when(blockRepository.existsByBlockerIdAndBlockedId("user-1", "user-2")).thenReturn(true);
        when(friendshipRepository.findAnyBetween("user-1", "user-2")).thenReturn(Optional.of(existingFriendship));

        friendshipService.block("user-1", "user-2");

        verify(blockRepository, never()).save(any());
        verify(friendshipRepository).delete(existingFriendship);
        verify(followServiceMock).removeFollowsBothDirections("user-1", "user-2");
    }

    @Test
    void block_pendingFriendship_deletesPendingRequestAndRemovesFollowsBothDirections() {
        Friendship pending = friendship("f-p", "user-2", "user-1", FriendshipStatus.PENDING);
        when(blockRepository.existsByBlockerIdAndBlockedId("user-1", "user-2")).thenReturn(false);
        when(friendshipRepository.findAnyBetween("user-1", "user-2")).thenReturn(Optional.of(pending));

        friendshipService.block("user-1", "user-2");

        verify(blockRepository).save(any(Block.class));
        verify(friendshipRepository).delete(pending);
        verify(followServiceMock).removeFollowsBothDirections("user-1", "user-2");
    }

    @Test
    void accept_blockExists_throwsConflictAndNeverSavesOrAutoFollows() {
        Friendship pending = friendship("f-1", "user-1", "user-2", FriendshipStatus.PENDING);
        when(friendshipRepository.findById("f-1")).thenReturn(Optional.of(pending));
        when(blockRepository.existsEitherDirection("user-1", "user-2")).thenReturn(true);

        assertThatThrownBy(() -> friendshipService.accept("user-2", "f-1"))
                .isInstanceOf(ConflictException.class);

        verify(friendshipRepository, never()).save(any());
        verify(followServiceMock, never()).autoFollowBothDirections(anyString(), anyString());
    }

    @Test
    void relationshipStatus_blockExistsEitherDirection_returnsNoneWithBlockedTrue() {
        when(blockRepository.existsEitherDirection("user-1", "user-2")).thenReturn(true);

        FriendshipStatusResponse status = friendshipService.relationshipStatus("user-1", "user-2");

        assertThat(status.status()).isEqualTo(RelationshipStatus.NONE);
        assertThat(status.friendshipId()).isNull();
        assertThat(status.blocked()).isTrue();
        verify(friendshipRepository, never()).findAnyBetween(anyString(), anyString());
    }

    private static Friendship friendship(String id, String requesterId, String addresseeId, FriendshipStatus status) {
        return Friendship.builder()
                .id(id)
                .requesterId(requesterId)
                .addresseeId(addresseeId)
                .status(status)
                .createdAt(Instant.now())
                .build();
    }
}
