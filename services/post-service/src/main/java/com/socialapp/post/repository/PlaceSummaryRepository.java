package com.socialapp.post.repository;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.List;
import java.util.Map;

/**
 * Place rating R (PB-21): only the latest PUBLISHED REVIEW of each author counts, ordered by
 * (published_at DESC, id DESC). For each REVIEW, P = A and w = 1 when n = 0, otherwise
 * P = (A + C) / 2 and w = 1 + log2(1 + n). R = sum(P * w) / sum(w). No intermediate rounding.
 * A removed REVIEW (publish_status DELETED) leaves the author's previous published REVIEW in charge.
 */
@Repository
public class PlaceSummaryRepository {
    private final JdbcTemplate jdbc;
    private final String prefix;

    public PlaceSummaryRepository(JdbcTemplate jdbc, @Value("${spring.flyway.default-schema}") String schema) {
        this.jdbc = jdbc;
        this.prefix = schemaPrefix(schema);
    }

    public static String schemaPrefix(String schema) {
        if (schema == null || schema.isBlank()) {
            return "";
        }
        return "\"" + schema.replace("\"", "\"\"") + "\".";
    }

    /** Live R and the number of REVIEWs that contribute to it. */
    public Rating compute(String placeId) {
        Map<String, Object> row = jdbc.queryForMap("""
                with latest as (
                    select distinct on (p.author_id) p.id as post_id, r.author_score::double precision as author_score
                    from %1$sposts p
                    join %1$sreview_data r on r.post_id = p.id
                    where p.place_id = ? and p.post_type = 'REVIEW' and p.publish_status = 'PUBLISHED'
                    order by p.author_id, p.published_at desc, p.id desc
                ),
                weighted as (
                    select
                        case when count(cr.id) = 0 then l.author_score
                             else (l.author_score + avg(cr.score::double precision)) / 2.0 end as p_score,
                        case when count(cr.id) = 0 then 1.0
                             else 1.0 + ln(1.0 + count(cr.id)::double precision) / ln(2.0) end as weight
                    from latest l
                    left join %1$scommunity_ratings cr on cr.review_post_id = l.post_id
                    group by l.post_id, l.author_score
                )
                select case when count(*) = 0 then null else sum(p_score * weight) / sum(weight) end as rating,
                       count(*) as review_count
                from weighted
                """.formatted(prefix), placeId);
        Number rating = (Number) row.get("rating");
        return new Rating(rating == null ? null : rating.doubleValue(), ((Number) row.get("review_count")).intValue());
    }

    /** Stores the current R and bumps the summary version; serialised per Place. */
    public void recalculateRatingSummary(String placeId) {
        if (placeId == null || placeId.isBlank()) {
            return;
        }
        jdbc.query("select pg_advisory_xact_lock(hashtextextended(?, 0))", rs -> {}, "place-summary:" + placeId);
        Rating rating = compute(placeId);
        BigDecimal stored = rating.value() == null ? null
                : BigDecimal.valueOf(rating.value()).setScale(4, RoundingMode.HALF_UP);
        jdbc.update("""
                insert into %1$splace_rating_summary(place_id, rating, review_count, summary_version)
                values (?, ?, ?, 1)
                on conflict (place_id) do update
                set rating = excluded.rating,
                    review_count = excluded.review_count,
                    summary_version = %1$splace_rating_summary.summary_version + 1
                """.formatted(prefix), placeId, stored, rating.reviewCount());
    }

    public long summaryVersion(String placeId) {
        return jdbc.queryForList("select summary_version from " + prefix + "place_rating_summary where place_id = ?",
                Long.class, placeId).stream().findFirst().orElse(1L);
    }

    /**
     * PB-23: computes one effective answer per (author_id, attribute_id) at a Place,
     * picking the latest PUBLISHED REVIEW of that author that actually answered the attribute
     * (ordered by published_at DESC, id DESC). Missing answers are never defaulted to 3.
     */
    public List<AttributeAggregate> computeAttributes(String placeId) {
        return jdbc.query("""
                with effective as (
                    select distinct on (p.author_id, a.attribute_id)
                        a.attribute_id,
                        a.score
                    from %1$sposts p
                    join %1$sreview_attribute_answers a on a.review_post_id = p.id
                    where p.place_id = ?
                      and p.post_type = 'REVIEW'
                      and p.publish_status = 'PUBLISHED'
                    order by p.author_id, a.attribute_id, p.published_at desc, p.id desc
                )
                select
                    e.attribute_id,
                    d.name as attribute_name,
                    count(*)::integer as respondents,
                    avg(e.score::double precision) as average_score,
                    count(*) filter (where e.score >= 4)::integer as positive_count,
                    count(*) filter (where e.score <= 2)::integer as negative_count
                from effective e
                join %1$sattribute_definitions d on d.id = e.attribute_id
                group by e.attribute_id, d.name
                order by e.attribute_id asc
                """.formatted(prefix),
                (rs, row) -> new AttributeAggregate(
                        rs.getString("attribute_id"),
                        rs.getString("attribute_name"),
                        rs.getInt("respondents"),
                        rs.getDouble("average_score"),
                        rs.getInt("positive_count"),
                        rs.getInt("negative_count")),
                placeId);
    }

    /** Recomputes and stores place_attribute_summary for a Place; serialised per Place. */
    public void recalculateAttributeSummary(String placeId) {
        if (placeId == null || placeId.isBlank()) {
            return;
        }
        jdbc.query("select pg_advisory_xact_lock(hashtextextended(?, 0))", rs -> {}, "place-summary:" + placeId);
        List<AttributeAggregate> aggregates = computeAttributes(placeId);
        jdbc.update("delete from " + prefix + "place_attribute_summary where place_id = ?", placeId);
        for (AttributeAggregate aggregate : aggregates) {
            BigDecimal storedAvg = BigDecimal.valueOf(aggregate.averageScore()).setScale(4, RoundingMode.HALF_UP);
            jdbc.update("""
                    insert into %1$splace_attribute_summary
                        (place_id, attribute_id, respondents, average_score, positive_count, negative_count)
                    values (?, ?, ?, ?, ?, ?)
                    """.formatted(prefix),
                    placeId,
                    aggregate.attributeId(),
                    aggregate.respondents(),
                    storedAvg,
                    aggregate.positiveCount(),
                    aggregate.negativeCount());
        }
    }

    /** Reads the persisted place_attribute_summary joined with attribute display names. */
    public List<AttributeAggregate> readAttributeSummary(String placeId) {
        return jdbc.query("""
                select
                    s.attribute_id,
                    d.name as attribute_name,
                    s.respondents,
                    s.average_score,
                    s.positive_count,
                    s.negative_count
                from %1$splace_attribute_summary s
                join %1$sattribute_definitions d on d.id = s.attribute_id
                where s.place_id = ?
                  and s.respondents > 0
                order by s.attribute_id asc
                """.formatted(prefix),
                (rs, row) -> new AttributeAggregate(
                        rs.getString("attribute_id"),
                        rs.getString("attribute_name"),
                        rs.getInt("respondents"),
                        rs.getBigDecimal("average_score").doubleValue(),
                        rs.getInt("positive_count"),
                        rs.getInt("negative_count")),
                placeId);
    }

    public record Rating(Double value, int reviewCount) {}

    public record AttributeAggregate(
            String attributeId,
            String name,
            int respondents,
            double averageScore,
            int positiveCount,
            int negativeCount
    ) {}
}
