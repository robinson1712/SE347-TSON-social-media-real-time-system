package com.socialapp.media.repository;

import com.socialapp.media.entity.MediaFile;
import org.springframework.data.jpa.repository.JpaRepository;

public interface MediaFileRepository extends JpaRepository<MediaFile, String> {
    long countByPurposeAndStorageBucketIsNull(com.socialapp.media.entity.MediaPurpose purpose);
    long countByPurposeAndStorageBucketNot(com.socialapp.media.entity.MediaPurpose purpose, String bucket);
}
