package com.socialapp.post.repository;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * PB-32: storage for Official Fanpage replies to REVIEWs and for the information a Fanpage
 * declares about its Place. Both are kept apart from the canonical Place row and from the
 * community rating/attribute summaries.
 */
@Repository
public class FanpagePlaceRepository {
    private final JdbcTemplate jdbc;
    private final String schema;

    public FanpagePlaceRepository(JdbcTemplate jdbc, @Value("${spring.flyway.default-schema}") String schema) {
        this.jdbc = jdbc;
        this.schema = "\"" + schema.replace("\"", "\"\"") + "\".";
    }

    // ---------- Place & REVIEW rows ----------

    public Optional<Map<String, Object>> review(String reviewId) {
        return jdbc.queryForList("select id, post_type, publish_status, place_id from " + schema
                + "posts where id = ?", reviewId).stream().findFirst();
    }

    public Optional<Map<String, Object>> reviewForUpdate(String reviewId) {
        return jdbc.queryForList("select id, post_type, publish_status, place_id from " + schema
                + "posts where id = ? for update", reviewId).stream().findFirst();
    }

    public Optional<Map<String, Object>> placeForUpdate(String placeId) {
        return jdbc.queryForList("select id, record_status, business_status from " + schema
                + "places where id = ? for update", placeId).stream().findFirst();
    }

    // ---------- Official replies ----------

    public void upsertReply(String reviewId, String placeId, String fanpageId, String repliedBy, String content, Instant now) {
        Timestamp at = Timestamp.from(now);
        jdbc.update("insert into " + schema + "review_fanpage_replies"
                        + "(review_id, place_id, fanpage_id, replied_by, content, created_at, updated_at)"
                        + " values (?, ?, ?, ?, ?, ?, ?)"
                        + " on conflict (review_id) do update set fanpage_id = excluded.fanpage_id,"
                        + " replied_by = excluded.replied_by, content = excluded.content, updated_at = excluded.updated_at",
                reviewId, placeId, fanpageId, repliedBy, content, at, at);
    }

    public boolean deleteReply(String reviewId) {
        return jdbc.update("delete from " + schema + "review_fanpage_replies where review_id = ?", reviewId) > 0;
    }

    public Optional<Map<String, Object>> reply(String reviewId) {
        return repliesFor(List.of(reviewId)).values().stream().findFirst();
    }

    /** Public reply fields keyed by REVIEW id; replied_by is never selected. */
    public Map<String, Map<String, Object>> repliesFor(Collection<String> reviewIds) {
        Set<String> ids = new LinkedHashSet<>(reviewIds);
        if (ids.isEmpty()) return Map.of();
        String placeholders = ids.stream().map(id -> "?").collect(Collectors.joining(","));
        Map<String, Map<String, Object>> byReview = new HashMap<>();
        jdbc.queryForList("select review_id, place_id, fanpage_id, content, created_at, updated_at from " + schema
                        + "review_fanpage_replies where review_id in (" + placeholders + ")", ids.toArray())
                .forEach(row -> byReview.put((String) row.get("review_id"), row));
        return byReview;
    }

    // ---------- Self-declared information ----------

    public Optional<Map<String, Object>> selfDeclared(String placeId) {
        return jdbc.queryForList("select place_id, fanpage_id, opening_hours::text as opening_hours,"
                + " menu_media_ids::text as menu_media_ids, photo_media_ids::text as photo_media_ids,"
                + " profile_extras::text as profile_extras, updated_at from "
                + schema + "place_self_declared_info where place_id = ?", placeId).stream().findFirst();
    }

    public void upsertSelfDeclared(String placeId, String fanpageId, String openingHoursJson, String menuJson,
                                   String photosJson, String updatedBy, Instant now) {
        jdbc.update("insert into " + schema + "place_self_declared_info"
                        + "(place_id, fanpage_id, opening_hours, menu_media_ids, photo_media_ids, updated_by, updated_at)"
                        + " values (?, ?, ?::jsonb, ?::jsonb, ?::jsonb, ?, ?)"
                        + " on conflict (place_id) do update set fanpage_id = excluded.fanpage_id,"
                        + " opening_hours = excluded.opening_hours, menu_media_ids = excluded.menu_media_ids,"
                        + " photo_media_ids = excluded.photo_media_ids, updated_by = excluded.updated_by,"
                        + " updated_at = excluded.updated_at",
                placeId, fanpageId, openingHoursJson, menuJson, photosJson, updatedBy, Timestamp.from(now));
    }

    public void setProfileExtras(String placeId, String extrasJson) {
        jdbc.update("update " + schema + "place_self_declared_info set profile_extras = ?::jsonb where place_id = ?",
                extrasJson, placeId);
    }

    public void replaceAmenities(String placeId, Collection<String> amenityIds) {
        jdbc.update("delete from " + schema + "place_declared_amenities where place_id = ?", placeId);
        if (amenityIds.isEmpty()) return;
        jdbc.batchUpdate("insert into " + schema + "place_declared_amenities(place_id, amenity_id) values (?, ?)",
                amenityIds.stream().map(id -> new Object[]{placeId, id}).toList());
    }

    public List<Map<String, Object>> amenitiesOf(String placeId) {
        return jdbc.queryForList("select d.id, d.name from " + schema + "place_declared_amenities a join "
                + schema + "amenity_definitions d on d.id = a.amenity_id where a.place_id = ? order by d.id", placeId);
    }

    public List<Map<String, Object>> amenityDefinitions() {
        return jdbc.queryForList("select id, name from " + schema + "amenity_definitions order by id");
    }

    public Set<String> knownAmenities(Collection<String> amenityIds) {
        if (amenityIds.isEmpty()) return Set.of();
        String placeholders = amenityIds.stream().map(id -> "?").collect(Collectors.joining(","));
        return Set.copyOf(jdbc.queryForList("select id from " + schema + "amenity_definitions where id in ("
                + placeholders + ")", String.class, amenityIds.toArray()));
    }
}
