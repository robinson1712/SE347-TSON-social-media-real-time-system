package com.socialapp.moderation.service;

import com.socialapp.common.event.AdminAuditEvent;
import com.socialapp.moderation.entity.AdminAuditLog;
import com.socialapp.moderation.repository.AdminAuditLogRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.UUID;

/** Writes and reads admin_audit_logs. Callers check admin rights; this class only stores. */
@Slf4j
@Service
@RequiredArgsConstructor
public class AdminAuditService {

    static final int MAX_REASON_LENGTH = 500;
    static final String SOURCE = "moderation-service";

    private final AdminAuditLogRepository repository;

    /**
     * Records an action taken in this service. Runs in its own transaction so a
     * FAILED/DENIED outcome is kept even when the caller's transaction rolls back.
     */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void recordLocal(String actorId, String action, String targetType, String targetId,
                            String outcome, String reason, String detail) {
        store(new AdminAuditEvent(UUID.randomUUID().toString(), actorId, action, targetType, targetId,
                outcome, reason, detail, SOURCE, Instant.now()));
    }

    /** Stores an audit event; a redelivered event id is ignored. */
    @Transactional
    public void store(AdminAuditEvent event) {
        if (event == null || isBlank(event.eventId()) || isBlank(event.action())
                || isBlank(event.targetType()) || isBlank(event.targetId()) || isBlank(event.outcome())) {
            log.warn("Ignoring incomplete admin audit event");
            return;
        }
        if (repository.existsById(event.eventId())) {
            return;
        }
        AdminAuditLog entry = AdminAuditLog.builder()
                .id(event.eventId())
                .actorId(isBlank(event.actorId()) ? "anonymous" : event.actorId())
                .action(event.action())
                .targetType(event.targetType())
                .targetId(event.targetId())
                .outcome(event.outcome())
                .reason(truncate(event.reason()))
                .detail(event.detail())
                .sourceService(isBlank(event.sourceService()) ? "unknown" : event.sourceService())
                .occurredAt(event.occurredAt() == null ? Instant.now() : event.occurredAt())
                .build();
        try {
            repository.saveAndFlush(entry);
        } catch (DataIntegrityViolationException duplicate) {
            // Two consumers raced on the same redelivered event: the first insert wins.
            log.debug("Admin audit event {} already stored", event.eventId());
        }
    }

    @Transactional(readOnly = true)
    public Page<AdminAuditLog> search(String actorId, String targetType, String targetId, String action,
                                      Pageable pageable) {
        return repository.search(blankToNull(actorId), blankToNull(targetType), blankToNull(targetId),
                blankToNull(action), pageable);
    }

    static String truncate(String reason) {
        if (reason == null) return null;
        String trimmed = reason.strip();
        return trimmed.length() <= MAX_REASON_LENGTH ? trimmed : trimmed.substring(0, MAX_REASON_LENGTH);
    }

    private static boolean isBlank(String value) {
        return value == null || value.isBlank();
    }

    private static String blankToNull(String value) {
        return isBlank(value) ? null : value.strip();
    }
}
