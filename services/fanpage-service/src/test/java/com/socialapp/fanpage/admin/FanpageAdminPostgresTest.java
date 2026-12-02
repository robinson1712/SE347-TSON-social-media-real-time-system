package com.socialapp.fanpage.admin;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.exception.ConflictException;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.fanpage.admin.FanpageDispute.DisputeDecision;
import com.socialapp.fanpage.admin.FanpageDispute.DisputeStatus;
import com.socialapp.fanpage.entity.AdminRole;
import com.socialapp.fanpage.entity.Fanpage;
import com.socialapp.fanpage.entity.PageAdmin;
import com.socialapp.fanpage.repository.FanpageRepository;
import com.socialapp.fanpage.repository.PageAdminRepository;
import com.socialapp.fanpage.verification.VerificationModel.BusinessSector;
import com.socialapp.fanpage.verification.FanpageVerification;
import com.socialapp.fanpage.verification.FanpageVerificationRepository;
import com.socialapp.fanpage.verification.OfficialPlaceFanpage;
import com.socialapp.fanpage.verification.OfficialPlaceFanpageRepository;
import com.socialapp.fanpage.verification.VerificationModel.VerificationStatus;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.test.context.TestPropertySource;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * PB-47 against real PostgreSQL through JPA (hibernate ddl create-drop on POST_TEST_POSTGRES_URL).
 * Checks the entity mappings, the locked lookups, the delete-then-insert grant move on the Place primary key,
 * the persisted evidence list and the one-time decision on a dispute.
 */
@DataJpaTest
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@EnabledIfEnvironmentVariable(named = "POST_TEST_POSTGRES_URL", matches = "jdbc:postgresql:.*")
@TestPropertySource(properties = {
        "spring.datasource.url=${POST_TEST_POSTGRES_URL}",
        "spring.datasource.username=${POST_TEST_POSTGRES_USER:postgres}",
        "spring.datasource.password=${POST_TEST_POSTGRES_PASSWORD:}",
        "spring.jpa.hibernate.ddl-auto=create-drop",
        "spring.cloud.config.enabled=false",
        "eureka.client.enabled=false"
})
class FanpageAdminPostgresTest {

    private static final Instant NOW = Instant.parse("2026-06-01T10:00:00Z");

    @Autowired private FanpageRepository fanpages;
    @Autowired private PageAdminRepository pageAdmins;
    @Autowired private OfficialPlaceFanpageRepository officials;
    @Autowired private FanpageVerificationRepository verifications;
    @Autowired private FanpageDisputeRepository disputes;
    @Autowired private AdminAuditRepository audits;

    private FanpageAdminService service;

    @BeforeEach
    void setUp() {
        service = new FanpageAdminService(fanpages, pageAdmins, officials, verifications, disputes, audits,
                new ObjectMapper(), Clock.fixed(NOW, ZoneOffset.UTC));
        CurrentUserContext.setForTests("platform-admin", List.of("ADMIN"));
        fanpages.save(Fanpage.builder().id("page-1").name("Chi nhánh 1").ownerId("owner-1").createdAt(NOW).build());
        fanpages.save(Fanpage.builder().id("page-2").name("Chi nhánh 2").ownerId("owner-2").createdAt(NOW).build());
        pageAdmins.save(PageAdmin.builder().pageId("page-1").userId("owner-1").role(AdminRole.OWNER).addedAt(NOW).build());
        officials.save(OfficialPlaceFanpage.builder().placeId("place-x").fanpageId("page-1").verificationId("ver-1")
                .grantedAt(NOW).build());
        verifications.save(FanpageVerification.builder().fanpageId("page-2").placeId("place-x").requesterId("owner-2")
                .sector(BusinessSector.CAFE_FOOD).status(VerificationStatus.APPROVED).createdAt(NOW).decidedAt(NOW)
                .build());
        officials.flush();
    }

    @AfterEach
    void tearDown() {
        CurrentUserContext.clearForTests();
    }

    @Test
    void awardReplacesTheGrantOnThePlacePrimaryKeyAndAuditsTheDecision() {
        var opened = service.openDispute(new FanpageAdminService.OpenDisputeRequest("place-x", "page-2",
                List.of("media-a", "media-b"), "Có giấy phép kinh doanh mới"));
        assertThat(opened.evidenceMediaIds()).containsExactly("media-a", "media-b");
        assertThat(officials.findById("place-x").orElseThrow().getFanpageId()).isEqualTo("page-1");

        var decided = service.resolveDispute(opened.id(),
                new FanpageAdminService.ResolveDisputeRequest(DisputeDecision.AWARD_REQUESTER, "Đã xác minh"));

        assertThat(decided.status()).isEqualTo(DisputeStatus.RESOLVED);
        assertThat(officials.findById("place-x").orElseThrow().getFanpageId()).isEqualTo("page-2");
        assertThat(officials.count()).isEqualTo(1);
        assertThat(audits.findByTargetTypeAndTargetIdOrderByCreatedAtAsc("DISPUTE", opened.id())).hasSize(2);

        // AC5: a repeated confirmation is refused and leaves the grant with the winner.
        assertThatThrownBy(() -> service.resolveDispute(opened.id(),
                new FanpageAdminService.ResolveDisputeRequest(DisputeDecision.REVOKE_CURRENT, "again")))
                .isInstanceOf(ConflictException.class);
        assertThat(officials.findById("place-x").orElseThrow().getFanpageId()).isEqualTo("page-2");
    }

    @Test
    void ownerTransferKeepsThePreviousOwnerAsAdminAndRefusesAStaleOwner() {
        assertThatThrownBy(() -> service.transferOwner("page-1",
                new FanpageAdminService.OwnerTransferRequest("manager-9", "someone-else", "stale")))
                .isInstanceOf(ConflictException.class);

        service.transferOwner("page-1", new FanpageAdminService.OwnerTransferRequest("manager-9", "owner-1", "Chủ mới"));

        assertThat(fanpages.findById("page-1").orElseThrow().getOwnerId()).isEqualTo("manager-9");
        assertThat(pageAdmins.findByPageIdAndUserId("page-1", "owner-1").orElseThrow().getRole()).isEqualTo(AdminRole.ADMIN);
        assertThat(pageAdmins.findByPageIdAndUserId("page-1", "manager-9").orElseThrow().getRole()).isEqualTo(AdminRole.OWNER);
        assertThat(audits.findByTargetTypeAndTargetIdOrderByCreatedAtAsc("FANPAGE", "page-1")).hasSize(1);
    }

    @Test
    void revokingTheFakeFanpageLeavesThePlaceWithoutAnOfficialAndKeepsTheDisputeRecord() {
        var opened = service.openDispute(new FanpageAdminService.OpenDisputeRequest("place-x", "page-2", List.of(),
                "Fanpage cũ đăng nội dung giả"));
        service.resolveDispute(opened.id(), new FanpageAdminService.ResolveDisputeRequest(DisputeDecision.REVOKE_CURRENT,
                "Vi phạm"));

        assertThat(officials.findById("place-x")).isEmpty();
        assertThat(disputes.findById(opened.id()).orElseThrow().getDecision()).isEqualTo(DisputeDecision.REVOKE_CURRENT);
        assertThat(disputes.findByStatusOrderByOpenedAtAsc(DisputeStatus.OPEN, org.springframework.data.domain.PageRequest.of(0, 10))
                .getTotalElements()).isZero();
    }
}
