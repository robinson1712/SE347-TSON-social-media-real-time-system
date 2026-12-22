package com.socialapp.fanpage.admin;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.exception.BadRequestException;
import com.socialapp.common.exception.ConflictException;
import com.socialapp.common.exception.ForbiddenException;
import com.socialapp.common.exception.ResourceNotFoundException;
import com.socialapp.common.exception.UnauthorizedException;
import com.socialapp.common.exception.ApiException;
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
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;

/**
 * PB-47: platform-admin decisions on Fanpage ownership and disputed Places.
 *
 * <ul>
 *   <li>AC1: a dispute records both parties and evidence; opening it grants nothing.</li>
 *   <li>AC2: only a platform ADMIN can transfer OWNER; the previous owner stays as ADMIN, so no access is lost silently.</li>
 *   <li>AC3: a decision touches only the Official grant of the Place. It never deletes REVIEW or other user content.</li>
 *   <li>AC4: after AWARD_REQUESTER the requester is the only Official Fanpage; the other Fanpage's managers lose
 *       the official right because the grant row has moved.</li>
 *   <li>AC5: every decision is audited with before and after states; the page, dispute and grant rows are locked,
 *       a decided dispute cannot be decided again, and an owner transfer requires the expected current owner.</li>
 * </ul>
 */
@Service
public class FanpageAdminService {
    static final int MAX_EVIDENCE = 10;

    private final FanpageRepository fanpages;
    private final PageAdminRepository pageAdmins;
    private final OfficialPlaceFanpageRepository officials;
    private final FanpageVerificationRepository verifications;
    private final FanpageDisputeRepository disputes;
    private final AdminAuditRepository audits;
    private final ObjectMapper mapper;
    private final Clock clock;

    @org.springframework.beans.factory.annotation.Autowired
    public FanpageAdminService(FanpageRepository fanpages, PageAdminRepository pageAdmins,
                               OfficialPlaceFanpageRepository officials, FanpageVerificationRepository verifications,
                               FanpageDisputeRepository disputes, AdminAuditRepository audits, ObjectMapper mapper) {
        this(fanpages, pageAdmins, officials, verifications, disputes, audits, mapper, Clock.systemUTC());
    }

    FanpageAdminService(FanpageRepository fanpages, PageAdminRepository pageAdmins, OfficialPlaceFanpageRepository officials,
                        FanpageVerificationRepository verifications, FanpageDisputeRepository disputes,
                        AdminAuditRepository audits, ObjectMapper mapper, Clock clock) {
        this.fanpages = fanpages;
        this.pageAdmins = pageAdmins;
        this.officials = officials;
        this.verifications = verifications;
        this.disputes = disputes;
        this.audits = audits;
        this.mapper = mapper;
        this.clock = clock;
    }

    public record OwnerTransferRequest(String newOwnerId, String expectedOwnerId, String reason) {}
    public record OpenDisputeRequest(String placeId, String requesterFanpageId, List<String> evidenceMediaIds, String reason) {}
    public record ResolveDisputeRequest(DisputeDecision decision, String reason) {}

    public record DisputeView(String id, String placeId, String currentFanpageId, String requesterFanpageId,
                              DisputeStatus status, DisputeDecision decision, List<String> evidenceMediaIds,
                              String openedBy, Instant openedAt, String decidedBy, Instant decidedAt, String decisionReason) {}

    public record OwnerTransferCommand(String newOwnerUserId, String demotePreviousOwnerTo, String reason) {}

