package com.socialapp.user.service;

import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.exception.BadRequestException;
import com.socialapp.common.exception.ForbiddenException;
import com.socialapp.common.exception.ResourceNotFoundException;
import com.socialapp.common.exception.ServiceUnavailableException;
import com.socialapp.common.exception.UnauthorizedException;
import com.socialapp.user.client.UserMediaClient;
import com.socialapp.user.dto.MediaUrlRequest;
import com.socialapp.user.dto.UpdateProfileRequest;
import com.socialapp.user.dto.UserProfileResponse;
import com.socialapp.user.entity.Gender;
import com.socialapp.user.entity.UserProfile;
import com.socialapp.user.repository.BlockRepository;
import com.socialapp.user.repository.UserProfileRepository;
import feign.FeignException;
import feign.Request;
import feign.RequestTemplate;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;

import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * Unit tests for UserProfileService covering AC1–AC5:
 * owner vs public profile projection, full profile update, validation atomicity,
 * media ownership verification, and bidirectional block enforcement.
 */
@ExtendWith(MockitoExtension.class)
class UserProfileServiceTest {

    private static final Instant NOW = Instant.parse("2026-11-24T12:00:00Z");

    @Mock
    private UserProfileRepository userProfileRepository;
    @Mock
    private BlockRepository blockRepository;
    @Mock
    private UserMediaClient userMediaClient;

    private UserProfileService userProfileService;

    @BeforeEach
    void setUp() {
        userProfileService = new UserProfileService(
                userProfileRepository,
                blockRepository,
                userMediaClient,
                Clock.fixed(NOW, ZoneOffset.UTC));
    }

    private UserProfile profile(String id) {
        Instant past = NOW.minus(1, ChronoUnit.DAYS);
        return UserProfile.builder()
                .id(id)
                .fullName("Alice Original")
                .avatarUrl("https://cdn.example.com/AVATAR/" + id + "/old.png")
                .coverUrl("https://cdn.example.com/COVER/" + id + "/old.png")
                .bio("Original bio")
                .dob(LocalDate.of(1995, 5, 20))
                .gender(Gender.FEMALE)
                .location("Hanoi")
                .workplace("UIT")
                .readReceiptsEnabled(true)
                .createdAt(past)
                .updatedAt(past)
                .build();
    }

    private FeignException feignNotFound() {
        Request request = Request.create(Request.HttpMethod.GET, "/api/media/missing", Map.of(), null,
                StandardCharsets.UTF_8, new RequestTemplate());
        return new FeignException.NotFound("Not found", request, null, Map.of());
    }

    // ---- AC1: owner vs public profile ----

    @Test
    void getProfile_otherViewer_hidesOwnerOnlyFields() {
        when(blockRepository.existsEitherDirection("viewer-2", "user-1")).thenReturn(false);
        when(userProfileRepository.findById("user-1")).thenReturn(Optional.of(profile("user-1")));

        UserProfileResponse response = userProfileService.getProfile("user-1", "viewer-2");

        assertThat(response.id()).isEqualTo("user-1");
        assertThat(response.fullName()).isEqualTo("Alice Original");
        assertThat(response.bio()).isEqualTo("Original bio");
        assertThat(response.location()).isEqualTo("Hanoi");
        assertThat(response.workplace()).isEqualTo("UIT");
        assertThat(response.dob()).isNull();
        assertThat(response.readReceiptsEnabled()).isNull();
    }

    @Test
    void getProfile_guestViewer_hidesOwnerOnlyFields() {
        when(userProfileRepository.findById("user-1")).thenReturn(Optional.of(profile("user-1")));

        UserProfileResponse response = userProfileService.getProfile("user-1", null);

        assertThat(response.id()).isEqualTo("user-1");
        assertThat(response.fullName()).isEqualTo("Alice Original");
        assertThat(response.dob()).isNull();
        assertThat(response.readReceiptsEnabled()).isNull();
    }

