package com.socialapp.auth.repository;

import com.socialapp.auth.entity.RefreshToken;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Optional;

public interface RefreshTokenRepository extends JpaRepository<RefreshToken, String> {
    @org.springframework.data.jpa.repository.Modifying
    @org.springframework.data.jpa.repository.Query("update RefreshToken r set r.revoked=true where r.accountId=:accountId")
    int revokeAllForAccount(@org.springframework.data.repository.query.Param("accountId") String accountId);
    Optional<RefreshToken> findByToken(String token);
}