    /** Resource-style transfer: reads the current owner itself and lets the caller choose the previous owner's new role. */
    @Transactional
    public Map<String, Object> transferOwner(String pageId, OwnerTransferCommand command) {
        requireAdmin();
        if (command == null) throw new BadRequestException("Transfer request is required");
        AdminRole demoteTo;
        String requested = command.demotePreviousOwnerTo() == null ? "ADMIN" : command.demotePreviousOwnerTo().trim().toUpperCase();
        if (requested.equals("ADMIN")) demoteTo = AdminRole.ADMIN;
        else if (requested.equals("EDITOR")) demoteTo = AdminRole.EDITOR;
        else throw new BadRequestException("demotePreviousOwnerTo must be ADMIN or EDITOR");
        String current = fanpages.findById(pageId)
                .orElseThrow(() -> new ResourceNotFoundException("Fanpage not found: " + pageId)).getOwnerId();
        return transfer(pageId, new OwnerTransferRequest(command.newOwnerUserId(), current, command.reason()), demoteTo);
    }

    @Transactional
    public Map<String, Object> transferOwner(String pageId, OwnerTransferRequest request) {
        return transfer(pageId, request, AdminRole.ADMIN);
    }

    private Map<String, Object> transfer(String pageId, OwnerTransferRequest request, AdminRole demoteTo) {
        String actor = requireAdmin();
        if (request == null) throw new BadRequestException("Transfer request is required");
        String newOwner = requireId(request.newOwnerId(), "newOwnerId");
        String expectedOwner = requireId(request.expectedOwnerId(), "expectedOwnerId");
        String reason = requireReason(request.reason());

        Fanpage page = fanpages.findByIdForUpdate(pageId)
                .orElseThrow(() -> new ResourceNotFoundException("Fanpage not found: " + pageId));
        // AC5: the caller names the owner it saw; a stale or repeated command cannot overwrite a newer owner.
        if (!expectedOwner.equals(page.getOwnerId())) {
            throw new ConflictException("Fanpage owner changed; reload before transferring", "OWNER_CHANGED");
        }
        if (newOwner.equals(page.getOwnerId())) {
            throw new BadRequestException("The new owner is already the owner of this Fanpage");
        }

        String previousOwner = page.getOwnerId();
        Instant now = clock.instant();
        Map<String, Object> before = new LinkedHashMap<>();
        before.put("ownerId", previousOwner);
        before.put("ownerRole", pageAdmins.findByPageIdAndUserId(pageId, previousOwner)
                .map(row -> row.getRole().name()).orElse(null));

        // The previous owner keeps access as ADMIN.
        PageAdmin previous = pageAdmins.findByPageIdAndUserId(pageId, previousOwner)
                .orElseGet(() -> PageAdmin.builder().pageId(pageId).userId(previousOwner).addedAt(now).build());
        previous.setRole(demoteTo);
        pageAdmins.save(previous);

        PageAdmin next = pageAdmins.findByPageIdAndUserId(pageId, newOwner)
                .orElseGet(() -> PageAdmin.builder().pageId(pageId).userId(newOwner).addedAt(now).build());
        next.setRole(AdminRole.OWNER);
        pageAdmins.save(next);

        page.setOwnerId(newOwner);
        fanpages.save(page);

        Map<String, Object> after = new LinkedHashMap<>();
        after.put("ownerId", newOwner);
        after.put("ownerRole", AdminRole.OWNER.name());
        after.put("previousOwnerId", previousOwner);
        after.put("previousOwnerRole", demoteTo.name());
        audit("OWNER_TRANSFER", actor, "FANPAGE", pageId, before, after, reason, now);
        Map<String, Object> view = new LinkedHashMap<>(after);
        view.put("pageId", pageId);
        view.put("newOwnerId", newOwner);
        view.put("previousOwnerNewRole", demoteTo.name());
        view.put("transferredBy", actor);
        view.put("reason", reason);
        view.put("transferredAt", now.toString());
        return view;
    }

