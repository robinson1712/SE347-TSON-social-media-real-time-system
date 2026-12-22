package com.socialapp.post.repository;

import com.socialapp.post.dto.PlaceRecommendationInput.Place;
import com.socialapp.post.dto.PlaceRecommendationInput.Review;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

/** Exercises portable SQL, a named schema, read-only score calculation and BR-09 sanitization. */
class PlaceRecommendationInputRepositoryTest {
    private JdbcTemplate jdbc;
    private PlaceRecommendationInputRepository repository;

    @BeforeEach
    void setup() {
        jdbc = new JdbcTemplate(new DriverManagerDataSource(
                "jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=PostgreSQL;DB_CLOSE_DELAY=-1", "sa", ""));
        jdbc.execute("create schema REC_INPUT");
        jdbc.execute("create table REC_INPUT.categories (id varchar primary key, name varchar)");
        jdbc.execute("create table REC_INPUT.places (id varchar primary key, name varchar, primary_category_id varchar,"
                + " record_status varchar, business_status varchar,"
                + " latitude double precision, longitude double precision)");
        jdbc.execute("create table REC_INPUT.place_redirects (source_place_id varchar primary key, target_place_id varchar, kind varchar)");
        jdbc.execute("create table REC_INPUT.place_rating_summary (place_id varchar, rating numeric, review_count int)");
        jdbc.execute("create table REC_INPUT.posts (id varchar primary key, place_id varchar, post_type varchar,"
                + " publish_status varchar, author_id varchar, privacy varchar, content varchar,"
                + " published_at timestamp with time zone)");
        jdbc.execute("create table REC_INPUT.review_data (post_id varchar, author_score int, version bigint)");
        jdbc.execute("create table REC_INPUT.community_ratings (review_post_id varchar, score int)");
        jdbc.execute("create table REC_INPUT.attribute_definitions (id varchar, name varchar)");
        jdbc.execute("create table REC_INPUT.review_attribute_answers (review_post_id varchar, attribute_id varchar, score int)");
        jdbc.update("insert into REC_INPUT.categories values ('cafe', 'Cà phê')");
        jdbc.update("insert into REC_INPUT.attribute_definitions values ('quiet', 'yên tĩnh')");
        repository = new PlaceRecommendationInputRepository(jdbc, "REC_INPUT");
    }

    private void place(String id, String record, String business, String mergedInto) {
        jdbc.update("insert into REC_INPUT.places values (?, ?, 'cafe', ?, ?, 10, 106)", id, id, record, business);
        if (mergedInto != null) {
            jdbc.update("insert into REC_INPUT.place_redirects values (?, ?, 'MERGED')", id, mergedInto);
        }
    }

    private void review(String id, String author, String visibility, String status, int score, int day) {
        var published = Timestamp.from(Instant.parse("2026-12-01T00:00:00Z").plusSeconds(day * 86400L));
        jdbc.update("insert into REC_INPUT.posts values (?, 'a', 'REVIEW', ?, ?, ?, ?, ?)",
                id, status, author, visibility, "Nội dung " + id, published);
        jdbc.update("insert into REC_INPUT.review_data values (?, ?, 1)", id, score);
        jdbc.update("insert into REC_INPUT.review_attribute_answers values (?, 'quiet', ?)", id, score);
    }

    @Test
    void activePlacesUseKeysetPaginationAndKeepUnreviewedPlaces() {
        place("a", "ACTIVE", "ACTIVE", null);
        place("b", "ACTIVE", "ACTIVE", null);
        place("c", "ACTIVE", "TEMPORARILY_CLOSED", null);
        place("d", "ACTIVE", "PERMANENTLY_CLOSED", null);
        place("e", "ACTIVE", "RELOCATED", null);
        place("f", "MERGED", "ACTIVE", "a");
        place("g", "ACTIVE", "ACTIVE", "a");

        var first = repository.page("", 1);
        assertThat(first.places()).extracting(Place::placeId).containsExactly("a");
        assertThat(first.nextCursor()).isEqualTo("a");
        var last = repository.page(first.nextCursor(), 1);
        assertThat(last.places()).extracting(Place::placeId).containsExactly("b");
        assertThat(last.nextCursor()).isNull();
        assertThat(last.places().get(0).reviews()).isEmpty();
    }

    @Test
    void publishedInputRedactsFriendsAuthorsAndUsesLiveOfficialWeightedScore() {
        place("a", "ACTIVE", "ACTIVE", null);
        jdbc.update("insert into REC_INPUT.place_rating_summary values ('a', 1, 99)");
        review("old", "public-author", "PUBLIC", "PUBLISHED", 2, 0);
        review("new", "public-author", "PUBLIC", "PUBLISHED", 4, 1);
        review("friends", "secret-author", "FRIENDS", "PUBLISHED", 5, 2);
        review("deleted", "deleted-author", "PUBLIC", "DELETED", 1, 3);
        jdbc.update("insert into REC_INPUT.community_ratings values ('new', 3), ('new', 5)");

        var result = repository.page("", 100).places().get(0);
        assertThat(result.reviewCount()).isEqualTo(2);
        // Community mean 4; weight is 1 + log2(3). The 5/5 FRIENDS review has weight 1.
        assertThat(result.rating()).isCloseTo(4.2789, within(0.0001));
        assertThat(result.reviews()).extracting(Review::reviewId).containsExactly("friends", "new", "old");
        assertThat(result.reviews().get(0).authorId()).isNull();
        assertThat(result.reviews().get(0).content()).isEqualTo("Nội dung friends");
        assertThat(result.reviews().get(1).authorId()).isEqualTo("public-author");
        assertThat(result.reviews().get(1).attributeAnswers()).singleElement()
                .satisfies(answer -> assertThat(answer.score()).isEqualTo(4));
        assertThat(result.reviews().get(2).attributeAnswers()).isEmpty();
    }
}
