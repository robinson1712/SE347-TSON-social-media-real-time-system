package com.socialapp.fanpage.verification;

import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;

public interface OfficialPlaceFanpageRepository extends JpaRepository<OfficialPlaceFanpage, String> {
    @Query("select o.placeId from OfficialPlaceFanpage o where o.fanpageId = :fanpageId order by o.placeId")
    java.util.List<String> placeIdsOf(@Param("fanpageId") String fanpageId);


    /** True when the Fanpage is the Official Fanpage of at least one Place. */
    boolean existsByFanpageId(String fanpageId);

    /** Grants held by any of the given Fanpages, so a list of pages is decorated in one query. */
    java.util.List<OfficialPlaceFanpage> findByFanpageIdIn(java.util.Collection<String> fanpageIds);

    List<OfficialPlaceFanpage> findByFanpageId(String fanpageId);

    /** PB-47: the Official grant of a Place, locked while a dispute is decided. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select o from OfficialPlaceFanpage o where o.placeId = :placeId")
    Optional<OfficialPlaceFanpage> findByPlaceIdForUpdate(@Param("placeId") String placeId);
}
