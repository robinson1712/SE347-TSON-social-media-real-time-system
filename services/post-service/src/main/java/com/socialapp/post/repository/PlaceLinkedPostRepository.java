package com.socialapp.post.repository;

import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;

@Repository
public class PlaceLinkedPostRepository {
    private final JdbcTemplate jdbc;
    private final String schema;

    public PlaceLinkedPostRepository(JdbcTemplate jdbc, @Value("${spring.flyway.default-schema}") String schema) {
        this.jdbc = jdbc;
        this.schema = "\"" + schema.replace("\"", "\"\"") + "\".";
    }

    public void lock(String key) {
        jdbc.query("select pg_advisory_xact_lock(hashtextextended(?, 0))", rs -> {}, key);
    }

    public Optional<Map<String, Object>> place(String id) {
        return jdbc.queryForList("select * from " + schema + "places where id = ? for update", id).stream().findFirst();
    }

    public boolean interactive(String place) {
        return Boolean.TRUE.equals(jdbc.queryForObject("select exists(select 1 from " + schema
                + "places where id=? and record_status='ACTIVE' and business_status in ('ACTIVE','TEMPORARILY_CLOSED'))", Boolean.class, place));
    }

    public Optional<Map<String, Object>> proposal(String id) {
        return jdbc.queryForList("select * from " + schema + "place_proposals where id = ? for update", id).stream().findFirst();
    }

    public Optional<Map<String, Object>> replay(String actor, String key) {
        return replay(actor, "CREATE_POST", key);
    }

    public Optional<Map<String, Object>> replay(String actor, String operation, String key) {
        return jdbc.queryForList("select request_hash, response_body::text as body from " + schema
                + "post_idempotency where actor_id = ? and operation = ? and request_key = ?", actor, operation, key)
                .stream().findFirst();
    }

    public void remember(String actor, String key, String hash, String json) {
        remember(actor, "CREATE_POST", key, hash, 201, json);
    }

    public void remember(String actor, String operation, String key, String hash, int status, String json) {
        jdbc.update("insert into " + schema + "post_idempotency(actor_id,operation,request_key,request_hash,response_status,response_body) "
                + "values (?, ?, ?, ?, ?, ?::jsonb)", actor, operation, key, hash, status, json);
    }

    public Optional<Instant> lastReview(String actor, String place) {
        return jdbc.query("select max(created_at) from " + schema
                        + "review_creation_ledger where author_id = ? and place_id = ?",
                (rs, row) -> rs.getTimestamp(1) == null ? null : rs.getTimestamp(1).toInstant(), actor, place)
                .stream().filter(java.util.Objects::nonNull).findFirst();
    }

    public boolean attributeAllowed(String category, String attribute) {
        return Boolean.TRUE.equals(jdbc.queryForObject("select exists(select 1 from " + schema
                + "category_attributes where category_id = ? and attribute_id = ?)", Boolean.class, category, attribute));
    }

