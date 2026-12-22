package com.socialapp.user.repository;

import com.socialapp.user.entity.Follow;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;

public interface FollowRepository extends JpaRepository<Follow, String> {
    Optional<Follow> findByFollowerIdAndFolloweeId(String followerId, String followeeId);
    boolean existsByFollowerIdAndFolloweeId(String followerId, String followeeId);
    Page<Follow> findByFollowerId(String followerId, Pageable pageable);
    Page<Follow> findByFolloweeId(String followeeId, Pageable pageable);
    long countByFollowerId(String followerId);
    long countByFolloweeId(String followeeId);

    /** Users currently following {@code userId}, excluding pairs with a Block in either direction. */
    @Query("select f.followerId from Follow f where f.followeeId = :userId and not exists ("
            + "select 1 from Block b where (b.blockerId = :userId and b.blockedId = f.followerId) "
            + "or (b.blockerId = f.followerId and b.blockedId = :userId)) order by f.createdAt asc")
    List<String> findActiveFollowerIds(@Param("userId") String userId);

    /** Users {@code userId} currently follows, excluding pairs with a Block in either direction. */
    @Query("select f.followeeId from Follow f where f.followerId = :userId and not exists ("
            + "select 1 from Block b where (b.blockerId = :userId and b.blockedId = f.followeeId) "
            + "or (b.blockerId = f.followeeId and b.blockedId = :userId)) order by f.createdAt asc")
    List<String> findActiveFolloweeIds(@Param("userId") String userId);

    /** Paginated active follows for {@code followerId}, excluding pairs with a Block in either direction. */
    @Query("select f from Follow f where f.followerId = :followerId "
            + "and not exists (select 1 from Block b where "
            + "(b.blockerId = :followerId and b.blockedId = f.followeeId) "
            + "or (b.blockerId = f.followeeId and b.blockedId = :followerId))")
    Page<Follow> findActiveFollowing(@Param("followerId") String followerId, Pageable pageable);
}
