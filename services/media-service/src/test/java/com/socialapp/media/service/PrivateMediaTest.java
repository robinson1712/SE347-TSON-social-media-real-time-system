package com.socialapp.media.service;
import com.socialapp.media.storage.*;
import com.socialapp.media.repository.MediaFileRepository;
import com.socialapp.media.entity.*;
import com.socialapp.media.privatecontent.PostMediaAccessClient;
import com.socialapp.media.controller.MediaController;
import com.socialapp.common.security.CurrentUserContext;
import org.junit.jupiter.api.*;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.util.ReflectionTestUtils;
import java.io.ByteArrayInputStream;
import java.util.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
class PrivateMediaTest {
    ObjectStorageClient storage;MediaFileRepository repository;PostMediaAccessClient access;MediaService service;
    @BeforeEach void setup(){
        storage=mock(ObjectStorageClient.class);repository=mock(MediaFileRepository.class);access=mock(PostMediaAccessClient.class);
        service=new MediaService(storage,repository,access);
        ReflectionTestUtils.setField(service,"bucket","public-bucket");
        ReflectionTestUtils.setField(service,"privateBucket","post-private");
        ReflectionTestUtils.setField(service,"publicEndpoint","http://storage.test");
    }
    @AfterEach void cleanup(){CurrentUserContext.clearForTests();}
    MediaFile file(){return MediaFile.builder().id("media-1").ownerId("alice").purpose(MediaPurpose.POST)
        .url("/api/media/media-1/content/image.png").storageBucket("post-private").objectKey("POST/key").contentType("image/png").sizeBytes(3).build();}
    @Test void postUploadUsesPrivateBucketAndDoesNotExposeStorageUrl() throws Exception {
        when(repository.save(any())).thenAnswer(i->i.getArgument(0));
        var response=service.upload("alice",new MockMultipartFile("file","image.png","image/png",ImageMetadataStripperTest.png(false)),"POST");
        assertThat(response.url()).startsWith("/api/media/").endsWith("/content/media.png").doesNotContain("storage.test","alice");
        var captured=org.mockito.ArgumentCaptor.forClass(MediaFile.class);verify(repository).save(captured.capture());
        assertThat(captured.getValue().getStorageBucket()).isEqualTo("post-private");
    }
    @Test void postMediaNamesAndBytesDoNotRevealTheUploader() throws Exception {
        when(repository.save(any())).thenAnswer(i->i.getArgument(0));
        byte[] original=ImageMetadataStripperTest.png(true);
        var stored=new java.util.concurrent.atomic.AtomicReference<byte[]>();
        doAnswer(i->{stored.set(((java.io.InputStream)i.getArgument(2)).readAllBytes());return null;})
            .when(storage).putObject(anyString(),anyString(),any(),anyLong(),anyString());
        var response=service.upload("alice-review",new MockMultipartFile("file","Nguyen_Van_A_review.png","image/png",original),"POST");

        var key=org.mockito.ArgumentCaptor.forClass(String.class);var size=org.mockito.ArgumentCaptor.forClass(Long.class);
        verify(storage).putObject(eq("post-private"),key.capture(),any(),size.capture(),eq("image/png"));
        var saved=org.mockito.ArgumentCaptor.forClass(MediaFile.class);verify(repository).save(saved.capture());
        assertThat(response.url()).matches("/api/media/[0-9a-f-]{36}/content/media\\.png");
        assertThat(key.getValue()).matches("POST/[0-9a-f-]{36}").doesNotContain("alice","Nguyen");
        assertThat(new String(stored.get(),java.nio.charset.StandardCharsets.ISO_8859_1)).doesNotContain("Nguyen Van A","tEXt");
        assertThat(stored.get().length).isLessThan(original.length);
        assertThat(size.getValue()).isEqualTo(stored.get().length);
        assertThat(saved.getValue().getSizeBytes()).isEqualTo(stored.get().length);
        assertThat(javax.imageio.ImageIO.read(new ByteArrayInputStream(stored.get()))).isNotNull();
    }
    @Test void postImageWhoseBytesDoNotMatchTheDeclaredTypeIsRejected() {
        assertThatThrownBy(()->service.upload("alice",new MockMultipartFile("file","x.png","image/png","<script>".getBytes()),"POST"))
            .isInstanceOf(com.socialapp.common.exception.BadRequestException.class);
        verifyNoInteractions(storage,repository);
    }
    @Test void rejectsUnconfiguredPrivateBucketInsteadOfFallingBackToPublic() {
        ReflectionTestUtils.setField(service,"privateBucket","");
        assertThatThrownBy(()->service.upload("alice",new MockMultipartFile("file","x.png","image/png",new byte[]{1}),"POST"))
            .isInstanceOf(com.socialapp.common.exception.ApiException.class);
        verifyNoInteractions(storage,repository);
    }
    @Test void guestIsCheckedByPostServiceAndOnlyGetsWhatItGrants() throws Exception {
        var file=file();when(repository.findById("media-1")).thenReturn(Optional.of(file));
        when(storage.getObject("post-private","POST/key")).thenAnswer(i->new ByteArrayInputStream(new byte[]{7}));
        when(access.canRead(file.getUrl(),"alice","")).thenReturn(true,false);
        assertThat(service.content("media-1",null).stream().readAllBytes()).containsExactly(7);
        assertThatThrownBy(()->service.content("media-1","  ")).isInstanceOf(com.socialapp.common.exception.ResourceNotFoundException.class);
        verify(access,times(2)).canRead(file.getUrl(),"alice","");
    }
    @Test void guestNeverGetsTheOwnerShortcut() {
        var file=file();file.setOwnerId("");when(repository.findById("media-1")).thenReturn(Optional.of(file));
        assertThatThrownBy(()->service.content("media-1","")).isInstanceOf(com.socialapp.common.exception.ResourceNotFoundException.class);
        verify(access).canRead(file.getUrl(),"","");
        verifyNoInteractions(storage);
    }
    @Test void deniesStrangerAnonymousAndReusedUrlWithoutReadingBytes() throws Exception {
        when(repository.findById("media-1")).thenReturn(Optional.of(file()));
        assertThatThrownBy(()->service.content("media-1","bob")).isInstanceOf(com.socialapp.common.exception.ResourceNotFoundException.class);
        assertThatThrownBy(()->service.content("media-1",null)).isInstanceOf(com.socialapp.common.exception.ResourceNotFoundException.class);
        verifyNoInteractions(storage);
    }
    @Test void authorizedFriendReadsButSameUrlStopsWorkingWhenPostAccessChanges() throws Exception {
        var file=file();when(repository.findById(file.getId())).thenReturn(Optional.of(file));
        when(access.canRead(file.getUrl(),"alice","friend")).thenReturn(true,false);
        when(storage.getObject("post-private","POST/key")).thenReturn(new ByteArrayInputStream(new byte[]{1,2,3}));
        assertThat(service.content(file.getId(),"friend").stream().readAllBytes()).containsExactly(1,2,3);
        assertThatThrownBy(()->service.content(file.getId(),"friend")).isInstanceOf(com.socialapp.common.exception.ResourceNotFoundException.class);
    }
    @Test void ownerCanPreviewBeforePostAndResponsesAreNeverCacheable() throws Exception {
        when(repository.findById("media-1")).thenReturn(Optional.of(file()));
        when(storage.getObject("post-private","POST/key")).thenAnswer(i->new ByteArrayInputStream(new byte[]{1,2,3}));
        CurrentUserContext.setForTests("alice",List.of("USER"));
        var response=new MediaController(service).content("media-1");
        assertThat(response.getHeaders().getCacheControl()).contains("no-store","private");
        assertThat(response.getHeaders().getFirst("Vary")).isEqualTo("Authorization");
        assertThat(response.getBody().getInputStream().readAllBytes()).containsExactly(1,2,3);
        verifyNoInteractions(access);
    }
    @Test void failsClosedWhenPostServiceCannotVerifyCurrentRights() {
        when(repository.findById("media-1")).thenReturn(Optional.of(file()));
        when(access.canRead(anyString(),anyString(),anyString())).thenThrow(new IllegalStateException("down"));
        assertThatThrownBy(()->service.content("media-1","friend")).isInstanceOf(com.socialapp.common.exception.ApiException.class);
        verifyNoInteractions(storage);
    }
    @Test void internalMetadataRemainsUsableWithoutGrantingByteAccess() {
        when(repository.findById("media-1")).thenReturn(Optional.of(file()));
        assertThat(service.getInternal("media-1").url()).startsWith("/api/media/");
        assertThatThrownBy(()->service.content("media-1",null)).isInstanceOf(com.socialapp.common.exception.ResourceNotFoundException.class);
        CurrentUserContext.setForTests("stranger",List.of("USER"));
        assertThatThrownBy(()->service.get("media-1")).isInstanceOf(com.socialapp.common.exception.ResourceNotFoundException.class);
        verifyNoInteractions(storage);
    }
    @Test void metadataHidesTheAuthorFromAuthorizedViewersButNotFromOwnerOrInternalCallers() throws Exception {
        var file=file();when(repository.findById("media-1")).thenReturn(Optional.of(file));
        when(access.canRead(file.getUrl(),"alice","friend")).thenReturn(true);
        CurrentUserContext.setForTests("friend",List.of("USER"));
        var seenByFriend=service.get("media-1");
        assertThat(seenByFriend.ownerId()).isNull();
        assertThat(seenByFriend.url()).isEqualTo(file.getUrl());
        assertThat(seenByFriend.contentType()).isEqualTo("image/png");
        CurrentUserContext.setForTests("alice",List.of("USER"));
        assertThat(service.get("media-1").ownerId()).isEqualTo("alice");
        CurrentUserContext.clearForTests();
        assertThat(service.getInternal("media-1").ownerId()).isEqualTo("alice");
        // Read rights on the image itself are unchanged.
        when(storage.getObject("post-private","POST/key")).thenAnswer(i->new ByteArrayInputStream(new byte[]{1,2,3}));
        assertThat(service.content("media-1","friend").size()).isEqualTo(3);
    }

}
