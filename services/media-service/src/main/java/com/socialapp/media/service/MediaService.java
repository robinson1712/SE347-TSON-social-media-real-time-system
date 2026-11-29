package com.socialapp.media.service;

import com.socialapp.common.exception.BadRequestException;
import com.socialapp.common.exception.ForbiddenException;
import com.socialapp.common.exception.ResourceNotFoundException;
import com.socialapp.common.exception.UnauthorizedException;
import com.socialapp.media.dto.MediaFileResponse;
import com.socialapp.media.dto.UploadResponse;
import com.socialapp.media.entity.MediaFile;
import com.socialapp.media.entity.MediaPurpose;
import com.socialapp.media.repository.MediaFileRepository;
import com.socialapp.media.storage.ObjectStorageClient;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.time.Instant;
import java.util.EnumSet;
import java.util.Set;
import java.util.UUID;

@Service
@RequiredArgsConstructor
public class MediaService {

    // Content-type whitelist — the servlet-level max-file-size config only bounds
    // size, not type, so without this any file (executables, scripts, ...) could
    // be uploaded and served back from MinIO's public URL.
    private static final Set<String> IMAGE_CONTENT_TYPES = Set.of(
            "image/jpeg", "image/png", "image/gif", "image/webp");
    private static final Set<String> VIDEO_CONTENT_TYPES = Set.of(
            "video/mp4", "video/webm", "video/quicktime");
    // Voice messages (chat only) — browsers' MediaRecorder API produces
    // audio/webm almost universally; the rest are kept for headroom (e.g. a
    // future mobile client recording to a different container).
    private static final Set<String> AUDIO_CONTENT_TYPES = Set.of(
            "audio/webm", "audio/ogg", "audio/mpeg", "audio/mp4", "audio/wav", "audio/x-wav");
    // File attachments (chat only) — a fixed whitelist of common office/
    // document formats, same reasoning as the image/video whitelist above:
    // without one, chat could be used to upload and redistribute arbitrary
    // files (executables, scripts) from MinIO's public URL.
    private static final Set<String> DOCUMENT_CONTENT_TYPES = Set.of(
            "application/pdf",
            "application/msword",
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "application/vnd.ms-excel",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "application/vnd.ms-powerpoint",
            "application/vnd.openxmlformats-officedocument.presentationml.presentation",
            "application/zip",
            "application/x-zip-compressed",
            "text/plain");
    private static final long IMAGE_MAX_BYTES = 10L * 1024 * 1024;
    // Profile/page art is always a still image and small — everything else
    // (post/chat) may legitimately be video, bounded only by the
    // existing servlet-level max-file-size (50MB).
    private static final Set<MediaPurpose> IMAGE_ONLY_PURPOSES =
            EnumSet.of(MediaPurpose.AVATAR, MediaPurpose.COVER, MediaPurpose.PAGE, MediaPurpose.GROUP);
    // Voice clips and file attachments only make sense as chat messages —
    // posts stay image-or-video, same as before this change.
    private static final Set<MediaPurpose> ATTACHMENT_PURPOSES = EnumSet.of(MediaPurpose.CHAT);
    // Stories, Reels and Groups are outside the P0 scope. The enum
    // values stay so existing media rows still load; new uploads are refused.
    private static final Set<MediaPurpose> RETIRED_PURPOSES =
            EnumSet.of(MediaPurpose.STORY, MediaPurpose.REEL, MediaPurpose.GROUP);

    private final ObjectStorageClient objectStorageClient;
    private final MediaFileRepository mediaFileRepository;
    private final com.socialapp.media.privatecontent.PostMediaAccessClient postAccess;

    @Value("${media.private-bucket:}")
    private String privateBucket = "";

    @Value("${minio.public-endpoint}")
    private String publicEndpoint;

    @Value("${minio.bucket}")
    private String bucket;