    @Test
    void getProfile_ownerViewer_returnsOwnerOnlyFields() {
        when(userProfileRepository.findById("user-1")).thenReturn(Optional.of(profile("user-1")));

        UserProfileResponse response = userProfileService.getProfile("user-1", "user-1");

        assertThat(response.id()).isEqualTo("user-1");
        assertThat(response.dob()).isEqualTo(LocalDate.of(1995, 5, 20));
        assertThat(response.readReceiptsEnabled()).isTrue();
        verifyNoInteractions(blockRepository);
    }

    @Test
    void getProfile_notFound_throwsResourceNotFound() {
        when(userProfileRepository.findById("missing")).thenReturn(Optional.empty());

        assertThatThrownBy(() -> userProfileService.getProfile("missing"))
                .isInstanceOf(ResourceNotFoundException.class);
    }

    @Test
    void getMe_authenticatedKnownUser_returnsOwnerOnlyFields() {
        when(userProfileRepository.findById("user-1")).thenReturn(Optional.of(profile("user-1")));

        UserProfileResponse response = userProfileService.getMe("user-1");

        assertThat(response.id()).isEqualTo("user-1");
        assertThat(response.dob()).isEqualTo(LocalDate.of(1995, 5, 20));
        assertThat(response.readReceiptsEnabled()).isTrue();
    }

    @Test
    void getMe_notAuthenticated_throwsUnauthorized() {
        assertThatThrownBy(() -> userProfileService.getMe(null))
                .isInstanceOf(UnauthorizedException.class);
    }

    @Test
    void getMe_noProfileForCurrentUser_lazilyProvisionsMinimalProfile() {
        when(userProfileRepository.findById("user-new")).thenReturn(Optional.empty());
        when(userProfileRepository.saveAndFlush(any(UserProfile.class))).thenAnswer(inv -> inv.getArgument(0));

        UserProfileResponse response = userProfileService.getMe("user-new", "minh.nguyen@example.com");

        assertThat(response.id()).isEqualTo("user-new");
        assertThat(response.fullName()).isEqualTo("minh.nguyen");
        assertThat(response.readReceiptsEnabled()).isTrue();
        assertThat(response.createdAt()).isNotNull();
    }

    @Test
    void getMe_noProfileAndNoEmail_provisionsDefaultDisplayName() {
        when(userProfileRepository.findById("user-new")).thenReturn(Optional.empty());
        when(userProfileRepository.saveAndFlush(any(UserProfile.class))).thenAnswer(inv -> inv.getArgument(0));

        UserProfileResponse response = userProfileService.getMe("user-new");

        assertThat(response.id()).isEqualTo("user-new");
        assertThat(response.fullName()).isEqualTo(UserProfileService.DEFAULT_PROVISIONED_NAME);
    }

    @Test
    void getMe_concurrentKafkaInsertRace_recoversWinnerProfileIdempotently() {
        UserProfile kafkaWinner = profile("user-race");
        when(userProfileRepository.findById("user-race"))
                .thenReturn(Optional.empty())
                .thenReturn(Optional.of(kafkaWinner));
        when(userProfileRepository.saveAndFlush(any(UserProfile.class)))
                .thenThrow(new org.springframework.dao.DataIntegrityViolationException("duplicate key"));

        UserProfileResponse response = userProfileService.getMe("user-race");

        assertThat(response.id()).isEqualTo("user-race");
        assertThat(response.fullName()).isEqualTo("Alice Original");
    }

    // ---- AC5: Block enforcement ----

    @Test
    void getProfile_whenBlockedEitherDirection_throwsForbiddenWithoutLoadingProfile() {
        when(blockRepository.existsEitherDirection("viewer-b", "user-a")).thenReturn(true);

        assertThatThrownBy(() -> userProfileService.getProfile("user-a", "viewer-b"))
                .isInstanceOf(ForbiddenException.class);

        verify(userProfileRepository, never()).findById(any());
    }

