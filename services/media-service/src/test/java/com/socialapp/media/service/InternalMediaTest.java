package com.socialapp.media.service;

import com.socialapp.common.exception.BadRequestException;
import com.socialapp.common.exception.ResourceNotFoundException;
import com.socialapp.media.controller.InternalMediaController;
import com.socialapp.media.entity.MediaFile;
import com.socialapp.media.entity.MediaPurpose;
import com.socialapp.media.privatecontent.PostMediaAccessClient;
import com.socialapp.media.repository.MediaFileRepository;
import com.socialapp.media.storage.ObjectStorageClient;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class InternalMediaTest {

    private MediaFileRepository repository;
    private MediaService service;
    private InternalMediaController controller;

    @BeforeEach
    void setUp() {
        repository = mock(MediaFileRepository.class);
        service = new MediaService(mock(ObjectStorageClient.class), repository, mock(PostMediaAccessClient.class));
        controller = new InternalMediaController(service);
    }

    @Test
    void findInternalByUrl_returnsOwnerAndPurposeForAvatarLookup() {
        String url = "https://cdn.example.test/social-media/AVATAR/user-1/abc-avatar.png";
        MediaFile file = MediaFile.builder()
                .id("media-1")
                .ownerId("user-1")
                .objectKey("AVATAR/user-1/abc-avatar.png")
                .url(url)
                .contentType("image/png")
                .purpose(MediaPurpose.AVATAR)
                .sizeBytes(1024)
                .createdAt(Instant.now())
                .build();
        when(repository.findByUrl(url)).thenReturn(Optional.of(file));

        var response = controller.getByUrl("  " + url + "  ");

        assertThat(response.getBody()).isNotNull();
        assertThat(response.getBody().success()).isTrue();
        assertThat(response.getBody().data().id()).isEqualTo("media-1");
        assertThat(response.getBody().data().ownerId()).isEqualTo("user-1");
        assertThat(response.getBody().data().purpose()).isEqualTo(MediaPurpose.AVATAR);
        assertThat(response.getBody().data().contentType()).isEqualTo("image/png");
    }

    @Test
    void findInternalByUrl_rejectsBlankOrMissingUrl() {
        assertThatThrownBy(() -> service.findInternalByUrl("   "))
                .isInstanceOf(BadRequestException.class);
        when(repository.findByUrl("https://cdn.example.test/missing.png")).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.findInternalByUrl("https://cdn.example.test/missing.png"))
                .isInstanceOf(ResourceNotFoundException.class);
    }
}