    @Transactional
    public UploadResponse upload(String currentUserId, MultipartFile file, String purposeRaw) {
        if (currentUserId == null) {
            throw new UnauthorizedException("Not authenticated");
        }
        if (file == null || file.isEmpty()) {
            throw new BadRequestException("File is required");
        }
        MediaPurpose purpose = parsePurpose(purposeRaw);
        validateFile(file, purpose);

        boolean protectedPost = purpose == MediaPurpose.POST;
        if (protectedPost && (privateBucket.isBlank() || privateBucket.equals(bucket))) {
            throw new com.socialapp.common.exception.ApiException(org.springframework.http.HttpStatus.SERVICE_UNAVAILABLE,
                    "Private storage for Post media is not configured");
        }
        String id = UUID.randomUUID().toString();
        String targetBucket = protectedPost ? privateBucket : bucket;
        // Post media (including friends-only reviews) must not reveal the uploader through the
        // URL, object key, file name or embedded metadata, so it gets neutral names and still
        // images are stored without EXIF/XMP/IPTC/text metadata.
        String storedFilename = protectedPost ? neutralFilename(file.getContentType()) : sanitize(file.getOriginalFilename());
        String objectKey = protectedPost ? "%s/%s".formatted(purpose.name(), UUID.randomUUID())
                : "%s/%s/%s-%s".formatted(purpose.name(), currentUserId, UUID.randomUUID(), storedFilename);

        byte[] cleaned = protectedPost && ImageMetadataStripper.supports(file.getContentType())
                ? ImageMetadataStripper.strip(readBytes(file), file.getContentType()) : null;
        long storedSize = cleaned != null ? cleaned.length : file.getSize();
        try (InputStream inputStream = cleaned != null ? new ByteArrayInputStream(cleaned) : file.getInputStream()) {
            objectStorageClient.putObject(targetBucket, objectKey, inputStream, storedSize, file.getContentType());
        } catch (Exception e) {
            throw new BadRequestException("Failed to upload file");
        }

        String url = protectedPost ? "/api/media/" + id + "/content/" + storedFilename
                : publicEndpoint + "/" + bucket + "/" + objectKey;

        MediaFile mediaFile = MediaFile.builder()
                .id(id)
                .storageBucket(protectedPost ? targetBucket : null)
                .ownerId(currentUserId)
                .objectKey(objectKey)
                .url(url)
                .contentType(file.getContentType())
                .purpose(purpose)
                .sizeBytes(storedSize)
                .createdAt(Instant.now())
                .build();
        mediaFile = mediaFileRepository.save(mediaFile);

        return new UploadResponse(mediaFile.getId(), mediaFile.getUrl());
    }

    @Transactional
    public void delete(String currentUserId, String id) {
        if (currentUserId == null) {
            throw new UnauthorizedException("Not authenticated");
        }
        MediaFile mediaFile = findOrThrow(id);
        if (!mediaFile.getOwnerId().equals(currentUserId)) {
            throw new ForbiddenException("Only the owner may delete this media file");
        }
        try {
            objectStorageClient.removeObject(mediaFile.getStorageBucket() != null ? mediaFile.getStorageBucket() : bucket, mediaFile.getObjectKey());
        } catch (Exception e) {
            throw new BadRequestException("Failed to delete file from storage");
        }
        mediaFileRepository.delete(mediaFile);
    }

    /**
     * Public metadata read (GET /api/media/{id}). A viewer is required: api-gateway always sets one,
     * so a call without it reached the service directly. Post media is checked against the viewer's
     * current read rights. Only the owner learns ownerId, whatever the purpose.
     */
    public MediaFileResponse get(String id) {
        String viewer = com.socialapp.common.security.CurrentUserContext.getUserId();
        if (viewer == null || viewer.isBlank()) {
            throw new com.socialapp.common.exception.UnauthorizedException("Authentication required");
        }
        MediaFile file = findOrThrow(id);
        if (viewer.equals(file.getOwnerId())) return MediaFileResponse.from(file);
        if (file.getPurpose() == MediaPurpose.POST) authorize(file, viewer);
        return MediaFileResponse.anonymous(file);
    }

    /** Service-to-service metadata with ownerId, for ownership checks (GET /internal/media/{id}). */
    public MediaFileResponse getInternal(String id) {
        return MediaFileResponse.from(findOrThrow(id));
    }

    /** Internal service-to-service metadata lookup by canonical URL (never exposed on the public gateway). */
    public MediaFileResponse findInternalByUrl(String url) {
        if (url == null || url.isBlank()) {
            throw new BadRequestException("Media URL is required");
        }
        MediaFile file = mediaFileRepository.findByUrl(url.trim())
                .orElseThrow(() -> new ResourceNotFoundException("Media file not found"));
        return MediaFileResponse.from(file);
    }

