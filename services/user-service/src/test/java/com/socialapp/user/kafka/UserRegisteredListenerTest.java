package com.socialapp.user.kafka;

import com.socialapp.common.event.UserRegisteredEvent;
import com.socialapp.user.entity.Gender;
import com.socialapp.user.entity.UserProfile;
import com.socialapp.user.repository.UserProfileRepository;
import com.socialapp.user.service.UserProfileService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.time.Instant;
import java.time.LocalDate;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Unit tests for UserRegisteredListener — invokes the @KafkaListener method
 * directly (no embedded/real Kafka broker needed) against a mocked repository.
 */
@ExtendWith(MockitoExtension.class)
class UserRegisteredListenerTest {

    @Mock
    private UserProfileRepository userProfileRepository;

    private UserRegisteredListener listener;

    @org.junit.jupiter.api.BeforeEach
    void setUp() {
        listener = new UserRegisteredListener(userProfileRepository);
    }

    @Test
    void onUserRegistered_newUser_createsProfileWithFullName() {
        UserRegisteredEvent event = new UserRegisteredEvent("user-1", "alice@social.app", "Alice Wonderland", null, null, Instant.now());
        when(userProfileRepository.findById("user-1")).thenReturn(Optional.empty());
        when(userProfileRepository.saveAndFlush(any(UserProfile.class))).thenAnswer(inv -> inv.getArgument(0));

        listener.onUserRegistered(event);

        ArgumentCaptor<UserProfile> captor = ArgumentCaptor.forClass(UserProfile.class);
        verify(userProfileRepository).saveAndFlush(captor.capture());
        assertThat(captor.getValue().getId()).isEqualTo("user-1");
        assertThat(captor.getValue().getFullName()).isEqualTo("Alice Wonderland");
        assertThat(captor.getValue().getCreatedAt()).isNotNull();
        assertThat(captor.getValue().getUpdatedAt()).isNotNull();
    }

    @Test
    void onUserRegistered_profileAlreadyExists_skipsIdempotently() {
        UserRegisteredEvent event = new UserRegisteredEvent("user-1", "alice@social.app", "Alice Wonderland", null, null, Instant.now());
        UserProfile existing = UserProfile.builder().id("user-1").fullName("Alice Edited").bio("hello").build();
        when(userProfileRepository.findById("user-1")).thenReturn(Optional.of(existing));

        listener.onUserRegistered(event);

        verify(userProfileRepository, never()).save(any());
        verify(userProfileRepository, never()).saveAndFlush(any());
    }

    @Test
    void onUserRegistered_lazilyProvisionedPlaceholder_enrichesWithRegistrationDetails() {
        LocalDate dob = LocalDate.of(1998, 5, 20);
        UserRegisteredEvent event = new UserRegisteredEvent(
                "user-1", "alice@social.app", "Alice Wonderland", "FEMALE", dob, Instant.now());
        UserProfile placeholder = UserProfile.builder()
                .id("user-1")
                .fullName(UserProfileService.DEFAULT_PROVISIONED_NAME)
                .build();
        when(userProfileRepository.findById("user-1")).thenReturn(Optional.of(placeholder));
        when(userProfileRepository.save(any(UserProfile.class))).thenAnswer(inv -> inv.getArgument(0));

        listener.onUserRegistered(event);

        verify(userProfileRepository).save(placeholder);
        assertThat(placeholder.getFullName()).isEqualTo("Alice Wonderland");
        assertThat(placeholder.getGender()).isEqualTo(Gender.FEMALE);
        assertThat(placeholder.getDob()).isEqualTo(dob);
    }

    @Test
    void onUserRegistered_withGenderAndDob_setsBothOnProfile() {
        LocalDate dob = LocalDate.of(1998, 5, 20);
        UserRegisteredEvent event = new UserRegisteredEvent(
                "user-1", "alice@social.app", "Alice Wonderland", "FEMALE", dob, Instant.now());
        when(userProfileRepository.findById("user-1")).thenReturn(Optional.empty());
        when(userProfileRepository.saveAndFlush(any(UserProfile.class))).thenAnswer(inv -> inv.getArgument(0));

        listener.onUserRegistered(event);

        ArgumentCaptor<UserProfile> captor = ArgumentCaptor.forClass(UserProfile.class);
        verify(userProfileRepository).saveAndFlush(captor.capture());
        assertThat(captor.getValue().getGender()).isEqualTo(Gender.FEMALE);
        assertThat(captor.getValue().getDob()).isEqualTo(dob);
    }

    @Test
    void onUserRegistered_lowercaseGender_isParsedCaseInsensitively() {
        UserRegisteredEvent event = new UserRegisteredEvent(
                "user-1", "alice@social.app", "Alice Wonderland", "male", null, Instant.now());
        when(userProfileRepository.findById("user-1")).thenReturn(Optional.empty());
        when(userProfileRepository.saveAndFlush(any(UserProfile.class))).thenAnswer(inv -> inv.getArgument(0));

        listener.onUserRegistered(event);

        ArgumentCaptor<UserProfile> captor = ArgumentCaptor.forClass(UserProfile.class);
        verify(userProfileRepository).saveAndFlush(captor.capture());
        assertThat(captor.getValue().getGender()).isEqualTo(Gender.MALE);
    }

    @Test
    void onUserRegistered_unrecognizedGender_isIgnoredRatherThanFailing() {
        UserRegisteredEvent event = new UserRegisteredEvent(
                "user-1", "alice@social.app", "Alice Wonderland", "NOT_A_GENDER", null, Instant.now());
        when(userProfileRepository.findById("user-1")).thenReturn(Optional.empty());
        when(userProfileRepository.saveAndFlush(any(UserProfile.class))).thenAnswer(inv -> inv.getArgument(0));

        listener.onUserRegistered(event);

        ArgumentCaptor<UserProfile> captor = ArgumentCaptor.forClass(UserProfile.class);
        verify(userProfileRepository).saveAndFlush(captor.capture());
        assertThat(captor.getValue().getGender()).isNull();
    }
}
