package com.socialapp.fanpage.admin;

import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;

public interface AdminAuditRepository extends JpaRepository<AdminAuditEntry, String> {
    List<AdminAuditEntry> findByTargetTypeAndTargetIdOrderByCreatedAtAsc(String targetType, String targetId);
}
