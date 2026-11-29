package com.socialapp.fanpage.admin;

import jakarta.persistence.CollectionTable;
import jakarta.persistence.Column;
import jakarta.persistence.ElementCollection;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.Table;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/**
 * PB-47 AC1: a case where two parties claim the same Place. While it is OPEN nothing is granted to the requester.
 * {@code currentFanpageId} records who held the Official grant when the case opened, so a later decision cannot
 * overwrite a grant that changed in the meantime.
 */
@Entity
@Table(name = "fanpage_disputes")
@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class FanpageDispute {
    @Id
    @lombok.Builder.Default
    private String id = UUID.randomUUID().toString();

    @Column(name = "place_id", nullable = false)
    private String placeId;

    @Column(name = "current_fanpage_id")
    private String currentFanpageId;

    @Column(name = "requester_fanpage_id", nullable = false)
    private String requesterFanpageId;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 16)
    @lombok.Builder.Default
    private DisputeStatus status = DisputeStatus.OPEN;

    @Enumerated(EnumType.STRING)
    @Column(length = 24)
    private DisputeDecision decision;

    @Column(name = "opened_by", nullable = false)
    private String openedBy;

    @Column(name = "opened_at", nullable = false)
    private Instant openedAt;

    @Column(name = "decided_by")
    private String decidedBy;

    @Column(name = "decided_at")
    private Instant decidedAt;

    @Column(name = "decision_reason", length = 1000)
    private String decisionReason;

    @ElementCollection
    @CollectionTable(name = "fanpage_dispute_evidence", joinColumns = @JoinColumn(name = "dispute_id"))
    @Column(name = "media_id", nullable = false)
    @lombok.Builder.Default
    private List<String> evidenceMediaIds = new ArrayList<>();

    public enum DisputeStatus { OPEN, RESOLVED }

    /** AWARD_REQUESTER moves the Official grant to the requester; REVOKE_CURRENT only removes it (AC3). */
    public enum DisputeDecision { AWARD_REQUESTER, REVOKE_CURRENT }
}
