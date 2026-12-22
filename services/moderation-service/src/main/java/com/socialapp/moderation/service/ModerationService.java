package com.socialapp.moderation.service;

import com.socialapp.common.event.AdminAuditEvent;
import com.socialapp.common.event.ContentRemovedEvent;
import com.socialapp.common.event.KafkaTopics;
import com.socialapp.common.exception.BadRequestException;
import com.socialapp.common.exception.ConflictException;
import com.socialapp.common.exception.ForbiddenException;
import com.socialapp.common.exception.ResourceNotFoundException;
import com.socialapp.common.exception.UnauthorizedException;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.moderation.dto.CreateReportRequest;
import com.socialapp.moderation.dto.ResolveReportRequest;
import com.socialapp.moderation.entity.AdminAuditLog;
import com.socialapp.moderation.entity.Report;
import com.socialapp.moderation.entity.ReportStatus;
import com.socialapp.moderation.entity.ReportTargetType;
import com.socialapp.moderation.repository.ReportRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.time.Instant;
import java.util.EnumSet;
import java.util.Set;

@Slf4j
@Service
@RequiredArgsConstructor
public class ModerationService {

    private static final String ADMIN_ROLE = "ADMIN";
    /** Features removed from P0; existing reports stay readable/resolvable. */
    private static final Set<ReportTargetType> RETIRED_TARGETS =
            EnumSet.of(ReportTargetType.REEL, ReportTargetType.STORY, ReportTargetType.GROUP);

    static final String AUDIT_TARGET_REPORT = "REPORT";
    public static final String REPORT_ALREADY_RESOLVED = "REPORT_ALREADY_RESOLVED";
    public static final String DUPLICATE_PENDING_REPORT = "DUPLICATE_PENDING_REPORT";

    private final ReportRepository reportRepository;
    private final KafkaTemplate<String, Object> kafkaTemplate;
    private final AdminAuditService auditService;

    public Report createReport(CreateReportRequest request) {
        String reporterId = requireUserId();
        if (request.targetType() != null && RETIRED_TARGETS.contains(request.targetType())) {
            throw new BadRequestException("Reports on " + request.targetType() + " are no longer accepted");
        }
        if (reportRepository.existsByReporterIdAndTargetTypeAndTargetIdAndStatus(
                reporterId, request.targetType(), request.targetId(), ReportStatus.PENDING)) {
            throw new ConflictException("You already have a pending report for this target", DUPLICATE_PENDING_REPORT);
        }

        Report report = Report.builder()
                .reporterId(reporterId)
                .targetType(request.targetType())
                .targetId(request.targetId())
                .reason(request.reason())
                .description(request.description())
                .status(ReportStatus.PENDING)
                .build();

        return reportRepository.save(report);
    }

    public Page<Report> getMyReports(Pageable pageable) {
        String reporterId = requireUserId();
        return reportRepository.findByReporterIdOrderByCreatedAtDesc(reporterId, pageable);
    }

    public Page<Report> listReports(ReportStatus status, ReportTargetType targetType, Pageable pageable) {
        requireAdmin();
        if (status != null && targetType != null) {
            return reportRepository.findByStatusAndTargetTypeOrderByCreatedAtDesc(status, targetType, pageable);
        }
        if (status != null) {
            return reportRepository.findByStatusOrderByCreatedAtDesc(status, pageable);
        }
        if (targetType != null) {
            return reportRepository.findByTargetTypeOrderByCreatedAtDesc(targetType, pageable);
        }
        return reportRepository.findAllByOrderByCreatedAtDesc(pageable);
    }

    public Report getReport(String id) {
        requireAdmin();
        return getReportOrThrow(id);
    }

