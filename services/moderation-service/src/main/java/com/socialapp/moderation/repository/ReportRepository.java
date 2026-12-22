package com.socialapp.moderation.repository;

import com.socialapp.moderation.entity.Report;
import com.socialapp.moderation.entity.ReportStatus;
import com.socialapp.moderation.entity.ReportTargetType;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.List;

public interface ReportRepository extends JpaRepository<Report, String> {

    Page<Report> findByReporterIdOrderByCreatedAtDesc(String reporterId, Pageable pageable);

    Page<Report> findByStatusOrderByCreatedAtDesc(ReportStatus status, Pageable pageable);

    Page<Report> findByTargetTypeOrderByCreatedAtDesc(ReportTargetType targetType, Pageable pageable);

    Page<Report> findByStatusAndTargetTypeOrderByCreatedAtDesc(ReportStatus status, ReportTargetType targetType, Pageable pageable);

    Page<Report> findAllByOrderByCreatedAtDesc(Pageable pageable);

    boolean existsByReporterIdAndTargetTypeAndTargetIdAndStatus(
            String reporterId, ReportTargetType targetType, String targetId, ReportStatus status);

    /**
     * Moves a report out of PENDING in one conditional UPDATE. Under concurrent
     * decisions the database lets exactly one statement match the PENDING row;
     * every other caller gets 0 and must treat the report as already resolved.
     */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("update Report r set r.status = :status, r.reviewedBy = :reviewedBy, r.reviewedAt = :reviewedAt,"
            + " r.resolutionNote = :note where r.id = :id and r.status = com.socialapp.moderation.entity.ReportStatus.PENDING")
    int resolveIfPending(@Param("id") String id,
                         @Param("status") ReportStatus status,
                         @Param("reviewedBy") String reviewedBy,
                         @Param("reviewedAt") Instant reviewedAt,
                         @Param("note") String note);

    /** PB-49: report counts per (status, reason, target type) created in [from, to). */
    @Query("""
            select r.status, r.reason, r.targetType, count(r) from Report r
            where r.createdAt >= :from and r.createdAt < :to
            group by r.status, r.reason, r.targetType
            """)
    List<Object[]> countGroupedCreatedBetween(@Param("from") Instant from, @Param("to") Instant to);
}
