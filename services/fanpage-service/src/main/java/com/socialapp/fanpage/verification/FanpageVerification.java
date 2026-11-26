package com.socialapp.fanpage.verification;

import com.socialapp.fanpage.verification.VerificationModel.BusinessSector;
import com.socialapp.fanpage.verification.VerificationModel.EvidenceKind;
import com.socialapp.fanpage.verification.VerificationModel.VerificationStatus;
import jakarta.persistence.CollectionTable;
import jakarta.persistence.Column;
import jakarta.persistence.ElementCollection;
import jakarta.persistence.Embeddable;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.FetchType;
import jakarta.persistence.Id;
import jakarta.persistence.Index;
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

/** A request to make one Fanpage the Official Fanpage of exactly one Place (branch). */
@Entity
@Table(name = "fanpage_verifications", indexes = {
        @Index(name = "idx_fanpage_verifications_status", columnList = "status,created_at"),
        @Index(name = "idx_fanpage_verifications_page", columnList = "fanpage_id,created_at")
})
@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class FanpageVerification {
    @Id
    @Builder.Default
    private String id = UUID.randomUUID().toString();

    @Column(name = "fanpage_id", nullable = false)
    private String fanpageId;

    @Column(name = "place_id", nullable = false)
    private String placeId;

    @Column(name = "requester_id", nullable = false)
    private String requesterId;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 16)
    private BusinessSector sector;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 16)
    @Builder.Default
    private VerificationStatus status = VerificationStatus.PENDING;

    @ElementCollection(fetch = FetchType.EAGER)
    @CollectionTable(name = "fanpage_verification_evidence", joinColumns = @JoinColumn(name = "verification_id"))
    @Builder.Default
    private List<Evidence> evidence = new ArrayList<>();

    @Column(columnDefinition = "TEXT")
    private String decisionReason;

    private String decidedBy;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    private Instant decidedAt;

    /** AC5: true only when every proof the sector requires is attached. */
    public boolean evidenceComplete() {
        return evidence.stream().map(Evidence::getKind).toList().containsAll(sector.required());
    }

    @Embeddable
    @Getter
    @NoArgsConstructor
    @AllArgsConstructor
    public static class Evidence {
        @Enumerated(EnumType.STRING)
        @Column(name = "kind", nullable = false, length = 16)
        private EvidenceKind kind;

        @Column(name = "media_id", nullable = false)
        private String mediaId;
    }
}
