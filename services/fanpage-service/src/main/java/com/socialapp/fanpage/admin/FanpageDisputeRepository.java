package com.socialapp.fanpage.admin;

import com.socialapp.fanpage.admin.FanpageDispute.DisputeStatus;
import jakarta.persistence.LockModeType;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Optional;

public interface FanpageDisputeRepository extends JpaRepository<FanpageDispute, String> {

    /** Locks the case so two admins deciding at once cannot both resolve it (AC5). */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select d from FanpageDispute d where d.id = :id")
    Optional<FanpageDispute> findByIdForUpdate(@Param("id") String id);

    boolean existsByPlaceIdAndRequesterFanpageIdAndStatus(String placeId, String requesterFanpageId, DisputeStatus status);

    Page<FanpageDispute> findByStatusOrderByOpenedAtAsc(DisputeStatus status, Pageable pageable);
}
