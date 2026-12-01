package com.socialapp.post.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.event.FanpageTakeoverEvent;
import com.socialapp.common.event.PlaceProposalNotificationEvent;
import com.socialapp.post.repository.PlaceSummaryRepository;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * PB-56: when an Official Fanpage takes over a Place, each account that had a published REVIEW
 * there before the approval gets one notification, delivered through {@code post_outbox} like the
 * other Place notifications.
 *
 * <ul>
 *   <li>Recipients: distinct authors of REVIEW posts at exactly this Place that were PUBLISHED no
 *       later than the approval. SHAREs, unpublished REVIEWs and REVIEWs at other Places never qualify.</li>
 *   <li>Idempotency: the event id is derived from (verificationId, recipient) and existing ids are
 *       skipped, so a redelivered event or a restarted consumer adds nothing; notification-service
 *       also drops ids it already stored.</li>
 *   <li>Privacy: the event names the Place only. No REVIEW id, visibility, score or other author.</li>
 *   <li>Ownership: nothing here writes to posts or review data.</li>
 * </ul>
 */
@Service
public class FanpageTakeoverNotifier {

    static final String NOTIFICATION_TYPE = "FANPAGE_TAKEOVER";

    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    private final String schema;

    public FanpageTakeoverNotifier(JdbcTemplate jdbc, ObjectMapper mapper,
                                   @Value("${spring.flyway.default-schema:public}") String schema) {
        this.jdbc = jdbc;
        this.mapper = mapper;
        this.schema = PlaceSummaryRepository.schemaPrefix(schema);
    }

    /** Returns how many new outbox rows were written (0 on a replay). */
    @Transactional
    public int enqueue(FanpageTakeoverEvent event) {
        if (event == null || blank(event.verificationId()) || blank(event.placeId())) {
            return 0;
        }
        Instant approvedAt = event.approvedAt() != null ? event.approvedAt() : Instant.now();
        List<String> authors = jdbc.queryForList(
                "select distinct author_id from " + schema + "posts "
                        + "where place_id = ? and post_type = 'REVIEW' and publish_status = 'PUBLISHED' "
                        + "and published_at <= ? order by author_id",
                String.class, event.placeId(), Timestamp.from(approvedAt));
        int written = 0;
        for (String author : authors) {
            UUID eventId = eventId(event.verificationId(), author);
            var notification = new PlaceProposalNotificationEvent(eventId.toString(), author, null, NOTIFICATION_TYPE,
                    "PLACE", event.placeId(), null, event.placeId(), null, null, event.fanpageName(), null, approvedAt);
            written += jdbc.update("insert into " + schema + "post_outbox(event_id, event_type, aggregate_id, payload) "
                            + "values (?, 'PLACE_PROPOSAL_NOTIFICATION', ?, cast(? as jsonb)) on conflict (event_id) do nothing",
                    eventId, event.placeId(), json(notification));
        }
        return written;
    }

    static UUID eventId(String verificationId, String recipientId) {
        return UUID.nameUUIDFromBytes((NOTIFICATION_TYPE + ":" + verificationId + ":" + recipientId)
                .getBytes(StandardCharsets.UTF_8));
    }

    private String json(Object value) {
        try {
            return mapper.writeValueAsString(value);
        } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
            throw new IllegalStateException("Cannot serialize takeover notification", e);
        }
    }

    private static boolean blank(String value) {
        return value == null || value.isBlank();
    }
}
