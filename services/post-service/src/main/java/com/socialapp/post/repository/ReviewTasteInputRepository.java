package com.socialapp.post.repository;

import com.socialapp.post.dto.ReviewTasteInputResponse;
import com.socialapp.post.dto.ReviewTasteInputResponse.AttributeAnswer;
import com.socialapp.post.dto.ReviewTasteInputResponse.Review;
import com.socialapp.post.dto.ReviewTasteInputResponse.SelectionRate;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Read-only queries behind {@code GET /internal/reviews/taste-input}.
 * Plain portable SQL (no PostgreSQL-only syntax) so it can also be exercised on H2.
 */
@Repository
public class ReviewTasteInputRepository {
    private final JdbcTemplate jdbc;
    private final String schema;

    public ReviewTasteInputRepository(JdbcTemplate jdbc, @Value("${spring.flyway.default-schema}") String schema) {
        this.jdbc = jdbc;
        this.schema = "\"" + schema.replace("\"", "\"\"") + "\".";
    }

    public ReviewTasteInputResponse tasteInput(String authorId) {
        return new ReviewTasteInputResponse(reviewsOf(authorId), selectionRates());
    }

    /** PUBLISHED reviews only: DELETED / DISCARDED / pending-place reviews never reach the taste profile. */
    private List<Review> reviewsOf(String authorId) {
        Map<String, List<AttributeAnswer>> answersByReview = answersOf(authorId);
        return jdbc.query("select p.id, p.place_id, pl.primary_category_id, c.name, p.content, p.published_at, rd.version "
                        + "from " + schema + "posts p "
                        + "join " + schema + "review_data rd on rd.post_id = p.id "
                        + "join " + schema + "places pl on pl.id = p.place_id "
                        + "join " + schema + "categories c on c.id = pl.primary_category_id "
                        + "where p.author_id = ? and p.post_type = 'REVIEW' and p.publish_status = 'PUBLISHED' "
                        + "and p.place_id is not null order by p.published_at desc, p.id desc",
                (rs, row) -> new Review(rs.getString(1), rs.getString(2), rs.getString(3), rs.getString(4),
                        rs.getString(5), rs.getTimestamp(6).toInstant(), rs.getLong(7),
                        answersByReview.getOrDefault(rs.getString(1), List.of())),
                authorId);
    }

    /**
     * Answers of the author's PUBLISHED reviews, keyed by review id. BR-32: for the same place and attribute only
     * the latest published review's answer is kept, so an older review's answer is dropped when a newer one rates
     * that attribute again.
     */
    private Map<String, List<AttributeAnswer>> answersOf(String authorId) {
        Map<String, List<AttributeAnswer>> byReview = new LinkedHashMap<>();
        jdbc.query("select a.review_post_id, a.attribute_id, ad.name, a.score, pas.average_score "
                        + "from " + schema + "review_attribute_answers a "
                        + "join " + schema + "posts p on p.id = a.review_post_id "
                        + "join " + schema + "attribute_definitions ad on ad.id = a.attribute_id "
                        + "left join " + schema + "place_attribute_summary pas "
                        + "on pas.place_id = p.place_id and pas.attribute_id = a.attribute_id "
                        + "where p.author_id = ? and p.post_type = 'REVIEW' and p.publish_status = 'PUBLISHED' "
                        + "and p.place_id is not null "
                        + "and not exists (select 1 from " + schema + "posts newer "
                        + "join " + schema + "review_attribute_answers na on na.review_post_id = newer.id "
                        + "where newer.author_id = p.author_id and newer.place_id = p.place_id "
                        + "and newer.post_type = 'REVIEW' and newer.publish_status = 'PUBLISHED' "
                        + "and na.attribute_id = a.attribute_id "
                        + "and (newer.published_at > p.published_at "
                        + "or (newer.published_at = p.published_at and newer.id > p.id))) "
                        + "order by a.review_post_id, a.attribute_id",
                rs -> {
                    byReview.computeIfAbsent(rs.getString(1), key -> new ArrayList<>())
                            .add(new AttributeAnswer(rs.getString(2), rs.getString(3), rs.getInt(4), rs.getBigDecimal(5)));
                },
                authorId);
        return byReview;
    }

    /** For each official attribute: how many PUBLISHED reviews in its category rated it, out of all in that category. */
    private List<SelectionRate> selectionRates() {
        return jdbc.query("select ca.attribute_id, ad.name, ca.category_id, "
                        + "(select count(*) from " + schema + "review_attribute_answers a "
                        + "join " + schema + "posts p on p.id = a.review_post_id "
                        + "join " + schema + "places pl on pl.id = p.place_id "
                        + "where a.attribute_id = ca.attribute_id and pl.primary_category_id = ca.category_id "
                        + "and p.post_type = 'REVIEW' and p.publish_status = 'PUBLISHED') as answered, "
                        + "(select count(*) from " + schema + "posts p "
                        + "join " + schema + "places pl on pl.id = p.place_id "
                        + "where pl.primary_category_id = ca.category_id "
                        + "and p.post_type = 'REVIEW' and p.publish_status = 'PUBLISHED') as total "
                        + "from " + schema + "category_attributes ca "
                        + "join " + schema + "attribute_definitions ad on ad.id = ca.attribute_id "
                        + "order by ca.category_id, ca.attribute_id",
                (rs, row) -> new SelectionRate(rs.getString(1), rs.getString(2), rs.getString(3),
                        rs.getLong(4), rs.getLong(5)));
    }
}
