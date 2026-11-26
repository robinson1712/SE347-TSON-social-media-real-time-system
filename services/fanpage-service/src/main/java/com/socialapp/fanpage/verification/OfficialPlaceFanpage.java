package com.socialapp.fanpage.verification;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;

import java.time.Instant;

/**
 * The Official Fanpage grant of a Place. placeId is the primary key, so the database itself
 * guarantees at most one Official Fanpage per Place, even under concurrent approvals (AC4).
 */
@Entity
@Table(name = "official_place_fanpages")
@Getter
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class OfficialPlaceFanpage {
    @Id
    @Column(name = "place_id")
    private String placeId;

    @Column(name = "fanpage_id", nullable = false)
    private String fanpageId;

    @Column(name = "verification_id", nullable = false)
    private String verificationId;

    @Column(nullable = false)
    private Instant grantedAt;
}