    @Test
    void search_authenticatedViewer_usesBlockAwareRepositoryQueryAndPreservesPaginationTotals() {
        Pageable pageable = PageRequest.of(0, 2);
        UserProfile visible1 = profile("user-1");
        UserProfile visible2 = profile("user-2");
        when(userProfileRepository.searchVisibleByFullName("Alice", "viewer", pageable))
                .thenReturn(new PageImpl<>(List.of(visible1, visible2), pageable, 5));

        Page<UserProfileResponse> result = userProfileService.search("  Alice  ", " viewer ", pageable);

        assertThat(result.getContent()).extracting(UserProfileResponse::id).containsExactly("user-1", "user-2");
        assertThat(result.getTotalElements()).isEqualTo(5L);
        assertThat(result.getTotalPages()).isEqualTo(3);
        assertThat(result.getContent().get(0).dob()).isNull();
        assertThat(result.getContent().get(0).readReceiptsEnabled()).isNull();
        verify(userProfileRepository, never()).findByFullNameContainingIgnoreCase(any(), any());
        verifyNoInteractions(blockRepository);
    }

    // ---- AC2 & AC3: updateMe ----

    @Test
    void updateMe_partialUpdate_onlyNonNullFieldsChangeAndUpdatedAtBumped() {
        UserProfile existing = profile("user-1");
        Instant originalUpdatedAt = existing.getUpdatedAt();
        when(userProfileRepository.findById("user-1")).thenReturn(Optional.of(existing));
        when(userProfileRepository.save(any(UserProfile.class))).thenAnswer(inv -> inv.getArgument(0));

        UpdateProfileRequest request =
                new UpdateProfileRequest("  Alice Updated  ", null, null, null, "Da Nang", null, null);

        UserProfileResponse response = userProfileService.updateMe("user-1", request);

        assertThat(response.id()).isEqualTo("user-1");
        assertThat(response.fullName()).isEqualTo("Alice Updated");
        assertThat(response.location()).isEqualTo("Da Nang");
        assertThat(response.bio()).isEqualTo("Original bio");
        assertThat(response.dob()).isEqualTo(LocalDate.of(1995, 5, 20));
        assertThat(response.gender()).isEqualTo(Gender.FEMALE);
        assertThat(response.workplace()).isEqualTo("UIT");
        assertThat(response.readReceiptsEnabled()).isTrue();
        assertThat(response.updatedAt()).isAfter(originalUpdatedAt);

        verify(userProfileRepository).save(existing);
    }

    @Test
    void updateMe_allFieldsProvided_allFieldsChange() {
        UserProfile existing = profile("user-1");
        when(userProfileRepository.findById("user-1")).thenReturn(Optional.of(existing));
        when(userProfileRepository.save(any(UserProfile.class))).thenAnswer(inv -> inv.getArgument(0));

        UpdateProfileRequest request = new UpdateProfileRequest(
                "New Name", "New bio", LocalDate.of(2000, 1, 1), Gender.MALE, "Saigon", "SE347 Lab", false);

        UserProfileResponse response = userProfileService.updateMe("user-1", request);

        assertThat(response.fullName()).isEqualTo("New Name");
        assertThat(response.bio()).isEqualTo("New bio");
        assertThat(response.dob()).isEqualTo(LocalDate.of(2000, 1, 1));
        assertThat(response.gender()).isEqualTo(Gender.MALE);
        assertThat(response.location()).isEqualTo("Saigon");
        assertThat(response.workplace()).isEqualTo("SE347 Lab");
        assertThat(response.readReceiptsEnabled()).isFalse();
    }

