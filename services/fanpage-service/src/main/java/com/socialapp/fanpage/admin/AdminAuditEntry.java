package com.socialapp.fanpage.admin;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;

import java.time.Instant;
import java.util.UUID;

/**
 * PB-47 AC5: an append-only record of each platform-admin decision on Fanpage ownership or Place officiality.
 * Before and after states are stored as JSON so the change can be checked later.
 */
@Entity
@Table(name = "fanpage_admin_audit")
@Getter
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class AdminAuditEntry {
    @Id
    private String id;

    @Column(nullable = false, length = 32)
    private String action;

    @Column(name = "actor_id", nullable = false)
    private String actorId;

    @Column(name = "target_type", nullable = false, length = 32)
    private String targetType;

    @Column(name = "target_id", nullable = false)
    private String targetId;

    @Column(name = "before_state", columnDefinition = "text")
    private String beforeState;

    @Column(name = "after_state", columnDefinition = "text")
    private String afterState;

    @Column(length = 1000)
    private String reason;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    public static AdminAuditEntry of(String action, String actorId, String targetType, String targetId,
                                     String beforeState, String afterState, String reason, Instant at) {
        return AdminAuditEntry.builder().id(UUID.randomUUID().toString()).action(action).actorId(actorId)
                .targetType(targetType).targetId(targetId).beforeState(beforeState).afterState(afterState)
                .reason(reason).createdAt(at).build();
    }
}
