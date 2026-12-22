package com.socialapp.fanpage.verification;

import com.socialapp.fanpage.verification.VerificationModel.VerificationStatus;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Optional;

public interface FanpageVerificationRepository extends JpaRepository<FanpageVerification, String> {
    boolean existsByFanpageIdAndPlaceIdAndStatus(String fanpageId, String placeId, VerificationStatus status);

    /** PB-47: the latest approved verification of a Fanpage for a Place, used when a dispute awards the grant. */
    Optional<FanpageVerification> findFirstByFanpageIdAndPlaceIdAndStatusOrderByDecidedAtDesc(String fanpageId, String placeId,
                                                                                             VerificationStatus status);

    Page<FanpageVerification> findByFanpageIdOrderByCreatedAtDesc(String fanpageId, Pageable pageable);

    Page<FanpageVerification> findByRequesterIdOrderByCreatedAtDesc(String requesterId, Pageable pageable);

    Page<FanpageVerification> findByStatusOrderByCreatedAtAsc(VerificationStatus status, Pageable pageable);
}