    @Test
    void updateMe_readReceiptsOmitted_leavesExistingValueUnchanged() {
        UserProfile existing = profile("user-1");
        existing.setReadReceiptsEnabled(false);
        when(userProfileRepository.findById("user-1")).thenReturn(Optional.of(existing));
        when(userProfileRepository.save(any(UserProfile.class))).thenAnswer(inv -> inv.getArgument(0));

        UpdateProfileRequest request =
                new UpdateProfileRequest("Alice Updated", null, null, null, null, null, null);

        UserProfileResponse response = userProfileService.updateMe("user-1", request);

        assertThat(response.readReceiptsEnabled()).isFalse();
    }

    @Test
    void updateMe_notAuthenticated_throwsUnauthorizedAndNeverSaves() {
        UpdateProfileRequest request = new UpdateProfileRequest("X", null, null, null, null, null, null);

        assertThatThrownBy(() -> userProfileService.updateMe(null, request))
                .isInstanceOf(UnauthorizedException.class);

        verify(userProfileRepository, never()).save(any());
    }

    @Test
    void updateMe_profileNotFound_throwsResourceNotFound() {
        when(userProfileRepository.findById("user-1")).thenReturn(Optional.empty());
        UpdateProfileRequest request = new UpdateProfileRequest("X", null, null, null, null, null, null);

        assertThatThrownBy(() -> userProfileService.updateMe("user-1", request))
                .isInstanceOf(ResourceNotFoundException.class);

        verify(userProfileRepository, never()).save(any());
    }

    // ---- AC4: Profile validation atomicity ----

    @Test
    void updateMe_blankFullName_rejectedWithoutTouchRepository() {
        UpdateProfileRequest request = new UpdateProfileRequest("   ", "Valid bio", null, null, null, null, null);

        assertThatThrownBy(() -> userProfileService.updateMe("user-1", request))
                .isInstanceOf(BadRequestException.class);

        verifyNoInteractions(userProfileRepository);
    }

    @Test
    void updateMe_futureDob_rejectedWithoutPartialSave() {
        UpdateProfileRequest request = new UpdateProfileRequest(
                "Valid New Name", "Valid bio", LocalDate.of(2026, 11, 25), Gender.FEMALE, "HCM", "UIT", false);

        assertThatThrownBy(() -> userProfileService.updateMe("user-1", request))
                .isInstanceOf(BadRequestException.class);

        verifyNoInteractions(userProfileRepository);
    }

    @Test
    void updateMe_tooOldDob_orExcessiveLengths_rejectedWithoutSave() {
        assertThatThrownBy(() -> userProfileService.updateMe("user-1",
                new UpdateProfileRequest(null, null, LocalDate.of(1899, 12, 31), null, null, null, null)))
                .isInstanceOf(BadRequestException.class);
        assertThatThrownBy(() -> userProfileService.updateMe("user-1",
                new UpdateProfileRequest("A".repeat(101), null, null, null, null, null, null)))
                .isInstanceOf(BadRequestException.class);
        assertThatThrownBy(() -> userProfileService.updateMe("user-1",
                new UpdateProfileRequest(null, "B".repeat(501), null, null, null, null, null)))
                .isInstanceOf(BadRequestException.class);
        assertThatThrownBy(() -> userProfileService.updateMe("user-1",
                new UpdateProfileRequest(null, null, null, null, "L".repeat(121), null, null)))
                .isInstanceOf(BadRequestException.class);
        assertThatThrownBy(() -> userProfileService.updateMe("user-1",
                new UpdateProfileRequest(null, null, null, null, null, "W".repeat(151), null)))
                .isInstanceOf(BadRequestException.class);

        verifyNoInteractions(userProfileRepository);
    }

    // ---- AC2 & AC4: Avatar / Cover ownership verification ----