    @Transactional
    public DisputeView openDispute(OpenDisputeRequest request) {
        String actor = requireAdmin();
        if (request == null) throw new BadRequestException("Dispute request is required");
        String placeId = requireId(request.placeId(), "placeId");
        String requester = requireId(request.requesterFanpageId(), "requesterFanpageId");
        String reason = requireReason(request.reason());
        List<String> evidence = evidence(request.evidenceMediaIds());

        if (!fanpages.existsById(requester)) throw new ResourceNotFoundException("Requester Fanpage not found");
        String current = officials.findById(placeId).map(OfficialPlaceFanpage::getFanpageId).orElse(null);
        if (requester.equals(current)) {
            throw new BadRequestException("The requester already holds the Official grant of this Place");
        }
        if (disputes.existsByPlaceIdAndRequesterFanpageIdAndStatus(placeId, requester, DisputeStatus.OPEN)) {
            throw new ConflictException("An open dispute already exists for this Place and requester", "DISPUTE_ALREADY_OPEN");
        }

        Instant now = clock.instant();
        FanpageDispute dispute = FanpageDispute.builder()
                .id(java.util.UUID.randomUUID().toString())
                .placeId(placeId)
                .currentFanpageId(current)
                .requesterFanpageId(requester)
                .status(DisputeStatus.OPEN)
                .openedBy(actor)
                .openedAt(now)
                .evidenceMediaIds(new ArrayList<>(evidence))
                .build();
        disputes.save(dispute);
        audit("DISPUTE_OPEN", actor, "DISPUTE", dispute.getId(), null,
                Map.of("placeId", placeId, "currentFanpageId", current == null ? "" : current,
                        "requesterFanpageId", requester, "status", "OPEN"), reason, now);
        return view(dispute);
    }

