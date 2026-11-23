package com.socialapp.auth.repository;

import com.socialapp.auth.entity.Account;
import com.socialapp.auth.entity.AccountStatus;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Optional;

public interface AccountRepository extends JpaRepository<Account, String> {
    Optional<Account> findByEmail(String email);
    // Lock only the account row; eager roles must not cause FOR UPDATE on an outer join.
    @Query(value="select * from accounts where email=:email for update",nativeQuery=true)
    Optional<Account> findByEmailForUpdate(@Param("email") String email);
    boolean existsByEmail(String email);
    boolean existsByEmailIgnoreCase(String email);
    boolean existsByPhoneAndStatus(String phone, AccountStatus status);

    @Query("select count(a) from Account a join a.roles accountRole where accountRole = :role")
    long countByRole(@Param("role") String role);
}
