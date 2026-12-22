package com.socialapp.fanpage.verification;

import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.exception.ApiException;
import com.socialapp.common.exception.BadRequestException;
import com.socialapp.common.exception.ConflictException;
import com.socialapp.common.exception.ForbiddenException;
import com.socialapp.common.exception.ResourceNotFoundException;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.fanpage.entity.AdminRole;
import com.socialapp.fanpage.entity.PageAdmin;
import com.socialapp.fanpage.repository.FanpageRepository;
import com.socialapp.fanpage.repository.PageAdminRepository;
import com.socialapp.fanpage.verification.FanpageVerificationService.EvidenceInput;
import com.socialapp.fanpage.verification.FanpageVerificationService.SubmitRequest;
import com.socialapp.fanpage.verification.VerificationModel.BusinessSector;
import com.socialapp.fanpage.verification.VerificationModel.EvidenceKind;
import com.socialapp.fanpage.verification.VerificationModel.VerificationStatus;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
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

/** PB-31: verification per branch, admin decision, one Official Fanpage per Place, sector evidence. */
class FanpageVerificationServiceTest {
    private final FanpageVerificationRepository verifications = mock(FanpageVerificationRepository.class);
    private final OfficialPlaceFanpageRepository officials = mock(OfficialPlaceFanpageRepository.class);
    private final FanpageRepository fanpages = mock(FanpageRepository.class);
    private final PageAdminRepository admins = mock(PageAdminRepository.class);
    private final PlaceDirectoryClient places = mock(PlaceDirectoryClient.class);
    private final Map<String, FanpageVerification> stored = new HashMap<>();
    private final Map<String, OfficialPlaceFanpage> grants = new HashMap<>();
    private FanpageVerificationService service;

    @BeforeEach
    void setUp() {
        service = new FanpageVerificationService(verifications, officials, fanpages, admins, places,
                new TransactionTemplate(mock(PlatformTransactionManager.class)),
                Clock.fixed(Instant.parse("2026-11-26T00:00:00Z"), ZoneOffset.UTC));
        when(verifications.save(any())).thenAnswer(call -> {
            FanpageVerification v = call.getArgument(0);
            stored.put(v.getId(), v);
            return v;
        });
        when(verifications.findById(anyString())).thenAnswer(call -> Optional.ofNullable(stored.get(call.<String>getArgument(0))));
        when(officials.findById(anyString())).thenAnswer(call -> Optional.ofNullable(grants.get(call.<String>getArgument(0))));
        when(officials.saveAndFlush(any())).thenAnswer(call -> {
            OfficialPlaceFanpage grant = call.getArgument(0);
            if (grants.putIfAbsent(grant.getPlaceId(), grant) != null) throw new DataIntegrityViolationException("pk");
            return grant;
        });
        when(fanpages.existsById(anyString())).thenReturn(true);
        role("page-a", "owner-a", AdminRole.OWNER);
        role("page-b", "owner-b", AdminRole.OWNER);
        place("place-a", "cafe");
        place("place-b", "cafe");
        place("shop", "fashion-store");
    }

    @Test
    void getIsLimitedToAdminSubmitterAndFanpageManagersAndExposesApplicantFields() {
        as("owner-a", "USER");
        var submitted = service.submit("page-a", new SubmitRequest("place-a", cafeEvidence()));

        assertThat(service.get(submitted.id()).applicantId()).isEqualTo("owner-a");
        assertThat(service.get(submitted.id()).evidenceMediaIds()).hasSize(cafeEvidence().size());
        assertThat(service.get(submitted.id()).rejectionReason()).isNull();
        as("admin", "USER", "ADMIN");
        assertThat(service.get(submitted.id()).id()).isEqualTo(submitted.id());
        as("stranger", "USER");
        assertThatThrownBy(() -> service.get(submitted.id())).isInstanceOf(ForbiddenException.class);
        assertThatThrownBy(() -> service.get("missing")).isInstanceOf(ResourceNotFoundException.class);
    }

