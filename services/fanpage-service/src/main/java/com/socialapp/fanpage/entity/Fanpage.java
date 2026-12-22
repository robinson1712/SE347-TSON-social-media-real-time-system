package com.socialapp.fanpage.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.PrePersist;
import jakarta.persistence.Table;
import jakarta.persistence.Transient;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "fanpages")
@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class Fanpage {

    @Id
    @Builder.Default
    private String id = UUID.randomUUID().toString();

    @Column(nullable = false)
    private String name;

    private String category;

    @Column(columnDefinition = "TEXT")
    private String description;

    private String avatarUrl;

    private String coverUrl;

    @Column(nullable = false)
    private String ownerId;

    @Builder.Default
    @Column(nullable = false)
    private int followerCount = 0;

    private Instant createdAt;

    /** Derived from the Place's Official Fanpage grant when a page is served; never stored here. */
    @Transient
    private boolean verified;

    @Transient
    private String officialPlaceId;

    @PrePersist
    protected void onCreate() {
        if (this.createdAt == null) {
            this.createdAt = Instant.now();
        }
    }
}