    @Test
    void updateAvatar_ownedAvatarUrl_updatesAvatarUrlAndBumpsUpdatedAt() {
        UserProfile existing = profile("user-1");
        Instant originalUpdatedAt = existing.getUpdatedAt();
        String url = "https://cdn.example.com/social-media/AVATAR/user-1/avatar.png";
        when(userProfileRepository.findById("user-1")).thenReturn(Optional.of(existing));
        when(userMediaClient.getByUrl(url)).thenReturn(ApiResponse.success(
                new UserMediaClient.MediaMetadata("m-1", "user-1", url, "image/png", "AVATAR")));
        when(userProfileRepository.save(any(UserProfile.class))).thenAnswer(inv -> inv.getArgument(0));

        UserProfileResponse response = userProfileService.updateAvatar("user-1", url);

        assertThat(response.avatarUrl()).isEqualTo(url);
        assertThat(response.updatedAt()).isAfter(originalUpdatedAt);
        assertThat(response.dob()).isEqualTo(LocalDate.of(1995, 5, 20));
    }

    @Test
    void updateAvatar_byMediaIdAndUrl_verifiesMatchAndUpdates() {
        UserProfile existing = profile("user-1");
        String url = "https://cdn.example.com/social-media/AVATAR/user-1/avatar.png";
        when(userProfileRepository.findById("user-1")).thenReturn(Optional.of(existing));
        when(userMediaClient.getById("m-1")).thenReturn(ApiResponse.success(
                new UserMediaClient.MediaMetadata("m-1", "user-1", url, "image/jpeg", "AVATAR")));
        when(userProfileRepository.save(any(UserProfile.class))).thenAnswer(inv -> inv.getArgument(0));

        UserProfileResponse response = userProfileService.updateAvatar("user-1", new MediaUrlRequest(url, "m-1"));

        assertThat(response.avatarUrl()).isEqualTo(url);
        verify(userMediaClient).getById("m-1");
    }

    @Test
    void updateAvatar_foreignMedia_throwsForbiddenAndNeverSaves() {
        UserProfile existing = profile("user-1");
        String url = "https://cdn.example.com/social-media/AVATAR/user-2/stolen.png";
        when(userProfileRepository.findById("user-1")).thenReturn(Optional.of(existing));
        when(userMediaClient.getByUrl(url)).thenReturn(ApiResponse.success(
                new UserMediaClient.MediaMetadata("m-2", "user-2", url, "image/png", "AVATAR")));

        assertThatThrownBy(() -> userProfileService.updateAvatar("user-1", url))
                .isInstanceOf(ForbiddenException.class);

        verify(userProfileRepository, never()).save(any());
        assertThat(existing.getAvatarUrl()).isEqualTo("https://cdn.example.com/AVATAR/user-1/old.png");
    }

    @Test
    void updateAvatar_unknownOrExternalUrl_throwsBadRequestAndNeverSaves() {
        UserProfile existing = profile("user-1");
        String externalUrl = "https://evil.example.com/avatar.png";
        when(userProfileRepository.findById("user-1")).thenReturn(Optional.of(existing));
        when(userMediaClient.getByUrl(externalUrl)).thenThrow(feignNotFound());

        assertThatThrownBy(() -> userProfileService.updateAvatar("user-1", externalUrl))
                .isInstanceOf(BadRequestException.class);

        verify(userProfileRepository, never()).save(any());
    }

