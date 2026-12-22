package com.socialapp.fanpage.admin;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.exception.ApiException;
import com.socialapp.common.exception.ConflictException;
import com.socialapp.common.exception.ForbiddenException;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.fanpage.admin.FanpageDispute.DisputeDecision;
import com.socialapp.fanpage.admin.FanpageDispute.DisputeStatus;
import com.socialapp.fanpage.entity.AdminRole;
import com.socialapp.fanpage.entity.Fanpage;
import com.socialapp.fanpage.entity.PageAdmin;
import com.socialapp.fanpage.repository.FanpageRepository;
import com.socialapp.fanpage.repository.PageAdminRepository;
import com.socialapp.fanpage.verification.FanpageVerification;
import com.socialapp.fanpage.verification.FanpageVerificationRepository;
import com.socialapp.fanpage.verification.OfficialPlaceFanpage;
import com.socialapp.fanpage.verification.OfficialPlaceFanpageRepository;
import com.socialapp.fanpage.verification.VerificationModel.VerificationStatus;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** PB-47 rules with mocked repositories: admin-only access, expected-owner checks, dispute states and grant moves. */
class FanpageAdminServiceTest {

    private static final Instant NOW = Instant.parse("2026-06-01T10:00:00Z");
    private final FanpageRepository fanpages = mock(FanpageRepository.class);
    private final PageAdminRepository pageAdmins = mock(PageAdminRepository.class);
    private final OfficialPlaceFanpageRepository officials = mock(OfficialPlaceFanpageRepository.class);
    private final FanpageVerificationRepository verifications = mock(FanpageVerificationRepository.class);
    private final FanpageDisputeRepository disputes = mock(FanpageDisputeRepository.class);
    private final AdminAuditRepository audits = mock(AdminAuditRepository.class);
    private FanpageAdminService service;

    @BeforeEach
    void setUp() {
        CurrentUserContext.setForTests("platform-admin", List.of("ADMIN"));
        service = new FanpageAdminService(fanpages, pageAdmins, officials, verifications, disputes, audits,
                new ObjectMapper(), Clock.fixed(NOW, ZoneOffset.UTC));
    }

    @AfterEach
    void tearDown() {
        CurrentUserContext.clearForTests();
    }

    @Test
    void onlyPlatformAdminsCanTransferOwnershipOrDecideDisputes() {
        CurrentUserContext.setForTests("manager-1", List.of("USER"));
        assertThatThrownBy(() -> service.transferOwner("page-1",
                new FanpageAdminService.OwnerTransferRequest("new", "old", "reason")))
                .isInstanceOf(ForbiddenException.class);
        assertThatThrownBy(() -> service.openDispute(
                new FanpageAdminService.OpenDisputeRequest("place-1", "page-2", List.of(), "reason")))
                .isInstanceOf(ForbiddenException.class);
        assertThatThrownBy(() -> service.resolveDispute("d-1",
                new FanpageAdminService.ResolveDisputeRequest(DisputeDecision.REVOKE_CURRENT, "reason")))
                .isInstanceOf(ForbiddenException.class);
        verify(audits, never()).save(any());
    }

    @Test
    void ownerTransferNeedsTheOwnerTheAdminSaw() {
        when(fanpages.findByIdForUpdate("page-1")).thenReturn(Optional.of(page("page-1", "owner-now")));
        assertThatThrownBy(() -> service.transferOwner("page-1",
                new FanpageAdminService.OwnerTransferRequest("new", "owner-stale", "reason")))
                .isInstanceOf(ConflictException.class)
                .satisfies(error -> assertThat(((ConflictException) error).getCode()).isEqualTo("OWNER_CHANGED"));
        verify(fanpages, never()).save(any());
    }

