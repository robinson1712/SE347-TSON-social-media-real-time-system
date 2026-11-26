package com.socialapp.moderation.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Index;
import jakarta.persistence.Table;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

import java.time.Instant;

/**
 * Append-only record of one administrative action. Holds who acted, on what,
 * which action, when, the outcome and the admin's reason; never passwords,
 * tokens or profile data. The id is the producer's event id, so a redelivered
 * event is stored once.
 */
@Entity
@Table(name = "admin_audit_logs", indexes = {
        @Index(name = "idx_admin_audit_logs_occurred_at", columnList = "occurredAt"),
        @Index(name = "idx_admin_audit_logs_target", columnList = "targetType,targetId"),
        @Index(name = "idx_admin_audit_logs_actor", columnList = "actorId")
})
@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class AdminAuditLog {

    @Id
    private String id;

    @Column(nullable = false)
    private String actorId;

    @Column(nullable = false, length = 64)
    private String action;

    @Column(nullable = false, length = 32)
    private String targetType;

    @Column(nullable = false)
    private String targetId;

    @Column(nullable = false, length = 16)
    private String outcome;

    @Column(length = 500)
    private String reason;

    @Column(length = 64)
    private String detail;

    @Column(nullable = false, length = 64)
    private String sourceService;

    @Column(nullable = false)
    private Instant occurredAt;
}
