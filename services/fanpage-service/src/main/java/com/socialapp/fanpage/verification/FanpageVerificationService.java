package com.socialapp.fanpage.verification;

import com.socialapp.common.exception.ApiException;
import com.socialapp.common.exception.BadRequestException;
import com.socialapp.common.exception.ConflictException;
import com.socialapp.common.exception.ForbiddenException;
import com.socialapp.common.exception.ResourceNotFoundException;
import com.socialapp.common.exception.ServiceUnavailableException;
import com.socialapp.common.exception.UnauthorizedException;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.fanpage.entity.AdminRole;
import com.socialapp.fanpage.entity.PageAdmin;
import com.socialapp.fanpage.repository.FanpageRepository;
import com.socialapp.fanpage.repository.PageAdminRepository;
import com.socialapp.fanpage.verification.VerificationModel.BusinessSector;
import com.socialapp.fanpage.verification.VerificationModel.EvidenceKind;
import com.socialapp.fanpage.verification.VerificationModel.VerificationStatus;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * PB-31: a Fanpage applies to become the Official Fanpage of exactly one Place (branch).
 * Submitting never grants anything; only an admin approval of a request whose sector
 * evidence is complete creates the grant, and the grant table allows one Fanpage per Place.
 */
@Service
public class FanpageVerificationService {
    static final int MAX_EVIDENCE = 10;
    private static final Set<AdminRole> SUBMITTERS = EnumSet.of(AdminRole.OWNER, AdminRole.ADMIN);
    private static final Set<AdminRole> MANAGERS = EnumSet.of(AdminRole.OWNER, AdminRole.ADMIN, AdminRole.EDITOR);

    private final FanpageVerificationRepository verifications;
    private final OfficialPlaceFanpageRepository officials;
    private final FanpageRepository fanpages;
    private final PageAdminRepository admins;
    private final PlaceDirectoryClient placeDirectory;
    private final TransactionTemplate transactions;
    private final Clock clock;
    private org.springframework.kafka.core.KafkaTemplate<String, Object> kafka;

    /** Optional: without Kafka (unit tests) approvals simply do not announce takeovers. */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    void setKafka(org.springframework.kafka.core.KafkaTemplate<String, Object> kafka) {
        this.kafka = kafka;
    }

    @org.springframework.beans.factory.annotation.Autowired
    public FanpageVerificationService(FanpageVerificationRepository verifications, OfficialPlaceFanpageRepository officials,
                                      FanpageRepository fanpages, PageAdminRepository admins,
                                      PlaceDirectoryClient placeDirectory, TransactionTemplate transactions) {
        this(verifications, officials, fanpages, admins, placeDirectory, transactions, Clock.systemUTC());
    }

    FanpageVerificationService(FanpageVerificationRepository verifications, OfficialPlaceFanpageRepository officials,
                               FanpageRepository fanpages, PageAdminRepository admins,
                               PlaceDirectoryClient placeDirectory, TransactionTemplate transactions, Clock clock) {
        this.verifications = verifications;
        this.officials = officials;
        this.fanpages = fanpages;
        this.admins = admins;
        this.placeDirectory = placeDirectory;
        this.transactions = transactions;
        this.clock = clock;
    }

    public record EvidenceInput(EvidenceKind kind, String mediaId) {}

    public record SubmitRequest(String placeId, List<EvidenceInput> evidence) {}