    @Test
    void rejectionReasonIsOnlyExposedForRejectedRequests() {
        as("owner-a", "USER");
        String id = service.submit("page-a", new SubmitRequest("place-a", cafeEvidence())).id();
        as("admin", "USER", "ADMIN");
        var rejected = service.reject(id, "Ảnh không rõ");
        assertThat(rejected.rejectionReason()).isEqualTo("Ảnh không rõ");
        assertThat(rejected.reviewedAt()).isNotNull();
        assertThat(rejected.updatedAt()).isEqualTo(rejected.reviewedAt());
    }

    @AfterEach
    void clear() {
        CurrentUserContext.clearForTests();
    }

    @Test
    void ac1RequestIsBoundToTheChosenBranchOnlyAndGrantsNothing() {
        as("owner-a", "USER");
        var view = service.submit("page-a", new SubmitRequest("place-a", cafeEvidence()));

        assertThat(view.placeId()).isEqualTo("place-a");
        assertThat(view.requesterId()).isEqualTo("owner-a");
        assertThat(view.status()).isEqualTo(VerificationStatus.PENDING);
        assertThat(view.sector()).isEqualTo(BusinessSector.CAFE_FOOD);
        verify(officials, never()).saveAndFlush(any());
        assertThat(service.placeAccess("page-a", "place-a", "owner-a").officialForPlace()).isFalse();
        assertThat(service.placeAccess("page-a", "place-b", "owner-a").officialForPlace()).isFalse();
    }

    @Test
    void ac1OnlyOwnerOrAdminOfTheFanpageMaySubmitAndPlaceMustExist() {
        as("stranger", "USER");
        assertThatThrownBy(() -> service.submit("page-a", new SubmitRequest("place-a", cafeEvidence())))
                .isInstanceOf(ForbiddenException.class);
        as("owner-a", "USER");
        when(places.get("ghost")).thenReturn(null);
        assertThatThrownBy(() -> service.submit("page-a", new SubmitRequest("ghost", cafeEvidence())))
                .isInstanceOf(ResourceNotFoundException.class);
        service.submit("page-a", new SubmitRequest("place-a", cafeEvidence()));
        when(verifications.existsByFanpageIdAndPlaceIdAndStatus("page-a", "place-a", VerificationStatus.PENDING)).thenReturn(true);
        assertThatThrownBy(() -> service.submit("page-a", new SubmitRequest("place-a", cafeEvidence())))
                .isInstanceOf(ConflictException.class);
    }

    @Test
    void ac2ApprovalGrantsTheRightPlaceAndRejectionGrantsNothingWithVisibleReason() {
        as("owner-a", "USER");
        String a = service.submit("page-a", new SubmitRequest("place-a", cafeEvidence())).id();
        as("owner-b", "USER");
        String b = service.submit("page-b", new SubmitRequest("place-b", cafeEvidence())).id();

        as("owner-a", "USER");
        assertThatThrownBy(() -> service.approve(a)).isInstanceOf(ForbiddenException.class);

        as("admin", "USER", "ADMIN");
        assertThat(service.approve(a).status()).isEqualTo(VerificationStatus.APPROVED);
        assertThatThrownBy(() -> service.reject(b, " ")).isInstanceOf(BadRequestException.class);
        var rejected = service.reject(b, "Ảnh menu không rõ");
        assertThat(rejected.status()).isEqualTo(VerificationStatus.REJECTED);
        assertThat(rejected.decisionReason()).isEqualTo("Ảnh menu không rõ");

        assertThat(service.placeAccess("page-a", "place-a", "owner-a")).isEqualTo(new FanpageVerificationService.PlaceAccess(true, true));
        assertThat(service.placeAccess("page-a", "place-b", "owner-a").officialForPlace()).isFalse();
        assertThat(service.placeAccess("page-b", "place-b", "owner-b").officialForPlace()).isFalse();
        assertThat(service.placeAccess("page-a", "place-a", "someone").manager()).isFalse();
        assertThatThrownBy(() -> service.approve(b)).isInstanceOf(ConflictException.class); // already decided
    }