    @Test
    void updateAvatar_wrongPurposeOrNonImageOrMismatchedUrl_rejectedAndNeverSaves() {
        UserProfile existing = profile("user-1");
        when(userProfileRepository.findById("user-1")).thenReturn(Optional.of(existing));

        String postUrl = "/api/media/m-post/content/media.png";
        when(userMediaClient.getByUrl(postUrl)).thenReturn(ApiResponse.success(
                new UserMediaClient.MediaMetadata("m-post", "user-1", postUrl, "image/png", "POST")));
        assertThatThrownBy(() -> userProfileService.updateAvatar("user-1", postUrl))
                .isInstanceOf(BadRequestException.class);

        String videoUrl = "https://cdn.example.com/AVATAR/user-1/clip.mp4";
        when(userMediaClient.getByUrl(videoUrl)).thenReturn(ApiResponse.success(
                new UserMediaClient.MediaMetadata("m-vid", "user-1", videoUrl, "video/mp4", "AVATAR")));
        assertThatThrownBy(() -> userProfileService.updateAvatar("user-1", videoUrl))
                .isInstanceOf(BadRequestException.class);

        when(userMediaClient.getById("m-1")).thenReturn(ApiResponse.success(
                new UserMediaClient.MediaMetadata("m-1", "user-1", "https://cdn.example.com/real.png", "image/png", "AVATAR")));
        assertThatThrownBy(() -> userProfileService.updateAvatar("user-1",
                new MediaUrlRequest("https://cdn.example.com/other.png", "m-1")))
                .isInstanceOf(BadRequestException.class);

        verify(userProfileRepository, never()).save(any());
    }

    @Test
    void updateAvatar_mediaServiceUnavailable_failsClosedAndNeverSaves() {
        UserProfile existing = profile("user-1");
        String url = "https://cdn.example.com/AVATAR/user-1/avatar.png";
        when(userProfileRepository.findById("user-1")).thenReturn(Optional.of(existing));
        when(userMediaClient.getByUrl(url)).thenThrow(new RuntimeException("connection refused"));

        assertThatThrownBy(() -> userProfileService.updateAvatar("user-1", url))
                .isInstanceOf(ServiceUnavailableException.class);

        verify(userProfileRepository, never()).save(any());
    }

    @Test
    void updateAvatar_invalidSchemeOrBlank_rejectedBeforeLookup() {
        assertThatThrownBy(() -> userProfileService.updateAvatar("user-1", "javascript:alert(1)"))
                .isInstanceOf(BadRequestException.class);
        assertThatThrownBy(() -> userProfileService.updateAvatar("user-1", new MediaUrlRequest(" ", " ")))
                .isInstanceOf(BadRequestException.class);
        verifyNoInteractions(userMediaClient);
        verify(userProfileRepository, never()).save(any());
    }

    @Test
    void updateAvatar_notAuthenticated_throwsUnauthorized() {
        assertThatThrownBy(() -> userProfileService.updateAvatar(null, "https://cdn.example.com/avatar.png"))
                .isInstanceOf(UnauthorizedException.class);

        verify(userProfileRepository, never()).save(any());
    }

    @Test
    void updateAvatar_profileNotFound_throwsResourceNotFound() {
        when(userProfileRepository.findById("user-1")).thenReturn(Optional.empty());

        assertThatThrownBy(() -> userProfileService.updateAvatar("user-1", "https://cdn.example.com/avatar.png"))
                .isInstanceOf(ResourceNotFoundException.class);
    }

    @Test
    void updateCover_ownedCoverMedia_updatesCoverUrlAndBumpsUpdatedAt() {
        UserProfile existing = profile("user-1");
        Instant originalUpdatedAt = existing.getUpdatedAt();
        String url = "https://cdn.example.com/social-media/COVER/user-1/cover.png";
        when(userProfileRepository.findById("user-1")).thenReturn(Optional.of(existing));
        when(userMediaClient.getByUrl(url)).thenReturn(ApiResponse.success(
                new UserMediaClient.MediaMetadata("m-cover", "user-1", url, "image/webp", "COVER")));
        when(userProfileRepository.save(any(UserProfile.class))).thenAnswer(inv -> inv.getArgument(0));

        UserProfileResponse response = userProfileService.updateCover("user-1", url);

        assertThat(response.coverUrl()).isEqualTo(url);
        assertThat(response.updatedAt()).isAfter(originalUpdatedAt);
    }