    public record View(String id, String fanpageId, String placeId, String requesterId, BusinessSector sector,
                       VerificationStatus status, List<EvidenceInput> evidence, Set<EvidenceKind> requiredEvidence,
                       boolean evidenceComplete, String decisionReason, Instant createdAt, Instant decidedAt) {
        /** Alias of {@code requesterId} for clients that call the submitter the applicant. */
        @com.fasterxml.jackson.annotation.JsonProperty("applicantId")
        public String applicantId() {
            return requesterId;
        }

        @com.fasterxml.jackson.annotation.JsonProperty("evidenceMediaIds")
        public List<String> evidenceMediaIds() {
            return evidence.stream().map(EvidenceInput::mediaId).toList();
        }

        @com.fasterxml.jackson.annotation.JsonProperty("rejectionReason")
        public String rejectionReason() {
            return status == VerificationStatus.REJECTED ? decisionReason : null;
        }

        @com.fasterxml.jackson.annotation.JsonProperty("reviewedAt")
        public Instant reviewedAt() {
            return decidedAt;
        }

        @com.fasterxml.jackson.annotation.JsonProperty("updatedAt")
        public Instant updatedAt() {
            return decidedAt != null ? decidedAt : createdAt;
        }

        static View of(FanpageVerification v) {
            return new View(v.getId(), v.getFanpageId(), v.getPlaceId(), v.getRequesterId(), v.getSector(), v.getStatus(),
                    v.getEvidence().stream().map(e -> new EvidenceInput(e.getKind(), e.getMediaId())).toList(),
                    v.getSector().required(), v.evidenceComplete(), v.getDecisionReason(), v.getCreatedAt(), v.getDecidedAt());
        }
    }

    /** Internal answer for PB-27 / PB-21: is this Fanpage official for that Place, and does the user manage it. */
    public record PlaceAccess(boolean officialForPlace, boolean manager) {}

    /** Whether userId may open chat requests on behalf of fanpageId (PB-34). */
    public record ChatAccess(boolean official, boolean manager) {}

    /** AC1 / AC5: stores a PENDING request bound to one Place; grants nothing. */
    public View submit(String fanpageId, SubmitRequest request) {
        String actor = requireUser();
        if (!fanpages.existsById(fanpageId)) throw new ResourceNotFoundException("Fanpage not found: " + fanpageId);
        if (!hasRole(fanpageId, actor, SUBMITTERS)) {
            throw new ForbiddenException("Only the owner or an admin of the Fanpage may request verification");
        }
        if (request == null || request.placeId() == null || request.placeId().isBlank()) {
            throw new BadRequestException("placeId is required");
        }
        BusinessSector sector = sectorOf(request.placeId());
        List<FanpageVerification.Evidence> evidence = validEvidence(request.evidence());
        return transactions.execute(status -> {
            if (verifications.existsByFanpageIdAndPlaceIdAndStatus(fanpageId, request.placeId(), VerificationStatus.PENDING)) {
                throw new ConflictException("A pending verification already exists for this Fanpage and Place");
            }
            return View.of(verifications.save(FanpageVerification.builder()
                    .fanpageId(fanpageId)
                    .placeId(request.placeId())
                    .requesterId(actor)
                    .sector(sector)
                    .evidence(evidence)
                    .createdAt(clock.instant())
                    .build()));
        });
    }

