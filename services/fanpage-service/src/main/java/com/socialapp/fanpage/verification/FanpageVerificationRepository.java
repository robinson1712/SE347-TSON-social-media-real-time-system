package com.socialapp.fanpage.verification;

import com.socialapp.fanpage.verification.VerificationModel.VerificationStatus;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;

public interface FanpageVerificationRepository extends JpaRepository<FanpageVerification, String> {
    boolean existsByFanpageIdAndPlaceIdAndStatus(String fanpageId, String placeId, VerificationStatus status);

    Page<FanpageVerification> findByFanpageIdOrderByCreatedAtDesc(String fanpageId, Pageable pageable);

    Page<FanpageVerification> findByStatusOrderByCreatedAtAsc(VerificationStatus status, Pageable pageable);
}
