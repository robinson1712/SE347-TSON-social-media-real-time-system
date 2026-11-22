package com.socialapp.auth.reset;
import jakarta.persistence.*;
import lombok.Getter;
import lombok.Setter;
import java.time.Instant;
@Entity
@Table(name="password_reset_otps")
@Getter @Setter
public class PasswordResetOtp {
    @Id private String accountId;
    @Column(nullable=false) private String codeHash;
    @Column(nullable=false) private Instant expiresAt;
    @Column(nullable=false) private int failedAttempts;
    @Column(nullable=false) private boolean used;
}
