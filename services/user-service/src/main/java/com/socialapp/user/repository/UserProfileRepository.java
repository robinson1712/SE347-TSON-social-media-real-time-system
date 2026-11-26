package com.socialapp.user.repository;

import com.socialapp.user.entity.UserProfile;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;

public interface UserProfileRepository extends JpaRepository<UserProfile, String> {
    List<UserProfile> findByIdIn(List<String> ids);

    Page<UserProfile> findByFullNameContainingIgnoreCase(String fullName, Pageable pageable);

    /**
     * Case-insensitive substring search by {@code fullName}, excluding profiles that have a
     * bidirectional {@code Block} relation with {@code viewerId} directly in SQL so pagination
     * {@code totalElements} and {@code totalPages} stay accurate.
     */
    @Query(
            value = "select u from UserProfile u "
                    + "where lower(u.fullName) like lower(concat('%', :query, '%')) "
                    + "and not exists ("
                    + "select 1 from Block b "
                    + "where (b.blockerId = :viewerId and b.blockedId = u.id) "
                    + "or (b.blockerId = u.id and b.blockedId = :viewerId))",
            countQuery = "select count(u) from UserProfile u "
                    + "where lower(u.fullName) like lower(concat('%', :query, '%')) "
                    + "and not exists ("
                    + "select 1 from Block b "
                    + "where (b.blockerId = :viewerId and b.blockedId = u.id) "
                    + "or (b.blockerId = u.id and b.blockedId = :viewerId))")
    Page<UserProfile> searchVisibleByFullName(
            @Param("query") String query,
            @Param("viewerId") String viewerId,
            Pageable pageable);
}