    /** AC2 / AC4 / AC5. Returns the decided request; status CONFLICT when the Place already has an Official Fanpage. */
    public View approve(String verificationId) {
        String adminId = requireAdmin();
        boolean[] granted = {false};
        View decided;
        try {
            decided = transactions.execute(status -> {
                FanpageVerification verification = pending(verificationId);
                if (!verification.evidenceComplete()) {
                    throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY,
                            "Evidence incomplete for " + verification.getSector() + ": requires " + verification.getSector().required());
                }
                var current = officials.findById(verification.getPlaceId());
                if (current.isPresent() && !current.get().getFanpageId().equals(verification.getFanpageId())) {
                    return View.of(decide(verification, VerificationStatus.CONFLICT, adminId,
                            "Place already has an Official Fanpage"));
                }
                if (current.isEmpty()) {
                    granted[0] = true;
                    officials.saveAndFlush(OfficialPlaceFanpage.builder()
                            .placeId(verification.getPlaceId())
                            .fanpageId(verification.getFanpageId())
                            .verificationId(verification.getId())
                            .grantedAt(clock.instant())
                            .build());
                }
                return View.of(decide(verification, VerificationStatus.APPROVED, adminId, null));
            });
        } catch (DataIntegrityViolationException concurrentGrant) {
            // Another approval granted the same Place first; the primary key kept it unique.
            return transactions.execute(status -> View.of(decide(pending(verificationId), VerificationStatus.CONFLICT,
                    adminId, "Place already has an Official Fanpage")));
        }
        if (granted[0] && decided != null && decided.status() == VerificationStatus.APPROVED) {
            announceTakeover(decided);
        }
        return decided;
    }

    /**
     * PB-56: after the grant is committed, tell post-service so earlier REVIEW authors of the Place
     * are notified. Sent only for the approval that created the Official grant.
     */
    private void announceTakeover(View approved) {
        if (kafka == null) return;
        String name = fanpages.findById(approved.fanpageId()).map(com.socialapp.fanpage.entity.Fanpage::getName).orElse(null);
        kafka.send(com.socialapp.common.event.KafkaTopics.FANPAGE_TAKEOVER, approved.placeId(),
                new com.socialapp.common.event.FanpageTakeoverEvent(approved.id(), approved.fanpageId(), name,
                        approved.placeId(), approved.decidedAt() != null ? approved.decidedAt() : clock.instant()));
    }

    /** AC2: a rejection needs a reason, grants nothing and is visible to the Fanpage managers. */
    public View reject(String verificationId, String reason) {
        String adminId = requireAdmin();
        if (reason == null || reason.isBlank()) throw new BadRequestException("A rejection reason is required");
        if (reason.length() > 1000) throw new BadRequestException("Rejection reason exceeds 1000 characters");
        return transactions.execute(status ->
                View.of(decide(pending(verificationId), VerificationStatus.REJECTED, adminId, reason.trim())));
    }

    /** Requests of one Fanpage with their result, for its managers. */
    public Page<View> listForFanpage(String fanpageId, Pageable pageable) {
        String actor = requireUser();
        if (!hasRole(fanpageId, actor, MANAGERS)) throw new ForbiddenException("Only Fanpage managers may see its verifications");
        return verifications.findByFanpageIdOrderByCreatedAtDesc(fanpageId, pageable).map(View::of);
    }

    /** One request, for an admin, its submitter, or a manager of its Fanpage. */
    public View get(String verificationId) {
        String actor = requireUser();
        FanpageVerification verification = verifications.findById(verificationId)
                .orElseThrow(() -> new ResourceNotFoundException("Verification not found: " + verificationId));
        List<String> roles = CurrentUserContext.getRoles();
        boolean admin = roles != null && roles.contains("ADMIN");
        if (!admin && !actor.equals(verification.getRequesterId())
                && !hasRole(verification.getFanpageId(), actor, MANAGERS)) {
            throw new ForbiddenException("Not allowed to see this verification");
        }
        return View.of(verification);
    }

    /** The caller's own requests, newest first. */
    public Page<View> listMine(Pageable pageable) {
        return verifications.findByRequesterIdOrderByCreatedAtDesc(requireUser(), pageable).map(View::of);
    }

    /** Admin review queue. */
    public Page<View> listByStatus(VerificationStatus status, Pageable pageable) {
        requireAdmin();
        return verifications.findByStatusOrderByCreatedAtAsc(status == null ? VerificationStatus.PENDING : status, pageable)
                .map(View::of);
    }

    /** Internal: the Places this Fanpage is the Official Fanpage of. */
    public List<String> officialPlaces(String fanpageId) {
        return officials.placeIdsOf(fanpageId);
    }

    public PlaceAccess placeAccess(String fanpageId, String placeId, String userId) {
        boolean official = placeId != null && officials.findById(placeId)
                .map(grant -> grant.getFanpageId().equals(fanpageId)).orElse(false);
        boolean manager = userId != null && !userId.isBlank() && hasRole(fanpageId, userId, MANAGERS);
        return new PlaceAccess(official, manager);
    }

    public ChatAccess chatAccess(String fanpageId, String userId) {
        boolean official = fanpageId != null && !fanpageId.isBlank() && officials.existsByFanpageId(fanpageId);
        boolean manager = official && userId != null && !userId.isBlank() && hasRole(fanpageId, userId, MANAGERS);
        return new ChatAccess(official, manager);
    }

    /**
     * PB-34: the users who currently answer chats for fanpageId (OWNER/ADMIN/EDITOR). Empty while the
     * Fanpage is not Official, so a removed manager or an unverified page receives nothing.
     */
    public List<String> chatManagers(String fanpageId) {
        if (fanpageId == null || fanpageId.isBlank() || !officials.existsByFanpageId(fanpageId)) {
            return List.of();
        }
        return admins.findByPageIdAndRoleIn(fanpageId, MANAGERS).stream()
                .map(PageAdmin::getUserId).distinct().toList();
    }

    private FanpageVerification decide(FanpageVerification verification, VerificationStatus status, String adminId, String reason) {
        verification.setStatus(status);
        verification.setDecidedBy(adminId);
        verification.setDecidedAt(clock.instant());
        verification.setDecisionReason(reason);
        return verifications.save(verification);
    }

    private FanpageVerification pending(String id) {
        FanpageVerification verification = verifications.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("Verification not found: " + id));
        if (verification.getStatus() != VerificationStatus.PENDING) {
            throw new ConflictException("Verification already decided: " + verification.getStatus());
        }
        return verification;
    }

    private BusinessSector sectorOf(String placeId) {
        PlaceDirectoryClient.Place place;
        try {
            var response = placeDirectory.get(placeId);
            place = response == null ? null : response.data();
        } catch (RuntimeException failure) {
            for (Throwable cause = failure; cause != null; cause = cause.getCause()) {
                if (cause instanceof feign.FeignException feign && feign.status() == 404) {
                    throw new ResourceNotFoundException("Place not found: " + placeId);
                }
            }
            throw new ServiceUnavailableException("Cannot verify the Place right now; please retry");
        }
        if (place == null || !placeId.equals(place.id())) throw new ResourceNotFoundException("Place not found: " + placeId);
        BusinessSector sector = BusinessSector.ofCategory(place.primaryCategoryId());
        if (sector == null) throw new BadRequestException("Place category is not eligible for Fanpage verification");
        return sector;
    }

    private static List<FanpageVerification.Evidence> validEvidence(List<EvidenceInput> input) {
        List<FanpageVerification.Evidence> evidence = new ArrayList<>();
        if (input == null) return evidence;
        if (input.size() > MAX_EVIDENCE) throw new BadRequestException("At most " + MAX_EVIDENCE + " evidence photos");
        Set<String> seen = new HashSet<>();
        for (EvidenceInput item : input) {
            if (item == null || item.kind() == null || item.mediaId() == null || item.mediaId().isBlank()
                    || item.mediaId().length() > 255) {
                throw new BadRequestException("Each evidence item needs a kind and a mediaId");
            }
            if (!seen.add(item.mediaId())) throw new BadRequestException("Duplicate evidence mediaId");
            evidence.add(new FanpageVerification.Evidence(item.kind(), item.mediaId()));
        }
        return evidence;
    }

    private boolean hasRole(String fanpageId, String userId, Set<AdminRole> roles) {
        return admins.findByPageIdAndUserId(fanpageId, userId).map(admin -> roles.contains(admin.getRole())).orElse(false);
    }

    private static String requireUser() {
        String userId = CurrentUserContext.getUserId();
        if (userId == null || userId.isBlank()) throw new UnauthorizedException("Authentication required");
        return userId;
    }

    private static String requireAdmin() {
        String userId = requireUser();
        List<String> roles = CurrentUserContext.getRoles();
        if (roles == null || !roles.contains("ADMIN")) throw new ForbiddenException("Admin role required");
        return userId;
    }
}
