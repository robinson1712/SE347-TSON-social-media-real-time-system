package com.socialapp.post.repository;

import com.socialapp.post.dto.PlaceRecommendationInput;
import com.socialapp.post.dto.PlaceRecommendationInput.Place;
import com.socialapp.post.dto.PlaceRecommendationInput.Review;
import com.socialapp.post.dto.ReviewTasteInputResponse.AttributeAnswer;
import com.socialapp.post.service.ReviewScoring;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** Keyset-paged, schema-qualified read model. Invariant 8.3-7: reuse official scoring on read. */
@Repository
public class PlaceRecommendationInputRepository {
    private final NamedParameterJdbcTemplate jdbc;
    private final String schema;

    public PlaceRecommendationInputRepository(JdbcTemplate jdbc, @Value("${spring.flyway.default-schema}") String schema) {
        this.jdbc = new NamedParameterJdbcTemplate(jdbc);
        this.schema = "\"" + schema.replace("\"", "\"\"") + "\".";
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public PlaceRecommendationInput page(String after, int limit) {
        // BR-37 and BR-40: only active business locations with an active, unmerged record enter the page.
        var places = jdbc.query("""
                select p.id, p.name, p.primary_category_id, c.name category_name,
                       p.record_status, p.business_status, pr.target_place_id merged_into_place_id,
                       r.rating, coalesce(r.review_count, 0) review_count, p.latitude, p.longitude
                from %1$splaces p
                join %1$scategories c on c.id = p.primary_category_id
                left join %1$splace_rating_summary r on r.place_id = p.id
                left join %1$splace_redirects pr on pr.source_place_id = p.id and pr.kind = 'MERGED'
                where p.id > :after and p.record_status = 'ACTIVE' and p.business_status = 'ACTIVE'
                  and pr.source_place_id is null
                order by p.id limit :limit
                """.formatted(schema), Map.of("after", after, "limit", limit + 1),
                (rs, row) -> new Place(rs.getString("id"), rs.getString("name"), rs.getString("primary_category_id"),
                        rs.getString("category_name"), rs.getString("record_status"), rs.getString("business_status"),
                        rs.getString("merged_into_place_id"), nullableDouble(rs, "rating"),
                        rs.getInt("review_count"), nullableDouble(rs, "latitude"),
                        nullableDouble(rs, "longitude"), new ArrayList<>()));
        var page = places.subList(0, Math.min(places.size(), limit));
        if (page.isEmpty()) return new PlaceRecommendationInput(List.of(), null);
        Map<String, List<Review>> reviews = new HashMap<>();
        page.forEach(place -> reviews.put(place.placeId(), place.reviews()));
        var scores = loadReviews(reviews);
        var result = page.stream().map(place -> {
            var inputs = scores.get(place.placeId());
            // As on the place page, the imported summary is a fallback only when there are no live REVIEW rows.
            if (inputs == null) return place;
            var official = ReviewScoring.placeScore(inputs);
            return new Place(place.placeId(), place.name(), place.categoryId(), place.categoryName(),
                    place.recordStatus(), place.businessStatus(), place.mergedIntoPlaceId(),
                    official.rating(), official.reviewCount(), place.latitude(), place.longitude(),
                    List.copyOf(place.reviews()));
        }).toList();
        return new PlaceRecommendationInput(result, places.size() > limit ? page.get(page.size() - 1).placeId() : null);
    }

    private Map<String, List<ReviewScoring.ReviewInput>> loadReviews(Map<String, List<Review>> reviews) {
        var params = Map.of("places", reviews.keySet());
        var answers = loadAnswers(params);
        Map<String, List<ReviewScoring.ReviewInput>> scoring = new HashMap<>();
        // BR-09: anonymous FRIENDS reviews may feed the place profile. Only PUBLIC reviews carry author IDs.
        jdbc.query("""
                select p.id, p.place_id, p.privacy, p.author_id, p.publish_status,
                       r.author_score, p.content, p.published_at, r.version,
                       (select count(*) from %1$scommunity_ratings cr where cr.review_post_id = p.id) community_count,
                       (select avg(cast(cr.score as double precision)) from %1$scommunity_ratings cr
                           where cr.review_post_id = p.id) community_average
                from %1$sposts p left join %1$sreview_data r on r.post_id = p.id
                where p.place_id in (:places) and p.post_type = 'REVIEW'
                order by p.place_id, p.published_at desc, p.id desc
                """.formatted(schema), params, rs -> {
            String id = rs.getString("id");
            String placeId = rs.getString("place_id");
            var scoreInputs = scoring.computeIfAbsent(placeId, key -> new ArrayList<>());
            var publishedAt = rs.getTimestamp("published_at");
            if (!"PUBLISHED".equals(rs.getString("publish_status")) || publishedAt == null
                    || rs.getObject("author_score") == null) return;
            String author = rs.getString("author_id");
            int score = rs.getInt("author_score");
            scoreInputs.add(new ReviewScoring.ReviewInput(id, author, publishedAt.toInstant(), "PUBLISHED", score,
                    rs.getInt("community_count"), nullableDouble(rs, "community_average")));
            String visibility = rs.getString("privacy");
            if ("PUBLIC".equals(visibility) || "FRIENDS".equals(visibility)) {
                reviews.get(placeId).add(new Review(id, visibility, "PUBLIC".equals(visibility) ? author : null,
                        score, rs.getString("content"), publishedAt.toInstant(), rs.getLong("version"),
                        answers.getOrDefault(id, List.of())));
            }
        });
        return scoring;
    }

    private Map<String, List<AttributeAnswer>> loadAnswers(Map<String, ?> params) {
        Map<String, List<AttributeAnswer>> answers = new HashMap<>();
        // BR-32: use the latest published answer for each author, place and attribute.
        jdbc.query("""
                select a.review_post_id, a.attribute_id, d.name, a.score
                from %1$sreview_attribute_answers a
                join %1$sposts p on p.id = a.review_post_id
                join %1$sattribute_definitions d on d.id = a.attribute_id
                where p.place_id in (:places) and p.post_type = 'REVIEW' and p.publish_status = 'PUBLISHED'
                  and p.privacy in ('PUBLIC', 'FRIENDS')
                  and not exists (
                    select 1 from %1$sposts newer
                    join %1$sreview_attribute_answers na on na.review_post_id = newer.id
                    where newer.author_id = p.author_id and newer.place_id = p.place_id
                      and newer.post_type = 'REVIEW' and newer.publish_status = 'PUBLISHED'
                      and na.attribute_id = a.attribute_id
                      and (newer.published_at > p.published_at
                        or (newer.published_at = p.published_at and newer.id > p.id))
                  )
                order by a.review_post_id, a.attribute_id
                """.formatted(schema), params, rs -> {
            answers.computeIfAbsent(rs.getString("review_post_id"), key -> new ArrayList<>())
                    .add(new AttributeAnswer(rs.getString("attribute_id"), rs.getString("name"), rs.getInt("score"), null));
        });
        return answers;
    }

    /**
     * Reads a nullable decimal column as Double. PostgreSQL returns {@code numeric} columns as BigDecimal, so
     * {@code getObject(column, Double.class)} fails there (H2 tolerates it); getDouble + wasNull works on both.
     */
    private static Double nullableDouble(ResultSet rs, String column) throws SQLException {
        double value = rs.getDouble(column);
        return rs.wasNull() ? null : value;
    }
}
