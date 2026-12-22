package com.socialapp.fanpage.repository;

import com.socialapp.fanpage.entity.FanpagePromotion;
import com.socialapp.fanpage.entity.PromotionStatus;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface FanpagePromotionRepository extends JpaRepository<FanpagePromotion, String> {

    Optional<FanpagePromotion> findByFanpageIdAndIdempotencyKey(String fanpageId, String idempotencyKey);

    Optional<FanpagePromotion> findByIdAndFanpageId(String id, String fanpageId);

    List<FanpagePromotion> findByFanpageIdOrderByPublishedAtDescCreatedAtDesc(String fanpageId);

    List<FanpagePromotion> findByPlaceIdAndStatusInOrderByPublishedAtDescCreatedAtDesc(
            String placeId,
            Collection<PromotionStatus> statuses
    );

    List<FanpagePromotion> findByStatusIn(Collection<PromotionStatus> statuses);

    @Modifying
    @Query("update FanpagePromotion p set p.placeId = :targetPlaceId "
            + "where p.fanpageId = :fanpageId and p.placeId = :sourcePlaceId")
    int movePlaceForFanpage(@Param("fanpageId") String fanpageId,
                            @Param("sourcePlaceId") String sourcePlaceId,
                            @Param("targetPlaceId") String targetPlaceId);

    void deleteByFanpageId(String fanpageId);
}
