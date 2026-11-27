package com.socialapp.media.integration;

import com.socialapp.common.exception.GlobalExceptionHandler;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.common.security.HeaderAuthFilter;
import com.socialapp.media.controller.MediaController;
import com.socialapp.media.entity.MediaFile;
import com.socialapp.media.entity.MediaPurpose;
import com.socialapp.media.privatecontent.PostMediaAccessClient;
import com.socialapp.media.repository.MediaFileRepository;
import com.socialapp.media.service.MediaService;
import com.socialapp.media.storage.ObjectStorageClient;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.io.ByteArrayInputStream;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

import static org.hamcrest.Matchers.containsString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * PB-30 (Issue #74) AC4: Direct HTTP media-content privacy check via {@link MediaController} +
 * {@link HeaderAuthFilter} + {@link MediaService}. Guest, Stranger, Follow-only, and Blocked are
 * denied with 404 (no bytes read, no existence leak); Friend and Author receive 200 with
 * private/no-store cache headers, and revocation takes effect immediately on the next request.
 */
class Pb30MediaPrivacyAcceptanceTest {

    private static final String MEDIA_ID = "media-rev-pb30";
    private static final String MEDIA_URL = "/api/media/" + MEDIA_ID + "/content/media.jpg";
    private static final String AUTHOR = "user-author";
    private static final String FRIEND = "user-friend";
    private static final String FOLLOW_ONLY = "user-follower";
    private static final String STRANGER = "user-stranger";
    private static final String BLOCKED = "user-blocked";
    private static final byte[] IMAGE_BYTES = new byte[]{10, 20, 30, 40};

    private ObjectStorageClient storage;
    private MediaFileRepository repository;
    private PostMediaAccessClient postAccess;
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        storage = mock(ObjectStorageClient.class);
        repository = mock(MediaFileRepository.class);
        postAccess = mock(PostMediaAccessClient.class);

        MediaService service = new MediaService(storage, repository, postAccess);
        ReflectionTestUtils.setField(service, "bucket", "public-bucket");
        ReflectionTestUtils.setField(service, "privateBucket", "post-private");
        ReflectionTestUtils.setField(service, "publicEndpoint", "http://storage.test");

        MediaFile file = MediaFile.builder()
                .id(MEDIA_ID)
                .ownerId(AUTHOR)
                .storageBucket("post-private")
                .objectKey("POST/neutral-key")
                .url(MEDIA_URL)
                .contentType("image/jpeg")
                .purpose(MediaPurpose.POST)
                .sizeBytes(IMAGE_BYTES.length)
                .createdAt(Instant.parse("2026-11-26T10:00:00Z"))
                .build();
        when(repository.findById(MEDIA_ID)).thenReturn(Optional.of(file));

        when(postAccess.canRead(MEDIA_URL, AUTHOR, "")).thenReturn(false);
        when(postAccess.canRead(MEDIA_URL, AUTHOR, STRANGER)).thenReturn(false);
        when(postAccess.canRead(MEDIA_URL, AUTHOR, FOLLOW_ONLY)).thenReturn(false);
        when(postAccess.canRead(MEDIA_URL, AUTHOR, BLOCKED)).thenReturn(false);
        when(postAccess.canRead(MEDIA_URL, AUTHOR, FRIEND)).thenReturn(true);

        mvc = MockMvcBuilders.standaloneSetup(new MediaController(service))
                .setControllerAdvice(new GlobalExceptionHandler())
                .addFilters(new HeaderAuthFilter())
                .build();
    }

    @AfterEach
    void tearDown() {
        CurrentUserContext.clearForTests();
    }

    @Test
    void ac4_mediaContentDeniesUnauthorizedActorsAndRevokesImmediatelyAfterUnfriendOrBlock() throws Exception {
        // Guest (no header) -> 404, storage never read.
        mvc.perform(get(MEDIA_URL)).andExpect(status().isNotFound());

        // Stranger, Follow-only, Blocked -> 404, storage never read.
        for (String denied : List.of(STRANGER, FOLLOW_ONLY, BLOCKED)) {
            mvc.perform(get(MEDIA_URL).header("X-User-Id", denied).header("X-User-Roles", "USER"))
                    .andExpect(status().isNotFound());
        }
        verify(storage, never()).getObject("post-private", "POST/neutral-key");

        // Friend & Author -> 200 OK with strict non-cacheable headers and real bytes.
        when(storage.getObject("post-private", "POST/neutral-key"))
                .thenAnswer(inv -> new ByteArrayInputStream(IMAGE_BYTES));
        for (String allowed : List.of(FRIEND, AUTHOR)) {
            mvc.perform(get(MEDIA_URL).header("X-User-Id", allowed).header("X-User-Roles", "USER"))
                    .andExpect(status().isOk())
                    .andExpect(header().string("Cache-Control", containsString("private")))
                    .andExpect(header().string("Cache-Control", containsString("no-store")))
                    .andExpect(header().string("Vary", "Authorization"))
                    .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                    .andExpect(content().bytes(IMAGE_BYTES));
        }

        // Revocation (unfriend / Block) takes effect immediately on the same URL.
        when(postAccess.canRead(MEDIA_URL, AUTHOR, FRIEND)).thenReturn(false);
        mvc.perform(get(MEDIA_URL).header("X-User-Id", FRIEND).header("X-User-Roles", "USER"))
                .andExpect(status().isNotFound());
    }
}
