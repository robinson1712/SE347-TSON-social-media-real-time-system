package com.socialapp.post.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.event.KafkaTopics;
import com.socialapp.common.event.PostCreatedEvent;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.util.concurrent.TimeUnit;

/** At-least-once delivery. The legacy feed consumer deduplicates Post IDs. */
@Component
public class PostOutboxPublisher {
    private final JdbcTemplate jdbc;
    private final KafkaTemplate<String, Object> kafka;
    private final ObjectMapper mapper;
    private final String table;

    public PostOutboxPublisher(JdbcTemplate jdbc, KafkaTemplate<String, Object> kafka, ObjectMapper mapper,
                               @Value("${spring.flyway.default-schema}") String schema) {
        this.jdbc = jdbc;
        this.kafka = kafka;
        this.mapper = mapper;
        this.table = "\"" + schema.replace("\"", "\"\"") + "\".post_outbox";
    }

    @Scheduled(fixedDelayString = "${post.outbox.delay-ms:5000}")
    @Transactional
    public void publish() throws Exception {
        var batch = jdbc.queryForList("select event_id,aggregate_id,payload::text as body from " + table
                + " where published_at is null and event_type='POST_CREATED' order by created_at,event_id limit 20 for update skip locked");
        for (var row : batch) {
            var event = mapper.readValue((String) row.get("body"), PostCreatedEvent.class);
            kafka.send(KafkaTopics.POST_CREATED, (String) row.get("aggregate_id"), event).get(10, TimeUnit.SECONDS);
            jdbc.update("update " + table + " set published_at=current_timestamp where event_id=?", row.get("event_id"));
        }
    }
}
