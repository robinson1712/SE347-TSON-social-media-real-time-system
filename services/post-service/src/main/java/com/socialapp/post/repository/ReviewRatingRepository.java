package com.socialapp.post.repository;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.Map;
import java.util.Optional;

/** Community ratings of REVIEW posts: one current score per (REVIEW, User). */
@Repository
public class ReviewRatingRepository {
    private final JdbcTemplate jdbc;
    private final String schema;

    public ReviewRatingRepository(JdbcTemplate jdbc, @Value("${spring.flyway.default-schema}") String schema) {
        this.jdbc = jdbc;
        this.schema = PlaceSummaryRepository.schemaPrefix(schema);
    }

    /** The REVIEW with its author score and Place, whatever its publish status. */
    public Optional<Map<String, Object>> review(String id) {
        return jdbc.queryForList("select p.id, p.author_id, p.place_id, p.privacy, p.publish_status, r.author_score from "
                        + schema + "posts p join " + schema + "review_data r on r.post_id = p.id "
                        + "where p.id = ? and p.post_type = 'REVIEW'", id)
                .stream().findFirst();
    }

    /** Creates the rater's vote or replaces it: changing a score never adds a second vote. */
    public void upsert(String reviewId, String raterId, int score, Instant now) {
        jdbc.update("insert into " + schema + "community_ratings(review_post_id, rater_id, score, created_at, updated_at) "
                        + "values (?, ?, ?, ?, ?) on conflict (review_post_id, rater_id) "
                        + "do update set score = excluded.score, updated_at = excluded.updated_at",
                reviewId, raterId, score, Timestamp.from(now), Timestamp.from(now));
    }

    /** Vote count and exact average (no intermediate rounding); average is null when n = 0. */
    public Stats stats(String reviewId) {
        return jdbc.queryForObject("select count(*) as n, avg(score::double precision) as average from "
                        + schema + "community_ratings where review_post_id = ?",
                (rs, row) -> new Stats(rs.getInt("n"), rs.getObject("average", Double.class)), reviewId);
    }

    public Optional<Integer> score(String reviewId, String raterId) {
        return jdbc.queryForList("select score from " + schema + "community_ratings where review_post_id = ? and rater_id = ?",
                Integer.class, reviewId, raterId).stream().findFirst();
    }

    public long summaryVersion(String placeId) {
        return jdbc.queryForList("select summary_version from " + schema + "place_rating_summary where place_id = ?",
                Long.class, placeId).stream().findFirst().orElse(1L);
    }

    public Optional<Map<String, Object>> replay(String actor, String operation, String key) {
        return jdbc.queryForList("select request_hash, response_body::text as body from " + schema
                        + "post_idempotency where actor_id = ? and operation = ? and request_key = ?", actor, operation, key)
                .stream().findFirst();
    }

    public void remember(String actor, String operation, String key, String hash, String json) {
        jdbc.update("insert into " + schema + "post_idempotency(actor_id, operation, request_key, request_hash, response_status, response_body) "
                + "values (?, ?, ?, ?, 200, ?::jsonb)", actor, operation, key, hash, json);
    }

    public void lock(String key) {
        jdbc.query("select pg_advisory_xact_lock(hashtextextended(?, 0))", rs -> {}, key);
    }

    public record Stats(int count, Double average) {}
}
