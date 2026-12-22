package com.socialapp.post.repository;

import com.socialapp.post.dto.ReviewTasteInputResponse;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** taste-input returns only the author's PUBLISHED reviews and honours BR-32 (H2, PostgreSQL mode). */
class ReviewTasteInputRepositoryTest {
    private JdbcTemplate jdbc;
    private ReviewTasteInputRepository repository;

    @BeforeEach
    void setup() {
        jdbc = new JdbcTemplate(new DriverManagerDataSource(
                "jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=PostgreSQL;DB_CLOSE_DELAY=-1", "sa", ""));
        jdbc.execute("create table categories(id varchar primary key, name varchar)");
        jdbc.execute("create table places(id varchar primary key, primary_category_id varchar)");
        jdbc.execute("create table posts(id varchar primary key, author_id varchar, post_type varchar, place_id varchar,"
                + " publish_status varchar, content varchar, published_at timestamp with time zone)");
        jdbc.execute("create table review_data(post_id varchar primary key, version bigint)");
        jdbc.execute("create table attribute_definitions(id varchar primary key, name varchar)");
        jdbc.execute("create table category_attributes(category_id varchar, attribute_id varchar)");
        jdbc.execute("create table review_attribute_answers(review_post_id varchar, attribute_id varchar, score int)");
        jdbc.execute("create table place_attribute_summary(place_id varchar, attribute_id varchar, average_score numeric)");
        jdbc.update("insert into attribute_definitions values ('quiet-space','Không gian yên tĩnh')");
        jdbc.update("insert into category_attributes values ('cafe','quiet-space')");
        jdbc.update("insert into categories values ('cafe','Cà phê')");
        jdbc.update("insert into places values ('p1','cafe')");
        jdbc.update("insert into place_attribute_summary values ('p1','quiet-space',3.5)");
        repository = new ReviewTasteInputRepository(jdbc, "PUBLIC");
    }

    private void review(String id, String author, String status, long daysAgo, Integer quietScore) {
        Timestamp at = Timestamp.from(Instant.parse("2026-12-01T00:00:00Z").minusSeconds(daysAgo * 86400));
        jdbc.update("insert into posts values (?,?, 'REVIEW','p1',?,?,?)", id, author, status, "nội dung " + id, at);
        jdbc.update("insert into review_data values (?,1)", id);
        if (quietScore != null) jdbc.update("insert into review_attribute_answers values (?,?,?)", id, "quiet-space", quietScore);
    }

    @Test
    void deletedAndDiscardedReviewsAndTheirAnswersAreNotReturned() {
        review("kept", "an", "PUBLISHED", 1, 4);
        review("gone", "an", "DELETED", 2, 1);
        review("dropped", "an", "DISCARDED", 3, 1);

        ReviewTasteInputResponse input = repository.tasteInput("an");

        assertThat(input.reviews()).extracting(ReviewTasteInputResponse.Review::reviewId).containsExactly("kept");
        assertThat(input.reviews().get(0).attributeAnswers()).singleElement().satisfies(answer -> {
            assertThat(answer.score()).isEqualTo(4);
            assertThat(answer.placeAverageScore()).isEqualByComparingTo("3.5");
        });
        // Deleted/discarded reviews do not inflate the platform-wide selection rate either.
        assertThat(input.selectionRates()).singleElement().satisfies(rate -> {
            assertThat(rate.answeredReviews()).isEqualTo(1);
            assertThat(rate.totalReviews()).isEqualTo(1);
        });
    }

    @Test
    void otherAuthorsReviewsAreNeverReturned() {
        review("mine", "an", "PUBLISHED", 1, 5);
        review("theirs", "binh", "PUBLISHED", 1, 2);

        assertThat(repository.tasteInput("an").reviews()).extracting(ReviewTasteInputResponse.Review::reviewId)
                .containsExactly("mine");
    }

    @Test
    void onlyTheLatestReviewAtAPlaceKeepsItsAnswerForAnAttribute() {
        review("old", "an", "PUBLISHED", 10, 5);
        review("new", "an", "PUBLISHED", 1, 2);

        ReviewTasteInputResponse input = repository.tasteInput("an");

        assertThat(input.reviews()).extracting(ReviewTasteInputResponse.Review::reviewId).containsExactly("new", "old");
        assertThat(input.reviews().get(0).attributeAnswers()).singleElement()
                .satisfies(answer -> assertThat(answer.score()).isEqualTo(2));
        assertThat(input.reviews().get(1).attributeAnswers()).isEmpty();
    }
}
