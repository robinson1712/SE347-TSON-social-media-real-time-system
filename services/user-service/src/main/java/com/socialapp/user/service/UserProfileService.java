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
import com.socialapp.user.entity.Block;
import com.socialapp.user.entity.UserProfile;
import com.socialapp.user.repository.BlockRepository;
import com.socialapp.user.repository.UserProfileRepository;
import feign.FeignException;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

@Service
public class UserProfileService {

    private static final int MAX_FULL_NAME_LENGTH = 100;
    private static final int MAX_BIO_LENGTH = 500;
    private static final int MAX_LOCATION_LENGTH = 120;
    private static final int MAX_WORKPLACE_LENGTH = 150;
    private static final int MAX_MEDIA_URL_LENGTH = 1024;
    private static final LocalDate MIN_DOB = LocalDate.of(1900, 1, 1);

    private final UserProfileRepository userProfileRepository;
    private final BlockRepository blockRepository;
    private final UserMediaClient userMediaClient;
    private final Clock clock;

    @Autowired
    public UserProfileService(UserProfileRepository userProfileRepository,
                              BlockRepository blockRepository,
                              UserMediaClient userMediaClient) {
        this(userProfileRepository, blockRepository, userMediaClient, Clock.systemUTC());
    }

    UserProfileService(UserProfileRepository userProfileRepository,
                       BlockRepository blockRepository,
                       UserMediaClient userMediaClient,
                       Clock clock) {
        this.userProfileRepository = userProfileRepository;
        this.blockRepository = blockRepository;
        this.userMediaClient = userMediaClient;
        this.clock = clock;
    }

    public UserProfileResponse getProfile(String id) {
        return getProfile(id, null);
    }

    public UserProfileResponse getProfile(String id, String viewerId) {
        String viewer = blankToNull(viewerId);
        if (viewer != null && !id.equals(viewer) && blockRepository.existsEitherDirection(viewer, id)) {
            throw new ForbiddenException("This profile is not accessible due to block settings");
        }
        UserProfile profile = findOrThrow(id);
        return id.equals(viewer)
                ? UserProfileResponse.fromOwner(profile)
                : UserProfileResponse.fromPublic(profile);
    }

    public UserProfileResponse getMe(String currentUserId) {
        requireAuth(currentUserId);
        return UserProfileResponse.fromOwner(findOrThrow(currentUserId));
    }

    @Transactional
    public UserProfileResponse updateMe(String currentUserId, UpdateProfileRequest request) {
        requireAuth(currentUserId);
        validateUpdateRequest(request);
        UserProfile profile = findOrThrow(currentUserId);
        if (request.fullName() != null) {
            profile.setFullName(request.fullName().strip());
        }
        if (request.bio() != null) {
            profile.setBio(request.bio());
        }
        if (request.dob() != null) {
            profile.setDob(request.dob());
        }
        if (request.gender() != null) {
            profile.setGender(request.gender());
        }
        if (request.location() != null) {
            profile.setLocation(request.location());
        }
        if (request.workplace() != null) {
            profile.setWorkplace(request.workplace());
        }
        if (request.readReceiptsEnabled() != null) {
            profile.setReadReceiptsEnabled(request.readReceiptsEnabled());
        }
        profile.setUpdatedAt(Instant.now(clock));
        return UserProfileResponse.fromOwner(userProfileRepository.save(profile));
    }

    @Transactional
    public UserProfileResponse updateAvatar(String currentUserId, String mediaUrl) {
        return updateAvatar(currentUserId, new MediaUrlRequest(mediaUrl));
    }

    @Transactional
    public UserProfileResponse updateAvatar(String currentUserId, MediaUrlRequest request) {
        requireAuth(currentUserId);
        validateMediaRequest(request);
        UserProfile profile = findOrThrow(currentUserId);
        String verifiedUrl = verifyOwnedProfileMedia(currentUserId, request, "AVATAR");
        profile.setAvatarUrl(verifiedUrl);
        profile.setUpdatedAt(Instant.now(clock));
        return UserProfileResponse.fromOwner(userProfileRepository.save(profile));
    }

