package com.socialapp.fanpage.verification;

import org.springframework.data.jpa.repository.JpaRepository;

public interface OfficialPlaceFanpageRepository extends JpaRepository<OfficialPlaceFanpage, String> {

    /** True when the Fanpage is the Official Fanpage of at least one Place. */
    boolean existsByFanpageId(String fanpageId);
}
