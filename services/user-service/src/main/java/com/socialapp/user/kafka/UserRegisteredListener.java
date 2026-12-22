package com.socialapp.user.kafka;

import com.socialapp.common.event.KafkaTopics;
import com.socialapp.common.event.UserRegisteredEvent;
import com.socialapp.user.entity.Gender;
import com.socialapp.user.entity.UserProfile;
import com.socialapp.user.repository.UserProfileRepository;
import com.socialapp.user.service.UserProfileService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.util.Optional;

@Component
@RequiredArgsConstructor
@Slf4j
public class UserRegisteredListener {

    private final UserProfileRepository userProfileRepository;

    @KafkaListener(topics = KafkaTopics.USER_REGISTERED, groupId = "${spring.kafka.consumer.group-id}")
    public void onUserRegistered(UserRegisteredEvent event) {
        Optional<UserProfile> existingOpt = userProfileRepository.findById(event.userId());
        if (existingOpt.isPresent()) {
            enrichIfProvisionedPlaceholder(existingOpt.get(), event);
            return;
        }
        Instant now = Instant.now();
        UserProfile profile = UserProfile.builder()
                .id(event.userId())
                .fullName(event.fullName() != null && !event.fullName().isBlank()
                        ? event.fullName()
                        : UserProfileService.deriveFallbackName(event.email()))
                .gender(parseGender(event.gender()))
                .dob(event.dob())
                .createdAt(now)
                .updatedAt(now)
                .build();
        try {
            userProfileRepository.saveAndFlush(profile);
            log.info("Created UserProfile for id={}", event.userId());
        } catch (DataIntegrityViolationException concurrentInsert) {
            userProfileRepository.findById(event.userId())
                    .ifPresent(existing -> enrichIfProvisionedPlaceholder(existing, event));
        }
    }

    private void enrichIfProvisionedPlaceholder(UserProfile existing, UserRegisteredEvent event) {
        if (!isProvisionedPlaceholder(existing, event)) {
            log.info("UserProfile already exists for id={}, skipping (idempotent redelivery)", event.userId());
            return;
        }
        boolean changed = false;
        if (event.fullName() != null && !event.fullName().isBlank()
                && !event.fullName().equals(existing.getFullName())) {
            existing.setFullName(event.fullName());
            changed = true;
        }
        Gender parsedGender = parseGender(event.gender());
        if (parsedGender != null && existing.getGender() == null) {
            existing.setGender(parsedGender);
            changed = true;
        }
        if (event.dob() != null && existing.getDob() == null) {
            existing.setDob(event.dob());
            changed = true;
        }
        if (changed) {
            existing.setUpdatedAt(Instant.now());
            userProfileRepository.save(existing);
            log.info("Enriched lazily provisioned UserProfile for id={}", event.userId());
        }
    }

    private boolean isProvisionedPlaceholder(UserProfile profile, UserRegisteredEvent event) {
        if (profile.getBio() != null || profile.getAvatarUrl() != null || profile.getCoverUrl() != null
                || profile.getLocation() != null || profile.getWorkplace() != null
                || profile.getGender() != null || profile.getDob() != null) {
            return false;
        }
        String currentName = profile.getFullName();
        return UserProfileService.DEFAULT_PROVISIONED_NAME.equals(currentName)
                || UserProfileService.deriveFallbackName(event.email()).equals(currentName);
    }

    private Gender parseGender(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            return Gender.valueOf(raw.trim().toUpperCase());
        } catch (IllegalArgumentException e) {
            log.warn("Ignoring unrecognized gender value at registration: {}", raw);
            return null;
        }
    }
}
