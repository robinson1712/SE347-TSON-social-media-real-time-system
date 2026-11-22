package com.socialapp.auth.reset;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.stereotype.Component;
import lombok.Getter;
import lombok.Setter;
import java.time.Duration;
@Component
@ConfigurationProperties(prefix="security.password-reset")
@Getter @Setter
public class PasswordResetPolicy {
    private Duration otpTtl = Duration.ZERO;
    private int maxAttempts;
    public boolean ready() { return otpTtl != null && !otpTtl.isZero() && !otpTtl.isNegative() && maxAttempts > 0; }
}
