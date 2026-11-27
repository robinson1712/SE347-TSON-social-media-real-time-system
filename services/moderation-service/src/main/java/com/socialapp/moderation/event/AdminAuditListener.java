package com.socialapp.moderation.event;

import com.socialapp.common.event.AdminAuditEvent;
import com.socialapp.common.event.KafkaTopics;
import com.socialapp.moderation.service.AdminAuditService;
import lombok.RequiredArgsConstructor;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;

/** Collects admin actions performed in other services (e.g. auth-service ban/unban). */
@Component
@RequiredArgsConstructor
public class AdminAuditListener {

    private final AdminAuditService auditService;

    @KafkaListener(topics = KafkaTopics.ADMIN_AUDIT, groupId = "${spring.kafka.consumer.group-id}")
    public void onAdminAudit(AdminAuditEvent event) {
        auditService.store(event);
    }
}