    @Transactional
    public DisputeView resolveDispute(String disputeId, ResolveDisputeRequest request) {
        String actor = requireAdmin();
        if (request == null || request.decision() == null) throw new BadRequestException("A decision is required");
        String reason = requireReason(request.reason());

        // Lock order is always dispute first, then the Official grant, so concurrent decisions cannot deadlock.
        FanpageDispute dispute = disputes.findByIdForUpdate(disputeId)
                .orElseThrow(() -> new ResourceNotFoundException("Dispute not found: " + disputeId));
        if (dispute.getStatus() != DisputeStatus.OPEN) {
            throw new ConflictException("Dispute already decided: " + dispute.getDecision(), "DISPUTE_ALREADY_DECIDED");
        }
        var grant = officials.findByPlaceIdForUpdate(dispute.getPlaceId());
        String currentNow = grant.map(OfficialPlaceFanpage::getFanpageId).orElse(null);
        // AC5: never decide on a grant that changed after the case was opened.
        if (!Objects.equals(currentNow, dispute.getCurrentFanpageId())) {
            throw new ConflictException("The Official grant changed after this dispute was opened; reopen the case",
                    "OFFICIAL_CHANGED");
        }

        Instant now = clock.instant();
        String afterFanpage;
        if (request.decision() == DisputeDecision.AWARD_REQUESTER) {
            String requester = dispute.getRequesterFanpageId();
            var approved = verifications.findFirstByFanpageIdAndPlaceIdAndStatusOrderByDecidedAtDesc(
                    requester, dispute.getPlaceId(), VerificationStatus.APPROVED);
            if (approved.isEmpty()) {
                // AC4: while another Fanpage is Official, approve() parks the requester's request as CONFLICT after
                // checking its evidence. The admin's AWARD decision is the review that settles that conflict.
                var conflicted = verifications.findFirstByFanpageIdAndPlaceIdAndStatusOrderByDecidedAtDesc(
                        requester, dispute.getPlaceId(), VerificationStatus.CONFLICT);
                if (conflicted.isPresent() && conflicted.get().evidenceComplete()) {
                    FanpageVerification settled = conflicted.get();
                    settled.setStatus(VerificationStatus.APPROVED);
                    settled.setDecidedBy(actor);
                    settled.setDecidedAt(now);
                    settled.setDecisionReason("Awarded by dispute " + disputeId + ": " + reason);
                    approved = Optional.of(verifications.save(settled));
                }
            }
            if (approved.isEmpty()) {
                throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY,
                        "Requester has no approved or evidence-complete verification for this Place");
            }
            grant.ifPresent(existing -> {
                officials.delete(existing);
                officials.flush(); // delete before insert: both rows share the Place primary key
            });
            officials.saveAndFlush(OfficialPlaceFanpage.builder().placeId(dispute.getPlaceId())
                    .fanpageId(requester).verificationId(approved.get().getId()).grantedAt(now).build());
            afterFanpage = requester;
        } else {
            if (grant.isEmpty()) {
                throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "No Official Fanpage to revoke for this Place");
            }
            officials.delete(grant.get());
            officials.flush();
            afterFanpage = null;
        }

        dispute.setStatus(DisputeStatus.RESOLVED);
        dispute.setDecision(request.decision());
        dispute.setDecidedBy(actor);
        dispute.setDecidedAt(now);
        dispute.setDecisionReason(reason);
        disputes.save(dispute);
        audit("DISPUTE_RESOLVE", actor, "DISPUTE", disputeId,
                Map.of("officialFanpageId", currentNow == null ? "" : currentNow),
                Map.of("officialFanpageId", afterFanpage == null ? "" : afterFanpage, "decision", request.decision().name()),
                reason, now);
        return view(dispute);
    }

    @Transactional(readOnly = true)
    public Page<DisputeView> listOpenDisputes(Pageable pageable) {
        requireAdmin();
        return disputes.findByStatusOrderByOpenedAtAsc(DisputeStatus.OPEN, pageable).map(FanpageAdminService::view);
    }

    private void audit(String action, String actor, String targetType, String targetId, Map<String, ?> before,
                       Map<String, ?> after, String reason, Instant at) {
        audits.save(AdminAuditEntry.of(action, actor, targetType, targetId, json(before), json(after), reason, at));
    }

    private String json(Map<String, ?> state) {
        if (state == null) return null;
        try {
            return mapper.writeValueAsString(state);
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException(ex);
        }
    }

    private static DisputeView view(FanpageDispute dispute) {
        return new DisputeView(dispute.getId(), dispute.getPlaceId(), dispute.getCurrentFanpageId(),
                dispute.getRequesterFanpageId(), dispute.getStatus(), dispute.getDecision(),
                List.copyOf(dispute.getEvidenceMediaIds()), dispute.getOpenedBy(), dispute.getOpenedAt(),
                dispute.getDecidedBy(), dispute.getDecidedAt(), dispute.getDecisionReason());
    }

    static List<String> evidence(List<String> mediaIds) {
        List<String> result = new ArrayList<>();
        if (mediaIds == null) return result;
        if (mediaIds.size() > MAX_EVIDENCE) throw new BadRequestException("At most " + MAX_EVIDENCE + " evidence files");
        Set<String> seen = new java.util.HashSet<>();
        for (String id : mediaIds) {
            if (id == null || id.isBlank() || id.length() > 255) throw new BadRequestException("Invalid evidence mediaId");
            if (!seen.add(id)) throw new BadRequestException("Duplicate evidence mediaId");
            result.add(id.strip());
        }
        return result;
    }

    private static String requireAdmin() {
        String userId = CurrentUserContext.getUserId();
        if (userId == null || userId.isBlank()) throw new UnauthorizedException("Authentication required");
        List<String> roles = CurrentUserContext.getRoles();
        if (roles == null || !roles.contains("ADMIN")) throw new ForbiddenException("Admin role required");
        return userId;
    }

    private static String requireId(String value, String field) {
        if (value == null || value.isBlank() || value.length() > 255) throw new BadRequestException("Invalid " + field);
        return value.strip();
    }

    private static String requireReason(String reason) {
        if (reason == null || reason.isBlank()) throw new BadRequestException("A reason is required");
        if (reason.length() > 1000) throw new BadRequestException("Reason exceeds 1000 characters");
        return reason.strip();
    }
}