    @Test
    void updateCover_foreignOrAvatarPurposeMedia_rejectedAndNeverSaves() {
        UserProfile existing = profile("user-1");
        when(userProfileRepository.findById("user-1")).thenReturn(Optional.of(existing));

        String foreignUrl = "https://cdn.example.com/COVER/user-2/cover.png";
        when(userMediaClient.getByUrl(foreignUrl)).thenReturn(ApiResponse.success(
                new UserMediaClient.MediaMetadata("m-foreign", "user-2", foreignUrl, "image/png", "COVER")));
        assertThatThrownBy(() -> userProfileService.updateCover("user-1", foreignUrl))
                .isInstanceOf(ForbiddenException.class);

        String avatarUrl = "https://cdn.example.com/AVATAR/user-1/avatar.png";
        when(userMediaClient.getByUrl(avatarUrl)).thenReturn(ApiResponse.success(
                new UserMediaClient.MediaMetadata("m-av", "user-1", avatarUrl, "image/png", "AVATAR")));
        assertThatThrownBy(() -> userProfileService.updateCover("user-1", avatarUrl))
                .isInstanceOf(BadRequestException.class);

        verify(userProfileRepository, never()).save(any());
    }

    @Test
    void updateCover_notAuthenticated_throwsUnauthorized() {
        assertThatThrownBy(() -> userProfileService.updateCover(null, "https://cdn.example.com/cover.png"))
                .isInstanceOf(UnauthorizedException.class);

        verify(userProfileRepository, never()).save(any());
    }

    @Test
    void updateCover_profileNotFound_throwsResourceNotFound() {
        when(userProfileRepository.findById("user-1")).thenReturn(Optional.empty());

        assertThatThrownBy(() -> userProfileService.updateCover("user-1", "https://cdn.example.com/cover.png"))
                .isInstanceOf(ResourceNotFoundException.class);
    }

    @Test
    void updateMe_savedEntityCaptured_hasExpectedFullNameAndBio() {
        UserProfile existing = profile("user-1");
        when(userProfileRepository.findById("user-1")).thenReturn(Optional.of(existing));
        when(userProfileRepository.save(any(UserProfile.class))).thenAnswer(inv -> inv.getArgument(0));
        ArgumentCaptor<UserProfile> captor = ArgumentCaptor.forClass(UserProfile.class);

        userProfileService.updateMe(
                "user-1", new UpdateProfileRequest("Captured Name", null, null, null, null, null, null));

        verify(userProfileRepository).save(captor.capture());
        assertThat(captor.getValue().getFullName()).isEqualTo("Captured Name");
        assertThat(captor.getValue().getBio()).isEqualTo("Original bio");
    }

    @Test
    void search_matchingQuery_returnsPublicMappedPage() {
        Pageable pageable = PageRequest.of(0, 20);
        Page<UserProfile> page = new PageImpl<>(List.of(profile("user-1")), pageable, 1);
        when(userProfileRepository.findByFullNameContainingIgnoreCase("Alice", pageable)).thenReturn(page);

        Page<UserProfileResponse> result = userProfileService.search("Alice", pageable);

        assertThat(result.getContent()).hasSize(1);
        assertThat(result.getContent().get(0).fullName()).isEqualTo("Alice Original");
        assertThat(result.getContent().get(0).dob()).isNull();
        assertThat(result.getContent().get(0).readReceiptsEnabled()).isNull();
    }

    @Test
    void search_blankQuery_throwsBadRequestAndNeverQueriesRepository() {
        Pageable pageable = PageRequest.of(0, 20);

        assertThatThrownBy(() -> userProfileService.search("   ", "viewer", pageable))
                .isInstanceOf(BadRequestException.class);

        verify(userProfileRepository, never()).findByFullNameContainingIgnoreCase(any(), any());
        verify(userProfileRepository, never()).searchVisibleByFullName(any(), any(), any());
    }

    @Test
    void search_nullQuery_throwsBadRequest() {
        Pageable pageable = PageRequest.of(0, 20);

        assertThatThrownBy(() -> userProfileService.search(null, pageable))
                .isInstanceOf(BadRequestException.class);
    }
}