    /** True when the attribute belongs to the Place's primary category or any of its secondary categories. */
    public boolean attributeAllowedForPlace(String placeId, String attribute) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                select exists(
                    select 1
                    from %1$scategory_attributes ca
                    where ca.attribute_id = ?
                      and (
                          ca.category_id = (select primary_category_id from %1$splaces where id = ?)
                          or exists (
                              select 1 from %1$splace_secondary_categories sc
                              where sc.place_id = ? and sc.category_id = ca.category_id
                          )
                      )
                )
                """.formatted(schema), Boolean.class, attribute, placeId, placeId));
    }

    /** True when the attribute belongs to the Proposal's primary category or any of its secondary categories. */
    public boolean attributeAllowedForProposal(String proposalId, String attribute) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                select exists(
                    select 1
                    from %1$scategory_attributes ca
                    where ca.attribute_id = ?
                      and (
                          ca.category_id = (select primary_category_id from %1$splace_proposals where id = ?)
                          or exists (
                              select 1 from %1$splace_proposal_secondary_categories sc
                              where sc.proposal_id = ? and sc.category_id = ca.category_id
                          )
                      )
                )
                """.formatted(schema), Boolean.class, attribute, proposalId, proposalId));
    }

    public void insert(String id, String actor, JsonNode body, List<String> mediaUrls, Instant now) {
        String place = body.has("placeId") ? body.get("placeId").textValue() : null;
        String proposal = body.has("placeProposalId") ? body.get("placeProposalId").textValue() : null;
        boolean review = "REVIEW".equals(body.path("postType").textValue());
        jdbc.update("insert into " + schema + "posts(id,author_id,content,privacy,post_type,place_id,place_proposal_id,"
                        + "publish_status,published_at,edit_count,version,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,1,?,?)",
                id, actor, body.has("content") ? body.get("content").textValue() : null, body.get("visibility").textValue(),
                body.get("postType").textValue(), place, proposal, place == null ? "PENDING_PLACE" : "PUBLISHED",
                place == null ? null : java.sql.Timestamp.from(now), review ? null : 0,
                java.sql.Timestamp.from(now), java.sql.Timestamp.from(now));
        for (String url : mediaUrls) {
            jdbc.update("insert into " + schema + "post_media_urls(post_id,media_url) values (?,?)", id, url);
        }
        if (review) {
            jdbc.update("insert into " + schema + "review_data(post_id,author_score) values (?,?)",
                    id, body.path("review").path("authorScore").intValue());
            for (JsonNode answer : body.path("review").path("attributes")) {
                jdbc.update("insert into " + schema + "review_attribute_answers(review_post_id,attribute_id,score) values (?,?,?)",
                        id, answer.path("attributeId").textValue(), answer.path("score").intValue());
            }
            if (place != null) {
                jdbc.update("insert into " + schema + "review_creation_ledger(author_id,place_id,review_post_id,created_at) values (?,?,?,?)",
                        actor, place, id, java.sql.Timestamp.from(now));
            }
        }
    }

    /** PB-48: the Fanpage, kind and window of a PROMOTION post, so the public read shows the Fanpage and expiry. */
    public Optional<Map<String, Object>> promotion(String postId) {
        return jdbc.queryForList("select fanpage_id, kind, starts_at, ends_at, expired_at from " + schema
                + "fanpage_promotions where post_id = ?", postId).stream().findFirst();
    }

    public Optional<Map<String, Object>> find(String id) {
        return jdbc.queryForList("select p.*, r.author_score, coalesce(r.edit_count,p.edit_count) as effective_edits from "
                + schema + "posts p left join " + schema + "review_data r on r.post_id=p.id where p.id=? and p.post_type is not null", id)
                .stream().findFirst();
    }

    public Optional<Map<String, Object>> findForUpdate(String id) {
        return jdbc.queryForList("select p.*, r.author_score, coalesce(r.edit_count,p.edit_count) as effective_edits from "
                + schema + "posts p left join " + schema + "review_data r on r.post_id=p.id where p.id=? and p.post_type is not null for update of p", id)
                .stream().findFirst();
    }

    public long updateVisibility(String id, String visibility, Instant now) {
        return jdbc.queryForObject("update " + schema + "posts set privacy = ?, version = version + 1, updated_at = ? where id = ? returning version",
                Long.class, visibility, java.sql.Timestamp.from(now), id);
    }

    public record EditState(int editCount, long version) {}

    /**
     * One SHARE save: spends exactly one edit whatever changed (PB-53). The edit_count guard
     * in the where clause and the column check constraint back up the service-level ceiling.
     * A null content or media list keeps that part unchanged.
     */
    public EditState applyShareEdit(String id, String content, List<String> mediaUrls, Instant now) {
        var state = jdbc.queryForObject("update " + schema + "posts set content = coalesce(?, content), edit_count = edit_count + 1, "
                        + "version = version + 1, updated_at = ? where id = ? and post_type = 'SHARE' and edit_count < 2 returning edit_count, version",
                (rs, row) -> new EditState(rs.getInt(1), rs.getLong(2)), content, java.sql.Timestamp.from(now), id);
        if (mediaUrls != null) replaceMedia(id, mediaUrls);
        return state;
    }

    /**
     * One REVIEW save (PB-22): content, authorScore and attributes share review_data.edit_count.
     * Null arguments keep that part; attributes replace the whole answer list. Writes the
     * revision history row; review_creation_ledger is never touched, so the cooldown stays.
     */
    public EditState applyReviewEdit(String id, String actor, String content, Integer authorScore,
                                     Map<String, Integer> attributes, List<String> changedFields, Instant now) {
        var at = java.sql.Timestamp.from(now);
        int editCount = jdbc.queryForObject("update " + schema + "review_data set edit_count = edit_count + 1, version = version + 1, "
                        + "author_score = coalesce(cast(? as smallint), author_score) where post_id = ? and edit_count < 2 returning edit_count",
                Integer.class, authorScore, id);
        long version = jdbc.queryForObject("update " + schema + "posts set content = coalesce(cast(? as text), content), version = version + 1, "
                + "updated_at = ? where id = ? and post_type = 'REVIEW' returning version", Long.class, content, at, id);
        if (attributes != null) {
            jdbc.update("delete from " + schema + "review_attribute_answers where review_post_id = ?", id);
            attributes.forEach((attribute, score) -> jdbc.update("insert into " + schema
                    + "review_attribute_answers(review_post_id,attribute_id,score) values (?,?,?)", id, attribute, score));
        }
        jdbc.update("insert into " + schema + "review_revision_history(post_id,revision_no,changed_fields,actor_id,created_at) values (?,?,?,?,?)",
                id, editCount, String.join(",", changedFields), actor, at);
        return new EditState(editCount, version);
    }

    private void replaceMedia(String id, List<String> mediaUrls) {
        jdbc.update("delete from " + schema + "post_media_urls where post_id = ?", id);
        for (String url : mediaUrls) {
            jdbc.update("insert into " + schema + "post_media_urls(post_id,media_url) values (?,?)", id, url);
        }
    }

    /** Soft removal: the row, its votes and the creation ledger stay for audit and cooldown. */
    public void markDeleted(String id, Instant now) {
        jdbc.update("update " + schema + "posts set publish_status = 'DELETED', version = version + 1, updated_at = ? where id = ?",
                java.sql.Timestamp.from(now), id);
    }

    public List<String> mediaUrls(String id) {
        return jdbc.queryForList("select media_url from " + schema + "post_media_urls where post_id=?", String.class, id);
    }

    public List<Map<String, Object>> attributes(String id) {
        return jdbc.query("select attribute_id,score from " + schema + "review_attribute_answers where review_post_id=? order by attribute_id",
                (rs, row) -> Map.<String,Object>of("attributeId", rs.getString(1), "score", rs.getInt(2)), id);
    }

    public void enqueue(String id, String json) {
        jdbc.update("insert into " + schema + "post_outbox(event_id,event_type,aggregate_id,payload) values (?::uuid,'POST_CREATED',?,?::jsonb)",
                java.util.UUID.randomUUID().toString(), id, json);
    }
}