    @Test
    void ownerTransferDemotesThePreviousOwnerAuditsBeforeAndAfter() {
        Fanpage page = page("page-1", "owner-1");
        when(fanpages.findByIdForUpdate("page-1")).thenReturn(Optional.of(page));
        when(pageAdmins.findByPageIdAndUserId("page-1", "owner-1"))
                .thenReturn(Optional.of(PageAdmin.builder().pageId("page-1").userId("owner-1").role(AdminRole.OWNER).build()));
        when(pageAdmins.findByPageIdAndUserId("page-1", "owner-2")).thenReturn(Optional.empty());

        var after = service.transferOwner("page-1", new FanpageAdminService.OwnerTransferRequest("owner-2", "owner-1",
                "Tranh chấp đã xác minh"));

        assertThat(page.getOwnerId()).isEqualTo("owner-2");
        assertThat(after).containsEntry("ownerId", "owner-2").containsEntry("previousOwnerRole", "ADMIN");
        ArgumentCaptor<PageAdmin> rows = ArgumentCaptor.forClass(PageAdmin.class);
        verify(pageAdmins, org.mockito.Mockito.times(2)).save(rows.capture());
        assertThat(rows.getAllValues()).extracting(PageAdmin::getUserId, PageAdmin::getRole)
                .containsExactlyInAnyOrder(org.assertj.core.groups.Tuple.tuple("owner-1", AdminRole.ADMIN),
                        org.assertj.core.groups.Tuple.tuple("owner-2", AdminRole.OWNER));
        ArgumentCaptor<AdminAuditEntry> audit = ArgumentCaptor.forClass(AdminAuditEntry.class);
        verify(audits).save(audit.capture());
        assertThat(audit.getValue().getAction()).isEqualTo("OWNER_TRANSFER");
        assertThat(audit.getValue().getBeforeState()).contains("owner-1").contains("OWNER");
        assertThat(audit.getValue().getAfterState()).contains("owner-2").contains("previousOwnerId");
        assertThat(audit.getValue().getActorId()).isEqualTo("platform-admin");
    }

    @Test
    void pageScopedTransferReadsTheCurrentOwnerAndLetsTheCallerChooseThePreviousOwnersRole() {
        Fanpage page = page("page-1", "owner-1");
        when(fanpages.findById("page-1")).thenReturn(Optional.of(page));
        when(fanpages.findByIdForUpdate("page-1")).thenReturn(Optional.of(page));
        when(pageAdmins.findByPageIdAndUserId(any(), any())).thenReturn(Optional.empty());

        var view = service.transferOwner("page-1", new FanpageAdminService.OwnerTransferCommand("owner-2", "editor", "Bàn giao"));

        assertThat(view).containsEntry("pageId", "page-1").containsEntry("newOwnerId", "owner-2")
                .containsEntry("previousOwnerId", "owner-1").containsEntry("previousOwnerNewRole", "EDITOR")
                .containsEntry("transferredBy", "platform-admin").containsKey("transferredAt");
        assertThatThrownBy(() -> service.transferOwner("page-1",
                new FanpageAdminService.OwnerTransferCommand("owner-3", "OWNER", "Bàn giao")))
                .isInstanceOf(com.socialapp.common.exception.BadRequestException.class);
        CurrentUserContext.setForTests("manager-1", List.of("USER"));
        assertThatThrownBy(() -> service.transferOwner("page-1",
                new FanpageAdminService.OwnerTransferCommand("owner-2", null, "Bàn giao")))
                .isInstanceOf(ForbiddenException.class);
    }

    @Test
    void openingADisputeGrantsNothing() {
        when(fanpages.existsById("page-2")).thenReturn(true);
        when(officials.findById("place-1")).thenReturn(Optional.of(grant("place-1", "page-1")));
        when(disputes.existsByPlaceIdAndRequesterFanpageIdAndStatus("place-1", "page-2", DisputeStatus.OPEN)).thenReturn(false);

        var view = service.openDispute(new FanpageAdminService.OpenDisputeRequest("place-1", "page-2",
                List.of("media-1"), "Tôi là chủ chi nhánh"));

        assertThat(view.status()).isEqualTo(DisputeStatus.OPEN);
        assertThat(view.currentFanpageId()).isEqualTo("page-1");
        verify(officials, never()).save(any());
        verify(officials, never()).saveAndFlush(any());
    }

    @Test
    void openingADisputeRefusesDuplicatesAndTheCurrentHolder() {
        when(fanpages.existsById("page-1")).thenReturn(true);
        when(officials.findById("place-1")).thenReturn(Optional.of(grant("place-1", "page-1")));
        assertThatThrownBy(() -> service.openDispute(new FanpageAdminService.OpenDisputeRequest("place-1", "page-1",
                List.of(), "reason"))).isInstanceOf(com.socialapp.common.exception.BadRequestException.class);

        when(fanpages.existsById("page-2")).thenReturn(true);
        when(disputes.existsByPlaceIdAndRequesterFanpageIdAndStatus("place-1", "page-2", DisputeStatus.OPEN)).thenReturn(true);
        assertThatThrownBy(() -> service.openDispute(new FanpageAdminService.OpenDisputeRequest("place-1", "page-2",
                List.of(), "reason"))).isInstanceOf(ConflictException.class);
    }

