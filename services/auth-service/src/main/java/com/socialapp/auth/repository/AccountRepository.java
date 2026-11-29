package com.socialapp.auth.repository;

import com.socialapp.auth.entity.Account;
import com.socialapp.auth.entity.AccountStatus;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;

public interface AccountRepository extends JpaRepository<Account, String> {
    Optional<Account> findByEmail(String email);
    // Lock only the account row; eager roles must not cause FOR UPDATE on an outer join.
    @Query(value="select * from accounts where email=:email for update",nativeQuery=true)
    Optional<Account> findByEmailForUpdate(@Param("email") String email);
    @Query(value="select * from accounts where lower(email)=lower(:email) for update",nativeQuery=true)
    List<Account> findAllByEmailIgnoreCaseForUpdate(@Param("email") String email);
    List<Account> findAllByEmailIgnoreCase(String email);

    /**
     * Cách tra email chung cho login và quên mật khẩu. Tài khoản mới lưu email chữ thường; tài khoản
     * cũ có thể còn chữ hoa. Ưu tiên khớp chính xác (giữ đúng tài khoản cũ nếu có hai bản ghi chỉ khác
     * hoa/thường), sau đó khớp không phân biệt hoa/thường khi chỉ có đúng một tài khoản.
     */
    default Optional<Account> findByEmailForSignIn(String email) {
        String value = email == null ? "" : email.strip();
        return findByEmail(value).or(() -> single(findAllByEmailIgnoreCase(value)));
    }

    /** Như {@link #findByEmailForSignIn} nhưng khóa dòng tài khoản (FOR UPDATE) cho luồng OTP. */
    default Optional<Account> findByEmailForSignInForUpdate(String email) {
        String value = email == null ? "" : email.strip();
        return findByEmailForUpdate(value).or(() -> single(findAllByEmailIgnoreCaseForUpdate(value)));
    }

    private static Optional<Account> single(List<Account> matches) {
        return matches.size() == 1 ? Optional.of(matches.get(0)) : Optional.empty();
    }

    @Query(value="select * from accounts where id=:id for update",nativeQuery=true)
    Optional<Account> findByIdForUpdate(@Param("id") String id);
    boolean existsByEmail(String email);
    boolean existsByEmailIgnoreCase(String email);
    boolean existsByPhoneAndStatus(String phone, AccountStatus status);

    @Query("select count(a) from Account a join a.roles accountRole where accountRole = :role")
    long countByRole(@Param("role") String role);

    /** PB-49: accounts that existed before {@code to}, per status. */
    @Query("select a.status, count(a) from Account a where a.createdAt < :to group by a.status")
    List<Object[]> countByStatusCreatedBefore(@Param("to") java.time.Instant to);

    /** PB-49: accounts registered in [from, to), per current status. */
    @Query("select a.status, count(a) from Account a where a.createdAt >= :from and a.createdAt < :to group by a.status")
    List<Object[]> countByStatusCreatedBetween(@Param("from") java.time.Instant from, @Param("to") java.time.Instant to);
}
