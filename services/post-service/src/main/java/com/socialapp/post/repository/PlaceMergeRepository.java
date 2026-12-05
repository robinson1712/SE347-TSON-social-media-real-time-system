package com.socialapp.post.repository;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/** PB-46: SQL for merging duplicate Places and relocating a Place. All calls run inside the service transaction. */
@Repository
public class PlaceMergeRepository {
    private final JdbcTemplate jdbc;
    private final String schema;

    public PlaceMergeRepository(JdbcTemplate jdbc, @Value("${spring.flyway.default-schema}") String schema) {
        this.jdbc = jdbc;
        this.schema = "\"" + schema.replace("\"", "\"\"") + "\".";
    }

    /** Locks the Places in ID order so two concurrent merges cannot deadlock. */
    public List<Map<String, Object>> lockPlaces(String first, String second) {
        String low = first.compareTo(second) <= 0 ? first : second;
        String high = low.equals(first) ? second : first;
        return jdbc.queryForList("select * from " + schema + "places where id in (?, ?) order by id for update", low, high);
    }

    public Optional<Map<String, Object>> redirectFrom(String sourceId) {
        return jdbc.queryForList("select target_place_id, kind from " + schema + "place_redirects where source_place_id = ?",
                sourceId).stream().findFirst();
    }

    /** Moves every Post linked to the source Place, keeping author, privacy, counts and history on the same row. */
    public long movePosts(String sourceId, String targetId, Instant now) {
        return jdbc.update("update " + schema + "posts set place_id = ?, updated_at = ? where place_id = ?",
                targetId, Timestamp.from(now), sourceId);
    }

    /** PB-48 promotion metadata keeps its own place_id, which must follow its Post to the target. */
    public void movePromotions(String sourceId, String targetId, Instant now) {
        jdbc.update("update " + schema + "fanpage_promotions set place_id = ?, updated_at = ? where place_id = ?",
                targetId, Timestamp.from(now), sourceId);
    }

    public void moveReviewLedger(String sourceId, String targetId) {
        jdbc.update("update " + schema + "review_creation_ledger set place_id = ? where place_id = ?", targetId, sourceId);
    }

    public void moveOfficialReplies(String sourceId, String targetId) {
        jdbc.update("update " + schema + "review_fanpage_replies set place_id = ? where place_id = ?", targetId, sourceId);
    }

    /** The source's own summaries describe posts that now belong to the target, so they are removed. */
    public void clearSummaries(String sourceId) {
        jdbc.update("delete from " + schema + "place_attribute_summary where place_id = ?", sourceId);
        jdbc.update("delete from " + schema + "place_rating_summary where place_id = ?", sourceId);
    }

    public void markMerged(String sourceId, Instant now) {
        jdbc.update("update " + schema + "places set record_status = 'MERGED', updated_at = ? where id = ?",
                Timestamp.from(now), sourceId);
    }

    public void markRelocated(String sourceId, Instant now) {
        jdbc.update("update " + schema + "places set business_status = 'RELOCATED', updated_at = ? where id = ?",
                Timestamp.from(now), sourceId);
    }

    public void insertPlace(String id, String name, String primaryCategoryId, String address, Double latitude,
                            Double longitude, Instant now) {
        jdbc.update("insert into " + schema + "places(id,name,primary_category_id,address,latitude,longitude,"
                + "business_status,record_status,created_at,updated_at) values (?,?,?,?,?,?,'ACTIVE','ACTIVE',?,?)",
                id, name, primaryCategoryId, address, latitude, longitude, Timestamp.from(now), Timestamp.from(now));
    }

    public void copySecondaryCategories(String sourceId, String targetId) {
        jdbc.update("insert into " + schema + "place_secondary_categories(place_id, category_id) "
                + "select ?, category_id from " + schema + "place_secondary_categories where place_id = ?", targetId, sourceId);
    }

    public void insertRedirect(String sourceId, String targetId, String kind, String actor, Instant now) {
        jdbc.update("insert into " + schema + "place_redirects(source_place_id,target_place_id,kind,actor_id,created_at) "
                + "values (?,?,?,?,?)", sourceId, targetId, kind, actor, Timestamp.from(now));
    }

    public void insertAction(String action, String sourceId, String targetId, String actor, long movedPosts, Instant now) {
        jdbc.update("insert into " + schema + "place_admin_actions(action,source_place_id,target_place_id,actor_id,"
                + "moved_post_count,created_at) values (?,?,?,?,?,?)", action, sourceId, targetId, actor,
                (int) movedPosts, Timestamp.from(now));
    }
}
