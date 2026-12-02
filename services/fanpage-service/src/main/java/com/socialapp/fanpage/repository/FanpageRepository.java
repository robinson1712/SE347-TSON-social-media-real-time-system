package com.socialapp.fanpage.repository;

import com.socialapp.fanpage.entity.Fanpage;
import jakarta.persistence.LockModeType;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Optional;

public interface FanpageRepository extends JpaRepository<Fanpage, String> {

    Page<Fanpage> findByNameContainingIgnoreCase(String name, Pageable pageable);

    /** PB-47: serialises ownership transfers of one Fanpage. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select f from Fanpage f where f.id = :id")
    Optional<Fanpage> findByIdForUpdate(@Param("id") String id);
}