    @Transactional
    public UserProfileResponse updateCover(String currentUserId, String mediaUrl) {
        return updateCover(currentUserId, new MediaUrlRequest(mediaUrl));
    }

    @Transactional
    public UserProfileResponse updateCover(String currentUserId, MediaUrlRequest request) {
        requireAuth(currentUserId);
        validateMediaRequest(request);
        UserProfile profile = findOrThrow(currentUserId);
        String verifiedUrl = verifyOwnedProfileMedia(currentUserId, request, "COVER");
        profile.setCoverUrl(verifiedUrl);
        profile.setUpdatedAt(Instant.now(clock));
        return UserProfileResponse.fromOwner(userProfileRepository.save(profile));
    }

    public Page<UserProfileResponse> search(String query, Pageable pageable) {
        return search(query, null, pageable);
    }

    public Page<UserProfileResponse> search(String query, String viewerId, Pageable pageable) {
        if (query == null || query.isBlank()) {
            throw new BadRequestException("Search query must not be blank");
        }
        Page<UserProfile> page = userProfileRepository.findByFullNameContainingIgnoreCase(query.strip(), pageable);
        String viewer = blankToNull(viewerId);
        if (viewer == null) {
            return page.map(UserProfileResponse::fromPublic);
        }
        Set<String> blockedIds = new HashSet<>();
        for (Block block : blockRepository.findByBlockerIdOrBlockedId(viewer, viewer)) {
            blockedIds.add(block.getBlockerId().equals(viewer) ? block.getBlockedId() : block.getBlockerId());
        }
        if (blockedIds.isEmpty()) {
            return page.map(UserProfileResponse::fromPublic);
        }
        List<UserProfileResponse> visible = page.getContent().stream()
                .filter(profile -> !blockedIds.contains(profile.getId()))
                .map(UserProfileResponse::fromPublic)
                .toList();
        return new PageImpl<>(visible, page.getPageable(), visible.size());
    }

    private void validateUpdateRequest(UpdateProfileRequest request) {
        if (request == null) {
            throw new BadRequestException("Profile update payload is required");
        }
        if (request.fullName() != null) {
            String stripped = request.fullName().strip();
            if (stripped.isEmpty()) {
                throw new BadRequestException("Full name must not be blank");
            }
            if (stripped.length() > MAX_FULL_NAME_LENGTH) {
                throw new BadRequestException("Full name must be at most " + MAX_FULL_NAME_LENGTH + " characters");
            }
            if (containsControlChars(stripped)) {
                throw new BadRequestException("Full name contains invalid control characters");
            }
        }
        if (request.bio() != null && request.bio().length() > MAX_BIO_LENGTH) {
            throw new BadRequestException("Bio must be at most " + MAX_BIO_LENGTH + " characters");
        }
        if (request.location() != null) {
            if (request.location().length() > MAX_LOCATION_LENGTH) {
                throw new BadRequestException("Location must be at most " + MAX_LOCATION_LENGTH + " characters");
            }
            if (containsControlChars(request.location())) {
                throw new BadRequestException("Location contains invalid control characters");
            }
        }
        if (request.workplace() != null) {
            if (request.workplace().length() > MAX_WORKPLACE_LENGTH) {
                throw new BadRequestException("Workplace must be at most " + MAX_WORKPLACE_LENGTH + " characters");
            }
            if (containsControlChars(request.workplace())) {
                throw new BadRequestException("Workplace contains invalid control characters");
            }
        }
        if (request.dob() != null) {
            LocalDate today = LocalDate.now(clock);
            if (request.dob().isAfter(today)) {
                throw new BadRequestException("Date of birth cannot be in the future");
            }
            if (request.dob().isBefore(MIN_DOB)) {
                throw new BadRequestException("Date of birth is out of valid range");
            }
        }
    }