    @Test
    void ac4SecondFanpageForSamePlaceIsMarkedConflictIncludingConcurrentGrant() {
        as("owner-a", "USER");
        String first = service.submit("page-a", new SubmitRequest("place-a", cafeEvidence())).id();
        as("owner-b", "USER");
        String second = service.submit("page-b", new SubmitRequest("place-a", cafeEvidence())).id();
        String third = service.submit("page-b", new SubmitRequest("place-b", cafeEvidence())).id();

        as("admin", "USER", "ADMIN");
        service.approve(first);
        var conflict = service.approve(second);
        assertThat(conflict.status()).isEqualTo(VerificationStatus.CONFLICT);
        assertThat(grants.get("place-a").getFanpageId()).isEqualTo("page-a");

        // A concurrent approval already holds place-b: the primary-key violation becomes CONFLICT too.
        when(officials.findById("place-b")).thenReturn(Optional.empty());
        grants.put("place-b", OfficialPlaceFanpage.builder().placeId("place-b").fanpageId("page-x").verificationId("x").grantedAt(Instant.now()).build());
        assertThat(service.approve(third).status()).isEqualTo(VerificationStatus.CONFLICT);
        assertThat(grants.get("place-b").getFanpageId()).isEqualTo("page-x");
    }

    @Test
    @SuppressWarnings("unchecked")
    void pb56OnlyTheApprovalThatGrantsThePlaceAnnouncesTheTakeover() {
        var kafka = (org.springframework.kafka.core.KafkaTemplate<String, Object>) mock(org.springframework.kafka.core.KafkaTemplate.class);
        service.setKafka(kafka);
        when(fanpages.findById("page-a")).thenReturn(Optional.of(
                com.socialapp.fanpage.entity.Fanpage.builder().id("page-a").name("Highlands Q1").ownerId("owner-a").build()));
        as("owner-a", "USER");
        String granted = service.submit("page-a", new SubmitRequest("place-a", cafeEvidence())).id();
        String again = service.submit("page-a", new SubmitRequest("place-a", cafeEvidence())).id();
        as("owner-b", "USER");
        String rejected = service.submit("page-b", new SubmitRequest("place-b", cafeEvidence())).id();
        String conflict = service.submit("page-b", new SubmitRequest("place-a", cafeEvidence())).id();

        as("admin", "USER", "ADMIN");
        service.reject(rejected, "Thiếu ảnh");
        service.approve(granted);
        service.approve(conflict);   // CONFLICT: place-a already has page-a
        service.approve(again);      // APPROVED again, but no new grant

        var event = org.mockito.ArgumentCaptor.forClass(Object.class);
        verify(kafka, org.mockito.Mockito.times(1)).send(
                org.mockito.ArgumentMatchers.eq(com.socialapp.common.event.KafkaTopics.FANPAGE_TAKEOVER),
                org.mockito.ArgumentMatchers.eq("place-a"), event.capture());
        var takeover = (com.socialapp.common.event.FanpageTakeoverEvent) event.getValue();
        assertThat(takeover.verificationId()).isEqualTo(granted);
        assertThat(takeover.fanpageId()).isEqualTo("page-a");
        assertThat(takeover.fanpageName()).isEqualTo("Highlands Q1");
        assertThat(takeover.placeId()).isEqualTo("place-a");
        assertThat(takeover.approvedAt()).isEqualTo(Instant.parse("2026-11-26T00:00:00Z"));
    }

    @Test
    void ac5SectorEvidenceIsRequiredBeforeApproval() {
        as("owner-a", "USER");
        String cafeWithoutMenu = service.submit("page-a", new SubmitRequest("place-a",
                List.of(new EvidenceInput(EvidenceKind.SPACE, "m-space")))).id();
        var shop = service.submit("page-a", new SubmitRequest("shop", List.of(
                new EvidenceInput(EvidenceKind.SPACE, "m-shop"), new EvidenceInput(EvidenceKind.MENU, "m-menu"))));
        assertThat(shop.sector()).isEqualTo(BusinessSector.FASHION);
        assertThat(shop.evidenceComplete()).isFalse(); // fashion needs a catalog, not a menu
        assertThat(service.placeAccess("page-a", "place-a", "owner-a").officialForPlace()).isFalse();

        as("admin", "USER", "ADMIN");
        for (String id : List.of(cafeWithoutMenu, shop.id())) {
            assertThatThrownBy(() -> service.approve(id)).isInstanceOfSatisfying(ApiException.class,
                    ex -> assertThat(ex.getStatus().value()).isEqualTo(422));
            assertThat(stored.get(id).getStatus()).isEqualTo(VerificationStatus.PENDING);
        }
        assertThat(grants).isEmpty();

        as("owner-a", "USER");
        String fashion = service.submit("page-a", new SubmitRequest("shop", List.of(
                new EvidenceInput(EvidenceKind.SPACE, "s"), new EvidenceInput(EvidenceKind.CATALOG, "c")))).id();
        as("admin", "USER", "ADMIN");
        assertThat(service.approve(fashion).status()).isEqualTo(VerificationStatus.APPROVED);
    }

