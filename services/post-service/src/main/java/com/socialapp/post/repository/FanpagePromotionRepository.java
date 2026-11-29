package com.socialapp.post.repository;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.Map;
import java.util.Optional;

/** PB-48: persistence for Fanpage promotions. Idempotency and Place locks come from {@link PlaceLinkedPostRepository}. */
@Repository
public class FanpagePromotionRepository {
    private final JdbcTemplate jdbc;
    private final String schema;

    public FanpagePromotionRepository(JdbcTemplate jdbc, @Value("${spring.flyway.default-schema}") String schema) {
        this.jdbc = jdbc;
        this.schema = "\"" + schema.replace("\"", "\"\"") + "\".";
    }

    private static final String PROMOTION_ROW = """
            select p.id, p.author_id, p.content, p.privacy, p.publish_status, p.published_at, p.version,
                   p.place_id, pr.fanpage_id, pr.kind, pr.starts_at, pr.ends_at, pr.expired_at,
                   pl.record_status, pl.business_status
              from %s posts p
              join %s fanpage_promotions pr on pr.post_id = p.id
              join %s places pl on pl.id = p.place_id
             where p.id = ? and p.post_type = 'PROMOTION'
            """;

    public Optional<Map<String, Object>> find(String id) {
        return jdbc.queryForList(PROMOTION_ROW.formatted(schema + "posts", schema + "fanpage_promotions",
                schema + "places"), id).stream().findFirst();
    }

    public Optional<Map<String, Object>> findForUpdate(String id) {
        return jdbc.queryForList(PROMOTION_ROW.formatted(schema + "posts", schema + "fanpage_promotions",
                schema + "places") + " for update of p, pr", id).stream().findFirst();
    }

    public void insert(String id, String actor, String fanpageId, String placeId, String content, String kind,
                       Instant startsAt, Instant endsAt, Instant now) {
        jdbc.update("insert into " + schema + "posts(id,author_id,content,privacy,post_type,place_id,"
                        + "publish_status,published_at,edit_count,version,created_at,updated_at) "
                        + "values (?,?,?,'PUBLIC','PROMOTION',?,'PUBLISHED',?,null,1,?,?)",
                id, actor, content, placeId, Timestamp.from(now), Timestamp.from(now), Timestamp.from(now));
        jdbc.update("insert into " + schema + "fanpage_promotions(post_id,place_id,fanpage_id,created_by,kind,"
                        + "starts_at,ends_at,updated_at) values (?,?,?,?,?,?,?,?)",
                id, placeId, fanpageId, actor, kind,
                startsAt == null ? null : Timestamp.from(startsAt), endsAt == null ? null : Timestamp.from(endsAt),
                Timestamp.from(now));
    }

    /** Bumps the version of the post; the caller holds the row lock from {@link #findForUpdate(String)}. */
    public long updateContent(String id, String content, Instant now) {
        return jdbc.queryForObject("update " + schema + "posts set content = ?, version = version + 1, updated_at = ? "
                + "where id = ? returning version", Long.class, content, Timestamp.from(now), id);
    }

    public long updateWindow(String id, Instant startsAt, Instant endsAt, Instant now) {
        jdbc.update("update " + schema + "fanpage_promotions set starts_at = ?, ends_at = ?, updated_at = ? where post_id = ?",
                startsAt == null ? null : Timestamp.from(startsAt), endsAt == null ? null : Timestamp.from(endsAt),
                Timestamp.from(now), id);
        return jdbc.queryForObject("update " + schema + "posts set version = version + 1, updated_at = ? "
                + "where id = ? returning version", Long.class, Timestamp.from(now), id);
    }

    /** Ends the promotion early. History stays; the row is never deleted. */
    public long markExpired(String id, Instant now) {
        jdbc.update("update " + schema + "fanpage_promotions set expired_at = ?, updated_at = ? "
                + "where post_id = ? and expired_at is null", Timestamp.from(now), Timestamp.from(now), id);
        return jdbc.queryForObject("update " + schema + "posts set version = version + 1, updated_at = ? "
                + "where id = ? returning version", Long.class, Timestamp.from(now), id);
    }
}