    private void validateMediaRequest(MediaUrlRequest request) {
        if (request == null) {
            throw new BadRequestException("Media payload is required");
        }
        String mediaUrl = blankToNull(request.mediaUrl());
        String mediaId = blankToNull(request.mediaId());
        if (mediaUrl == null && mediaId == null) {
            throw new BadRequestException("mediaUrl or mediaId is required");
        }
        if (mediaUrl != null) {
            if (mediaUrl.length() > MAX_MEDIA_URL_LENGTH || hasWhitespaceOrControl(mediaUrl)) {
                throw new BadRequestException("Invalid media URL");
            }
            String lower = mediaUrl.toLowerCase(Locale.ROOT);
            if (!(lower.startsWith("http://") || lower.startsWith("https://") || mediaUrl.startsWith("/api/media/"))) {
                throw new BadRequestException("Unsupported media URL scheme");
            }
        }
    }

    private String verifyOwnedProfileMedia(String currentUserId, MediaUrlRequest request, String expectedPurpose) {
        String mediaUrl = blankToNull(request.mediaUrl());
        String mediaId = blankToNull(request.mediaId());
        ApiResponse<UserMediaClient.MediaMetadata> response;
        try {
            response = mediaId != null
                    ? userMediaClient.getById(mediaId)
                    : userMediaClient.getByUrl(mediaUrl);
        } catch (RuntimeException failure) {
            FeignException feign = findFeignCause(failure);
            if (feign != null) {
                if (feign.status() == 404) {
                    throw new BadRequestException("Media file not found or not uploaded through media-service");
                }
                if (feign.status() == 400) {
                    throw new BadRequestException("Invalid media reference");
                }
                if (feign.status() == 403) {
                    throw new ForbiddenException("Media does not belong to the current account");
                }
            }
            throw new ServiceUnavailableException("Unable to verify media ownership");
        }
        if (response == null || !response.success() || response.data() == null) {
            throw new BadRequestException("Media file not found");
        }
        UserMediaClient.MediaMetadata media = response.data();
        if (media.ownerId() == null || !currentUserId.equals(media.ownerId())) {
            throw new ForbiddenException("Media does not belong to the current account");
        }
        if (media.url() == null || media.url().isBlank()) {
            throw new BadRequestException("Media record has no valid URL");
        }
        if (mediaUrl != null && !mediaUrl.equals(media.url())) {
            throw new BadRequestException("Media URL does not match the specified media ID");
        }
        if (media.contentType() == null || !media.contentType().toLowerCase(Locale.ROOT).startsWith("image/")) {
            throw new BadRequestException("Profile media must be an image");
        }
        if (media.purpose() == null || !expectedPurpose.equalsIgnoreCase(media.purpose())) {
            throw new BadRequestException("Media must be uploaded for " + expectedPurpose);
        }
        return media.url();
    }

    private static FeignException findFeignCause(Throwable failure) {
        for (Throwable cause = failure; cause != null; cause = cause.getCause()) {
            if (cause instanceof FeignException feign) {
                return feign;
            }
        }
        return null;
    }

    private static boolean containsControlChars(String value) {
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            if (Character.isISOControl(c)) {
                return true;
            }
        }
        return false;
    }

    private static boolean hasWhitespaceOrControl(String value) {
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            if (Character.isWhitespace(c) || Character.isISOControl(c)) {
                return true;
            }
        }
        return false;
    }

    private static String blankToNull(String value) {
        if (value == null) {
            return null;
        }
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    private UserProfile findOrThrow(String id) {
        return userProfileRepository.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("User profile not found: " + id));
    }

    private void requireAuth(String currentUserId) {
        if (currentUserId == null || currentUserId.isBlank()) {
            throw new UnauthorizedException("Not authenticated");
        }
    }
}
