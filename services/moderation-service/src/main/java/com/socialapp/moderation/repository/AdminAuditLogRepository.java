package com.socialapp.moderation.repository;

import com.socialapp.moderation.entity.AdminAuditLog;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface AdminAuditLogRepository extends JpaRepository<AdminAuditLog, String> {

    @Query("select l from AdminAuditLog l"
            + " where (:actorId is null or l.actorId = :actorId)"
            + " and (:targetType is null or l.targetType = :targetType)"
            + " and (:targetId is null or l.targetId = :targetId)"
            + " and (:action is null or l.action = :action)"
            + " order by l.occurredAt desc, l.id desc")
    Page<AdminAuditLog> search(@Param("actorId") String actorId,
                               @Param("targetType") String targetType,
                               @Param("targetId") String targetId,
                               @Param("action") String action,
                               Pageable pageable);
}
