package com.socialapp.user.repository;

import com.socialapp.user.client.UserMediaClient;
import com.socialapp.user.dto.UserProfileResponse;
import com.socialapp.user.entity.Block;
import com.socialapp.user.entity.UserProfile;
import com.socialapp.user.service.UserProfileService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;

import java.time.Instant;
import java.time.LocalDate;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * PB-63: verifies that {@link UserProfileRepository#searchVisibleByFullName} and
 * {@link UserProfileService#search(String, String, org.springframework.data.domain.Pageable)}
 * filter bidirectional blocks directly in SQL so paginated {@code totalElements} and
 * {@code totalPages} stay accurate across pages on PostgreSQL.
 */
@DataJpaTest(properties = {
        "spring.cloud.config.enabled=false",
        "eureka.client.enabled=false",
        "spring.datasource.url=${POST_TEST_POSTGRES_URL}",
        "spring.datasource.username=${POST_TEST_POSTGRES_USER:postgres}",
        "spring.datasource.password=${POST_TEST_POSTGRES_PASSWORD:}",
        "spring.jpa.hibernate.ddl-auto=create-drop",
        "spring.jpa.properties.hibernate.default_schema=user_profile_search_test",
        "spring.jpa.properties.hibernate.hbm2ddl.create_namespaces=true"
})
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Import(UserProfileService.class)
@EnabledIfEnvironmentVariable(named = "RUN_NATIVE_POSTGRES_TESTS", matches = "true")
class UserProfileSearchPostgresTest {

    @Autowired private UserProfileRepository profiles;
    @Autowired private BlockRepository blocks;
    @Autowired private UserProfileService userProfileService;
    @MockBean private UserMediaClient userMediaClient;

    @BeforeEach
    void seed() {
        blocks.deleteAll();
        profiles.deleteAll();
        Instant now = Instant.parse("2026-11-26T00:00:00Z");
        saveProfile("viewer", "Viewer Account", now);
        saveProfile("u-blocked-out", "Alice 01 Blocked Out", now);
        saveProfile("u-blocked-in", "Alice 02 Blocked In", now);
        saveProfile("u-1", "Alice 03 Visible", now);
        saveProfile("u-2", "Alice 04 Visible", now);
        saveProfile("u-3", "Alice 05 Visible", now);
        saveProfile("u-other", "Bob Other", now);

        blocks.save(Block.builder().id("blk-1").blockerId("viewer").blockedId("u-blocked-out").createdAt(now).build());
        blocks.save(Block.builder().id("blk-2").blockerId("u-blocked-in").blockedId("viewer").createdAt(now).build());
    }

    @Test
    void search_filtersBidirectionalBlocksInSqlWithAccuratePaginationTotals() {
        Sort byName = Sort.by(Sort.Direction.ASC, "fullName");

        Page<UserProfileResponse> page0 = userProfileService.search("alice", "viewer", PageRequest.of(0, 2, byName));
        assertThat(page0.getContent()).extracting(UserProfileResponse::id).containsExactly("u-1", "u-2");
        assertThat(page0.getTotalElements()).isEqualTo(3L);
        assertThat(page0.getTotalPages()).isEqualTo(2);
        assertThat(page0.hasNext()).isTrue();
        assertThat(page0.getContent()).allSatisfy(item -> {
            assertThat(item.dob()).isNull();
            assertThat(item.readReceiptsEnabled()).isNull();
        });

        Page<UserProfileResponse> page1 = userProfileService.search("alice", "viewer", PageRequest.of(1, 2, byName));
        assertThat(page1.getContent()).extracting(UserProfileResponse::id).containsExactly("u-3");
        assertThat(page1.getTotalElements()).isEqualTo(3L);
        assertThat(page1.getTotalPages()).isEqualTo(2);
        assertThat(page1.hasNext()).isFalse();
    }

    @Test
    void search_guestViewerIncludesAllMatchingProfilesWithFullTotals() {
        Sort byName = Sort.by(Sort.Direction.ASC, "fullName");

        Page<UserProfileResponse> page0 = userProfileService.search("alice", null, PageRequest.of(0, 2, byName));
        assertThat(page0.getContent()).hasSize(2);
        assertThat(page0.getTotalElements()).isEqualTo(5L);
        assertThat(page0.getTotalPages()).isEqualTo(3);
    }

    private void saveProfile(String id, String fullName, Instant now) {
        profiles.save(UserProfile.builder()
                .id(id)
                .fullName(fullName)
                .dob(LocalDate.of(1998, 1, 1))
                .readReceiptsEnabled(true)
                .createdAt(now)
                .updatedAt(now)
                .build());
    }
}