    @Test
    void awardMovesTheGrantOnceAndTheDisputeCannotBeDecidedAgain() {
        FanpageDispute dispute = openDispute("d-1", "place-1", "page-1", "page-2");
        when(disputes.findByIdForUpdate("d-1")).thenReturn(Optional.of(dispute));
        when(officials.findByPlaceIdForUpdate("place-1")).thenReturn(Optional.of(grant("place-1", "page-1")));
        when(verifications.findFirstByFanpageIdAndPlaceIdAndStatusOrderByDecidedAtDesc("page-2", "place-1",
                VerificationStatus.APPROVED)).thenReturn(Optional.of(FanpageVerification.builder().id("ver-2").build()));

        var view = service.resolveDispute("d-1", new FanpageAdminService.ResolveDisputeRequest(
                DisputeDecision.AWARD_REQUESTER, "Hồ sơ đã đủ bằng chứng"));

        assertThat(view.status()).isEqualTo(DisputeStatus.RESOLVED);
        verify(officials).delete(any(OfficialPlaceFanpage.class));
        ArgumentCaptor<OfficialPlaceFanpage> newGrant = ArgumentCaptor.forClass(OfficialPlaceFanpage.class);
        verify(officials).saveAndFlush(newGrant.capture());
        assertThat(newGrant.getValue().getFanpageId()).isEqualTo("page-2");
        assertThat(newGrant.getValue().getVerificationId()).isEqualTo("ver-2");

        // AC5: a second decision on the same case is refused and changes nothing.
        when(disputes.findByIdForUpdate("d-1")).thenReturn(Optional.of(dispute));
        assertThatThrownBy(() -> service.resolveDispute("d-1", new FanpageAdminService.ResolveDisputeRequest(
                DisputeDecision.REVOKE_CURRENT, "again")))
                .isInstanceOf(ConflictException.class)
                .satisfies(error -> assertThat(((ConflictException) error).getCode()).isEqualTo("DISPUTE_ALREADY_DECIDED"));
        verify(officials, org.mockito.Mockito.times(1)).saveAndFlush(any());
    }

    @Test
    void awardNeedsAnApprovedVerificationForTheRequester() {
        FanpageDispute dispute = openDispute("d-2", "place-1", null, "page-2");
        when(disputes.findByIdForUpdate("d-2")).thenReturn(Optional.of(dispute));
        when(officials.findByPlaceIdForUpdate("place-1")).thenReturn(Optional.empty());
        when(verifications.findFirstByFanpageIdAndPlaceIdAndStatusOrderByDecidedAtDesc("page-2", "place-1",
                VerificationStatus.APPROVED)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.resolveDispute("d-2", new FanpageAdminService.ResolveDisputeRequest(
                DisputeDecision.AWARD_REQUESTER, "reason")))
                .isInstanceOf(ApiException.class);
        verify(officials, never()).saveAndFlush(any());
        assertThat(dispute.getStatus()).isEqualTo(DisputeStatus.OPEN);
    }

    @Test
    void awardSettlesTheRequesterConflictVerificationThatApproveParkedWhileAnotherPageWasOfficial() {
        FanpageDispute dispute = openDispute("d-5", "place-1", "page-1", "page-2");
        when(disputes.findByIdForUpdate("d-5")).thenReturn(Optional.of(dispute));
        when(officials.findByPlaceIdForUpdate("place-1")).thenReturn(Optional.of(grant("place-1", "page-1")));
        FanpageVerification parked = FanpageVerification.builder().id("ver-2").fanpageId("page-2").placeId("place-1")
                .sector(com.socialapp.fanpage.verification.VerificationModel.BusinessSector.CAFE_FOOD)
                .status(VerificationStatus.CONFLICT)
                .evidence(new java.util.ArrayList<>(List.of(
                        new FanpageVerification.Evidence(com.socialapp.fanpage.verification.VerificationModel.EvidenceKind.SPACE, "m1"),
                        new FanpageVerification.Evidence(com.socialapp.fanpage.verification.VerificationModel.EvidenceKind.MENU, "m2"))))
                .build();
        when(verifications.findFirstByFanpageIdAndPlaceIdAndStatusOrderByDecidedAtDesc("page-2", "place-1",
                VerificationStatus.CONFLICT)).thenReturn(Optional.of(parked));
        when(verifications.save(parked)).thenReturn(parked);

        var view = service.resolveDispute("d-5", new FanpageAdminService.ResolveDisputeRequest(
                DisputeDecision.AWARD_REQUESTER, "Chủ chi nhánh thật"));

        assertThat(view.status()).isEqualTo(DisputeStatus.RESOLVED);
        assertThat(parked.getStatus()).isEqualTo(VerificationStatus.APPROVED);
        assertThat(parked.getDecidedBy()).isEqualTo("platform-admin");
        ArgumentCaptor<OfficialPlaceFanpage> newGrant = ArgumentCaptor.forClass(OfficialPlaceFanpage.class);
        verify(officials).saveAndFlush(newGrant.capture());
        assertThat(newGrant.getValue().getFanpageId()).isEqualTo("page-2");
        assertThat(newGrant.getValue().getVerificationId()).isEqualTo("ver-2");
    }