    @Test
    void evidenceInputIsValidatedAndIneligibleCategoryRejected() {
        as("owner-a", "USER");
        assertThatThrownBy(() -> service.submit("page-a", new SubmitRequest("place-a", List.of(
                new EvidenceInput(EvidenceKind.SPACE, "same"), new EvidenceInput(EvidenceKind.MENU, "same")))))
                .isInstanceOf(BadRequestException.class);
        assertThatThrownBy(() -> service.submit("page-a", new SubmitRequest("place-a", List.of(new EvidenceInput(null, "x")))))
                .isInstanceOf(BadRequestException.class);
        place("gym", "gym");
        assertThatThrownBy(() -> service.submit("page-a", new SubmitRequest("gym", cafeEvidence())))
                .isInstanceOf(BadRequestException.class);
        assertThat(BusinessSector.ofCategory("restaurant-food")).isEqualTo(BusinessSector.CAFE_FOOD);
    }

    private static List<EvidenceInput> cafeEvidence() {
        return List.of(new EvidenceInput(EvidenceKind.SPACE, "m-" + System.nanoTime()), new EvidenceInput(EvidenceKind.MENU, "m-menu"));
    }

    @Test
    void pb34_chatAccessRequiresOfficialFanpageAndManagerRole() {
        when(officials.existsByFanpageId("page-a")).thenReturn(true);
        when(officials.existsByFanpageId("page-u")).thenReturn(false);
        role("page-a", "owner-a", AdminRole.OWNER);
        role("page-u", "owner-u", AdminRole.OWNER);

        assertThat(service.chatAccess("page-a", "owner-a")).isEqualTo(new FanpageVerificationService.ChatAccess(true, true));
        role("page-a", "editor-a", AdminRole.EDITOR);
        assertThat(service.chatAccess("page-a", "editor-a").manager()).isTrue();
        assertThat(service.chatAccess("page-a", "stranger").manager()).isFalse();
        // An unverified Fanpage never gets a chat sender, whatever the caller's role.
        assertThat(service.chatAccess("page-u", "owner-u")).isEqualTo(new FanpageVerificationService.ChatAccess(false, false));
        assertThat(service.chatAccess("", "owner-a").official()).isFalse();
    }

    @Test
    void pb34_chatManagersListsCurrentManagersOfOfficialFanpageOnly() {
        when(officials.existsByFanpageId("page-a")).thenReturn(true);
        when(officials.existsByFanpageId("page-u")).thenReturn(false);
        when(admins.findByPageIdAndRoleIn(eq("page-a"), any())).thenReturn(List.of(
                PageAdmin.builder().pageId("page-a").userId("owner-a").role(AdminRole.OWNER).build(),
                PageAdmin.builder().pageId("page-a").userId("editor-a").role(AdminRole.EDITOR).build()));

        assertThat(service.chatManagers("page-a")).containsExactly("owner-a", "editor-a");
        // Not Official: nobody receives the Fanpage's chats, and fanpage roles are not even read.
        assertThat(service.chatManagers("page-u")).isEmpty();
        assertThat(service.chatManagers(" ")).isEmpty();
        verify(admins, never()).findByPageIdAndRoleIn(eq("page-u"), any());
    }

    private void role(String page, String user, AdminRole role) {
        when(admins.findByPageIdAndUserId(page, user)).thenReturn(Optional.of(PageAdmin.builder().pageId(page).userId(user).role(role).build()));
    }

    private void place(String id, String category) {
        when(places.get(id)).thenReturn(ApiResponse.success(new PlaceDirectoryClient.Place(id, id, category, "ACTIVE")));
    }

    private static void as(String user, String... roles) {
        CurrentUserContext.setForTests(user, List.of(roles));
    }
}