    public record Content(InputStream stream, String contentType, long size) {}

    public Content content(String id, String viewerId) {
        MediaFile file = findOrThrow(id);
        if (file.getPurpose() != MediaPurpose.POST || privateBucket.isBlank() || !privateBucket.equals(file.getStorageBucket()))
            throw new ResourceNotFoundException("Private media not found");
        authorize(file, viewerId);
        try { return new Content(objectStorageClient.getObject(file.getStorageBucket(),file.getObjectKey()),file.getContentType(),file.getSizeBytes()); }
        catch (Exception ex) { throw new com.socialapp.common.exception.ApiException(org.springframework.http.HttpStatus.SERVICE_UNAVAILABLE,"Media is temporarily unavailable"); }
    }

    /**
     * Every read asks post-service about the viewer's rights now, so a URL handed out earlier never keeps
     * access after a Block, an unfriend or a removal. A Guest (no viewer) is asked about too: post-service
     * grants it only media of PUBLIC Posts.
     */
    private void authorize(MediaFile file,String viewerId) {
        String viewer = viewerId == null || viewerId.isBlank() ? "" : viewerId;
        if (!viewer.isEmpty() && viewer.equals(file.getOwnerId())) return;
        boolean allowed;
        try { allowed = postAccess.canRead(file.getUrl(),file.getOwnerId(),viewer); }
        catch (RuntimeException ex) { throw new com.socialapp.common.exception.ApiException(org.springframework.http.HttpStatus.SERVICE_UNAVAILABLE,"Media access could not be verified"); }
        if (!allowed) throw new ResourceNotFoundException("Media not found");
    }

    private MediaFile findOrThrow(String id) {
        return mediaFileRepository.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("Media file not found: " + id));
    }

    private MediaPurpose parsePurpose(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new BadRequestException("purpose is required");
        }
        MediaPurpose purpose;
        try {
            purpose = MediaPurpose.valueOf(raw.trim().toUpperCase());
        } catch (IllegalArgumentException e) {
            throw new BadRequestException("Invalid purpose: " + raw);
        }
        if (RETIRED_PURPOSES.contains(purpose)) {
            throw new BadRequestException("Purpose is no longer supported: " + purpose);
        }
        return purpose;
    }

    private void validateFile(MultipartFile file, MediaPurpose purpose) {
        String contentType = file.getContentType();
        boolean isImage = contentType != null && IMAGE_CONTENT_TYPES.contains(contentType);
        boolean isVideo = contentType != null && VIDEO_CONTENT_TYPES.contains(contentType);
        boolean isAttachment = ATTACHMENT_PURPOSES.contains(purpose) && contentType != null
                && (AUDIO_CONTENT_TYPES.contains(contentType) || DOCUMENT_CONTENT_TYPES.contains(contentType));
        if (!isImage && !isVideo && !isAttachment) {
            throw new BadRequestException("Unsupported file type: " + contentType);
        }
        if (IMAGE_ONLY_PURPOSES.contains(purpose)) {
            if (isVideo) {
                throw new BadRequestException(purpose + " must be an image, not a video");
            }
            if (file.getSize() > IMAGE_MAX_BYTES) {
                throw new BadRequestException(purpose + " image must be 10MB or smaller");
            }
        }
    }

    private static byte[] readBytes(MultipartFile file) {
        try {
            return file.getBytes();
        } catch (java.io.IOException e) {
            throw new BadRequestException("Failed to read uploaded file");
        }
    }

    private static String neutralFilename(String contentType) {
        return "media." + switch (contentType) {
            case "image/jpeg" -> "jpg";
            case "image/png" -> "png";
            case "image/gif" -> "gif";
            case "image/webp" -> "webp";
            case "video/mp4" -> "mp4";
            case "video/webm" -> "webm";
            case "video/quicktime" -> "mov";
            default -> "bin";
        };
    }

    private String sanitize(String filename) {
        if (filename == null || filename.isBlank()) {
            return "file";
        }
        String safe = filename.replaceAll("[^a-zA-Z0-9._-]", "_");
        return safe.isBlank() || safe.startsWith(".") ? "file" + safe : safe;
    }
}