    @Test
    void awardRefusesAConflictVerificationWhoseEvidenceIsIncomplete() {
        FanpageDispute dispute = openDispute("d-6", "place-1", "page-1", "page-2");
        when(disputes.findByIdForUpdate("d-6")).thenReturn(Optional.of(dispute));
        when(officials.findByPlaceIdForUpdate("place-1")).thenReturn(Optional.of(grant("place-1", "page-1")));
        FanpageVerification thin = FanpageVerification.builder().id("ver-2").fanpageId("page-2").placeId("place-1")
                .sector(com.socialapp.fanpage.verification.VerificationModel.BusinessSector.CAFE_FOOD)
                .status(VerificationStatus.CONFLICT).build();
        when(verifications.findFirstByFanpageIdAndPlaceIdAndStatusOrderByDecidedAtDesc("page-2", "place-1",
                VerificationStatus.CONFLICT)).thenReturn(Optional.of(thin));

        assertThatThrownBy(() -> service.resolveDispute("d-6", new FanpageAdminService.ResolveDisputeRequest(
                DisputeDecision.AWARD_REQUESTER, "reason"))).isInstanceOf(ApiException.class);
        assertThat(thin.getStatus()).isEqualTo(VerificationStatus.CONFLICT);
        verify(officials, never()).saveAndFlush(any());
    }

    @Test
    void revokeOnlyRemovesTheCurrentGrantAndRefusesIfTheGrantChangedMeanwhile() {
        FanpageDispute dispute = openDispute("d-3", "place-1", "page-1", "page-2");
        when(disputes.findByIdForUpdate("d-3")).thenReturn(Optional.of(dispute));
        when(officials.findByPlaceIdForUpdate("place-1")).thenReturn(Optional.of(grant("place-1", "page-9")));

        assertThatThrownBy(() -> service.resolveDispute("d-3", new FanpageAdminService.ResolveDisputeRequest(
                DisputeDecision.REVOKE_CURRENT, "reason")))
                .isInstanceOf(ConflictException.class)
                .satisfies(error -> assertThat(((ConflictException) error).getCode()).isEqualTo("OFFICIAL_CHANGED"));
        verify(officials, never()).delete(any(OfficialPlaceFanpage.class));
        assertThat(dispute.getStatus()).isEqualTo(DisputeStatus.OPEN);
    }

    @Test
    void revokeRemovesTheFakeFanpageGrantAndLeavesThePlaceWithoutAnOfficial() {
        FanpageDispute dispute = openDispute("d-4", "place-1", "page-fake", "page-2");
        when(disputes.findByIdForUpdate("d-4")).thenReturn(Optional.of(dispute));
        when(officials.findByPlaceIdForUpdate("place-1")).thenReturn(Optional.of(grant("place-1", "page-fake")));

        var view = service.resolveDispute("d-4", new FanpageAdminService.ResolveDisputeRequest(
                DisputeDecision.REVOKE_CURRENT, "Vi phạm xác nhận"));

        assertThat(view.decision()).isEqualTo(DisputeDecision.REVOKE_CURRENT);
        verify(officials).delete(any(OfficialPlaceFanpage.class));
        verify(officials, never()).saveAndFlush(any());
    }

    private static Fanpage page(String id, String owner) {
        return Fanpage.builder().id(id).name("Chi nhánh").ownerId(owner).createdAt(NOW).build();
    }

    private static OfficialPlaceFanpage grant(String placeId, String fanpageId) {
        return OfficialPlaceFanpage.builder().placeId(placeId).fanpageId(fanpageId).verificationId("ver-" + fanpageId)
                .grantedAt(NOW).build();
    }

    private static FanpageDispute openDispute(String id, String placeId, String current, String requester) {
        return FanpageDispute.builder().id(id).placeId(placeId).currentFanpageId(current)
                .requesterFanpageId(requester).status(DisputeStatus.OPEN).openedBy("platform-admin")
                .openedAt(NOW).build();
    }
}