    /**
     * Applies an admin decision to a PENDING report exactly once. The status change is a
     * conditional UPDATE, so of two concurrent or repeated decisions only one moves the
     * report; the other gets 409 REPORT_ALREADY_RESOLVED and publishes nothing. A PENDING
     * report has no effect on content or ratings: removal happens only on REMOVE_CONTENT.
     * Every attempt (success, failure, permission denied) is written to admin_audit_logs.
     */
    @Transactional
    public Report resolveReport(String id, ResolveReportRequest request) {
        String action = auditAction(request);
        String actorId = CurrentUserContext.getUserId();
        if (actorId == null) {
            throw new UnauthorizedException("Authentication required");
        }
        if (!isAdmin()) {
            auditService.recordLocal(actorId, action, AUDIT_TARGET_REPORT, id,
                    AdminAuditEvent.OUTCOME_DENIED, null, "PERMISSION_DENIED");
            throw new ForbiddenException("Admin access required", "PERMISSION_DENIED");
        }

        Report report = reportRepository.findById(id).orElse(null);
        if (report == null) {
            auditService.recordLocal(actorId, action, AUDIT_TARGET_REPORT, id,
                    AdminAuditEvent.OUTCOME_FAILED, request.note(), "REPORT_NOT_FOUND");
            throw new ResourceNotFoundException("Report not found: " + id);
        }
        if (report.getStatus() != ReportStatus.PENDING) {
            throw alreadyResolved(actorId, action, id, request.note());
        }

        boolean remove = request.action() == ResolveReportRequest.ModerationAction.REMOVE_CONTENT;
        if (remove && RETIRED_TARGETS.contains(report.getTargetType())) {
            // No service consumes ContentRemovedEvent for retired types any more, so
            // ACTION_TAKEN would record a removal that never happens. Dismiss instead.
            auditService.recordLocal(actorId, action, AUDIT_TARGET_REPORT, id,
                    AdminAuditEvent.OUTCOME_FAILED, request.note(), "RETIRED_TARGET_TYPE");
            throw new BadRequestException("Cannot remove " + report.getTargetType()
                    + " content: this feature was removed; dismiss the report instead");
        }
        if (remove && report.getTargetType() == ReportTargetType.USER) {
            auditService.recordLocal(actorId, action, AUDIT_TARGET_REPORT, id,
                    AdminAuditEvent.OUTCOME_FAILED, request.note(), "UNSUPPORTED_USER_REMOVAL");
            throw new BadRequestException(
                    "Cannot remove a USER via content removal; ban the account in account management or dismiss the report instead");
        }

        ReportStatus newStatus = remove ? ReportStatus.ACTION_TAKEN : ReportStatus.DISMISSED;
        Instant reviewedAt = Instant.now();
        int updated = reportRepository.resolveIfPending(id, newStatus, actorId, reviewedAt, request.note());
        if (updated != 1) {
            // Another admin's decision committed between our read and this UPDATE.
            throw alreadyResolved(actorId, action, id, request.note());
        }

        report.setStatus(newStatus);
        report.setReviewedBy(actorId);
        report.setReviewedAt(reviewedAt);
        report.setResolutionNote(request.note());

        String contentRef = report.getTargetType().name() + ":" + report.getTargetId();
        afterCommit(() -> {
            // Record the committed decision first so a Kafka outage cannot lose the SUCCESS audit row.
            auditService.recordLocal(actorId, action, AUDIT_TARGET_REPORT, id,
                    AdminAuditEvent.OUTCOME_SUCCESS, request.note(), contentRef);
            if (remove) {
                ContentRemovedEvent event = new ContentRemovedEvent(
                        report.getTargetType().name(), report.getTargetId(), report.getId(),
                        report.getReason().name(), Instant.now());
                try {
                    kafkaTemplate.send(KafkaTopics.CONTENT_REMOVED, report.getTargetId(), event);
                } catch (RuntimeException ex) {
                    log.error("Could not publish content-removed event for report {} ({}): {}",
                            id, contentRef, ex.getClass().getSimpleName());
                }
            }
        });
        return report;
    }

    /** Admin-only query over admin_audit_logs, newest first. */
    public Page<AdminAuditLog> listAuditLogs(String actorId, String targetType, String targetId, String action,
                                             Pageable pageable) {
        requireAdmin();
        return auditService.search(actorId, targetType, targetId, action, pageable);
    }

    private ConflictException alreadyResolved(String actorId, String action, String reportId, String note) {
        auditService.recordLocal(actorId, action, AUDIT_TARGET_REPORT, reportId,
                AdminAuditEvent.OUTCOME_FAILED, note, REPORT_ALREADY_RESOLVED);
        return new ConflictException("Report has already been resolved", REPORT_ALREADY_RESOLVED);
    }

    private static String auditAction(ResolveReportRequest request) {
        return request != null && request.action() == ResolveReportRequest.ModerationAction.REMOVE_CONTENT
                ? "REPORT_REMOVE_CONTENT" : "REPORT_DISMISS";
    }

    // Kafka and the SUCCESS audit row must only reflect a decision that actually committed.
    private static void afterCommit(Runnable action) {
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    action.run();
                }
            });
        } else {
            action.run();
        }
    }

    private static boolean isAdmin() {
        var roles = CurrentUserContext.getRoles();
        return roles != null && roles.contains(ADMIN_ROLE);
    }

    private Report getReportOrThrow(String id) {
        return reportRepository.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("Report not found: " + id));
    }

    private String requireUserId() {
        String userId = CurrentUserContext.getUserId();
        if (userId == null) {
            throw new UnauthorizedException("Authentication required");
        }
        return userId;
    }

    /** Returns the caller's id once confirmed to hold ADMIN — convenient for stamping reviewedBy. */
    private String requireAdmin() {
        String userId = requireUserId();
        var roles = CurrentUserContext.getRoles();
        if (roles == null || !roles.contains(ADMIN_ROLE)) {
            throw new ForbiddenException("Admin access required", "PERMISSION_DENIED");
        }
        return userId;
    }
}
