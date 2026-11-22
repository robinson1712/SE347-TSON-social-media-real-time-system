package com.socialapp.auth.reset;
import org.springframework.data.jpa.repository.JpaRepository;
public interface PasswordResetOtpRepository extends JpaRepository<PasswordResetOtp,String> {}
