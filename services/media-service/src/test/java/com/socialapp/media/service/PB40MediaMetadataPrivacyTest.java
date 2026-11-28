package com.socialapp.media.service;

import com.socialapp.common.exception.UnauthorizedException;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.media.entity.MediaFile;
import com.socialapp.media.entity.MediaPurpose;
import com.socialapp.media.privatecontent.PostMediaAccessClient;
import com.socialapp.media.repository.MediaFileRepository;
import com.socialapp.media.storage.ObjectStorageClient;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * PB-40 (PB40-03): GET /api/media/{id} without a viewer used to return full metadata,
 * ownerId included, to anyone reaching media-service directly. Internal callers now use
 * /internal/media/{id}; the public read needs a viewer and only the owner sees ownerId.
 */
class PB40MediaMetadataPrivacyTest {

    private final MediaFileRepository repository = mock(MediaFileRepository.class);
    private MediaService service;

    @BeforeEach
    void setUp() {
        service = new MediaService(mock(ObjectStorageClient.class), repository, mock(PostMediaAccessClient.class));
        ReflectionTestUtils.setField(service, "bucket", "public-bucket");
        ReflectionTestUtils.setField(service, "privateBucket", "post-private");
        ReflectionTestUtils.setField(service, "publicEndpoint", "http://storage.test");
        when(repository.findById("chat-1")).thenReturn(Optional.of(MediaFile.builder()
                .id("chat-1").ownerId("alice").purpose(MediaPurpose.CHAT)
                .url("http://storage.test/public-bucket/CHAT/alice/x.png").contentType("image/png").sizeBytes(3)
                .build()));
    }

    @AfterEach
    void tearDown() {
        CurrentUserContext.clearForTests();
    }

    @Test
    void publicReadWithoutViewerIsRefused() {
        assertThatThrownBy(() -> service.get("chat-1")).isInstanceOf(UnauthorizedException.class);
    }

    @Test
    void otherViewersNeverLearnTheUploader() {
        CurrentUserContext.setForTests("mallory", List.of("USER"));

        assertThat(service.get("chat-1").ownerId()).isNull();
    }

    @Test
    void ownerAndInternalCallersKeepOwnerId() {
        CurrentUserContext.setForTests("alice", List.of("USER"));
        assertThat(service.get("chat-1").ownerId()).isEqualTo("alice");

        CurrentUserContext.clearForTests();
        assertThat(service.getInternal("chat-1").ownerId()).isEqualTo("alice");
    }
}
