package com.socialapp.post.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.exception.ForbiddenException;
import com.socialapp.common.exception.ResourceNotFoundException;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.post.repository.PlaceLinkedPostRepository;
import com.socialapp.post.repository.PlaceMergeRepository;
import com.socialapp.post.repository.PlaceReadRepository;
import com.socialapp.post.repository.PlaceSummaryRepository;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * PB-46 on a real PostgreSQL schema (V1..V11). Runs only when POST_TEST_POSTGRES_URL is set.
 * AC1 confirmation, AC2 post movement and redirect, AC3 single counting of reviews after the move,
 * AC4 relocation with fresh summaries, AC5 admin-only, replay with the same key and closed targets refused.
 */
@EnabledIfEnvironmentVariable(named = "POST_TEST_POSTGRES_URL", matches = "jdbc:postgresql:.*")
class PlaceMergePostgresTest {

    private static final Instant NOW = Instant.parse("2026-06-01T10:00:00Z");
    private final ObjectMapper mapper = new ObjectMapper();
    private DriverManagerDataSource admin;
    private JdbcTemplate jdbc;
    private String schema;
    private PlaceQueryService places;
    private PlaceMergeService merges;

    @BeforeEach
    void setUp() {
        String url = System.getenv("POST_TEST_POSTGRES_URL");
        String user = System.getenv().getOrDefault("POST_TEST_POSTGRES_USER", "postgres");
        String password = System.getenv().getOrDefault("POST_TEST_POSTGRES_PASSWORD", "");
        admin = new DriverManagerDataSource(url, user, password);
        schema = "place_merge_" + UUID.randomUUID().toString().replace("-", "");
        new JdbcTemplate(admin).execute("create schema " + schema);
        var dataSource = new DriverManagerDataSource(url + (url.contains("?") ? "&" : "?") + "currentSchema=" + schema, user, password);
        Flyway.configure().dataSource(dataSource).defaultSchema(schema).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(dataSource);

        var readRepository = new PlaceReadRepository(jdbc, schema);
        places = new PlaceQueryService(readRepository);
        var summaries = new PlaceSummaryRepository(jdbc, schema);
        merges = new PlaceMergeService(new PlaceMergeRepository(jdbc, schema), new PlaceLinkedPostRepository(jdbc, schema),
                summaries, places, mapper, Clock.fixed(NOW, ZoneOffset.UTC));
        CurrentUserContext.setForTests("admin-1", List.of("ADMIN"));

        place("place-a", "Cafe A", "cafe", "ACTIVE");
        place("place-b", "Cafe B", "cafe", "ACTIVE");
        place("place-closed", "Cafe Closed", "cafe", "PERMANENTLY_CLOSED");
        review("review-x", "author-x", "place-a", 4);
        review("review-y", "author-y", "place-b", 2);
        jdbc.update("insert into posts(id,author_id,content,privacy,post_type,place_id,publish_status,published_at,"
                + "edit_count,version) values ('share-z','author-z','share','PUBLIC','SHARE','place-a','PUBLISHED',?,0,1)",
                java.sql.Timestamp.from(NOW));
        jdbc.update("insert into review_creation_ledger(review_post_id,author_id,place_id,created_at) values "
                + "('review-x','author-x','place-a',?)", java.sql.Timestamp.from(NOW));
    }

    @AfterEach
    void tearDown() {
        CurrentUserContext.clearForTests();
        if (admin != null && schema != null) new JdbcTemplate(admin).execute("drop schema " + schema + " cascade");
    }

    @Test
    void mergeMovesValidPostsRedirectsAndCountsEachReviewOnce() throws Exception {
        JsonNode result = merges.merge("place-a", body("{\"targetId\":\"place-b\",\"confirmedSamePhysicalPlace\":true}"), "merge-1");

        assertThat(result.path("status").asText()).isEqualTo("MERGED");
        assertThat(result.path("movedPostCount").asLong()).isEqualTo(2);
        assertThat(jdbc.queryForObject("select count(*) from posts where place_id = 'place-a'", Integer.class)).isZero();
        assertThat(jdbc.queryForObject("select place_id from posts where id = 'review-x'", String.class)).isEqualTo("place-b");
        assertThat(jdbc.queryForObject("select author_id from posts where id = 'review-x'", String.class)).isEqualTo("author-x");
        assertThat(jdbc.queryForObject("select place_id from review_creation_ledger where review_post_id = 'review-x'", String.class))
                .isEqualTo("place-b");
        // AC3: two distinct REVIEW posts at the target, each counted once; the source summary is gone.
        assertThat(jdbc.queryForObject("select review_count from place_rating_summary where place_id = 'place-b'", Integer.class))
                .isEqualTo(2);
        assertThat(jdbc.queryForObject("select count(*) from place_rating_summary where place_id = 'place-a'", Integer.class)).isZero();
        // Admins can still read merged records; the public view must not show the source Place.
        CurrentUserContext.clearForTests();
        assertThatThrownBy(() -> places.getPlace("place-a")).isInstanceOf(ResourceNotFoundException.class);
        assertThat(jdbc.queryForObject("select kind from place_redirects where source_place_id = 'place-a'", String.class))
                .isEqualTo("MERGED");
        assertThat(merges.redirect("place-a").path("targetId").asText()).isEqualTo("place-b");
        assertThat(jdbc.queryForObject("select count(*) from place_admin_actions where source_place_id = 'place-a'", Integer.class))
                .isOne();
    }

    @Test
    void mergeMovesPromotionMetadataWithItsPostAndLeavesOtherPlacesAlone() {
        promotion("promo-a", "place-a");
        promotion("promo-closed", "place-closed");

        merges.merge("place-a", body("{\"targetId\":\"place-b\",\"confirmedSamePhysicalPlace\":true}"), "merge-promo");

        assertThat(jdbc.queryForObject("select place_id from posts where id = 'promo-a'", String.class)).isEqualTo("place-b");
        assertThat(jdbc.queryForObject("select place_id from fanpage_promotions where post_id = 'promo-a'", String.class))
                .isEqualTo("place-b");
        assertThat(jdbc.queryForObject("select fanpage_id from fanpage_promotions where post_id = 'promo-a'", String.class))
                .isEqualTo("page-1");
        assertThat(jdbc.queryForObject("select place_id from fanpage_promotions where post_id = 'promo-closed'", String.class))
                .isEqualTo("place-closed");
    }

    @Test
    void sameKeyReplaysTheStoredResultAndADifferentPayloadIsRefused() throws Exception {
        JsonNode first = merges.merge("place-a", body("{\"targetId\":\"place-b\",\"confirmedSamePhysicalPlace\":true}"), "merge-2");
        JsonNode replay = merges.merge("place-a", body("{\"targetId\":\"place-b\",\"confirmedSamePhysicalPlace\":true}"), "merge-2");
        assertThat(replay).isEqualTo(first);
        assertThat(jdbc.queryForObject("select count(*) from place_admin_actions", Integer.class)).isOne();

        assertThatThrownBy(() -> merges.merge("place-a", body("{\"targetId\":\"place-closed\",\"confirmedSamePhysicalPlace\":true}"), "merge-2"))
                .isInstanceOf(PostPayloadFailure.class)
                .satisfies(error -> assertThat(((PostPayloadFailure) error).status()).isEqualTo(409));
    }

    @Test
    void mergeWithoutConfirmationOrIntoAClosedPlaceChangesNothing() {
        assertThatThrownBy(() -> merges.merge("place-a", body("{\"targetId\":\"place-b\"}"), "merge-3"))
                .isInstanceOf(PostPayloadFailure.class).hasMessageContaining("Confirm");
        assertThatThrownBy(() -> merges.merge("place-a", body("{\"targetId\":\"place-closed\",\"confirmedSamePhysicalPlace\":true}"), "merge-4"))
                .isInstanceOf(PostPayloadFailure.class).hasMessageContaining("cannot receive");
        assertThat(jdbc.queryForObject("select record_status from places where id = 'place-a'", String.class)).isEqualTo("ACTIVE");
        assertThat(jdbc.queryForObject("select count(*) from posts where place_id = 'place-a'", Integer.class)).isEqualTo(2);
    }

    @Test
    void onlyAnAdminMayMerge() {
        CurrentUserContext.setForTests("user-1", List.of("USER"));
        assertThatThrownBy(() -> merges.merge("place-a", body("{\"targetId\":\"place-b\",\"confirmedSamePhysicalPlace\":true}"), "merge-5"))
                .isInstanceOf(ForbiddenException.class);
        assertThat(jdbc.queryForObject("select record_status from places where id = 'place-a'", String.class)).isEqualTo("ACTIVE");
    }

    @Test
    void relocationCreatesANewPlaceAndKeepsTheOldHistory() throws Exception {
        JsonNode result = merges.relocate("place-b",
                body("{\"address\":\"12 Lê Lợi\",\"latitude\":10.77,\"longitude\":106.70}"), "relocate-1");
        String newId = result.path("newPlaceId").asText();

        assertThat(result.path("status").asText()).isEqualTo("RELOCATED");
        assertThat(jdbc.queryForObject("select business_status from places where id = 'place-b'", String.class)).isEqualTo("RELOCATED");
        assertThat(jdbc.queryForObject("select record_status from places where id = 'place-b'", String.class)).isEqualTo("ACTIVE");
        // AC4: the old Place keeps its posts; the new one starts with its own identity and no summaries.
        assertThat(jdbc.queryForObject("select place_id from posts where id = 'review-y'", String.class)).isEqualTo("place-b");
        assertThat(jdbc.queryForObject("select address from places where id = ?", String.class, newId)).isEqualTo("12 Lê Lợi");
        assertThat(jdbc.queryForObject("select count(*) from place_rating_summary where place_id = ?", Integer.class, newId)).isZero();
        assertThat(merges.redirect("place-b").path("targetId").asText()).isEqualTo(newId);
        assertThat(merges.redirect("place-b").path("kind").asText()).isEqualTo("RELOCATED");
        // A relocated Place refuses new writes at the guard level and cannot be relocated twice.
        assertThatThrownBy(() -> merges.relocate("place-b", body("{\"address\":\"Other\"}"), "relocate-2"))
                .isInstanceOf(PostPayloadFailure.class);
    }

    @Test
    void relocationNeedsAnAddressAndValidCoordinates() {
        assertThatThrownBy(() -> merges.relocate("place-b", body("{\"latitude\":10.7,\"longitude\":106.7}"), "relocate-3"))
                .isInstanceOf(PostPayloadFailure.class);
        assertThatThrownBy(() -> merges.relocate("place-b", body("{\"address\":\"A\",\"latitude\":10.7}"), "relocate-4"))
                .isInstanceOf(PostPayloadFailure.class);
        assertThatThrownBy(() -> merges.relocate("place-b", body("{\"address\":\"A\",\"latitude\":91,\"longitude\":1}"), "relocate-5"))
                .isInstanceOf(PostPayloadFailure.class);
    }

    private void place(String id, String name, String category, String businessStatus) {
        jdbc.update("insert into places(id,name,primary_category_id,address,business_status) values (?,?,?,?,?)",
                id, name, category, "Addr " + id, businessStatus);
    }

    private void review(String id, String author, String placeId, int score) {
        jdbc.update("insert into posts(id,author_id,content,privacy,post_type,place_id,publish_status,published_at,version)"
                + " values (?,?,'review','PUBLIC','REVIEW',?,'PUBLISHED',?,1)", id, author, placeId, java.sql.Timestamp.from(NOW));
        jdbc.update("insert into review_data(post_id, author_score) values (?, ?)", id, score);
    }

    private void promotion(String id, String placeId) {
        jdbc.update("insert into posts(id,author_id,content,privacy,post_type,place_id,publish_status,published_at,version)"
                + " values (?,'manager-1','promo','PUBLIC','PROMOTION',?,'PUBLISHED',?,1)",
                id, placeId, java.sql.Timestamp.from(NOW));
        jdbc.update("insert into fanpage_promotions(post_id,place_id,fanpage_id,created_by,kind,updated_at) "
                + "values (?,?,'page-1','manager-1','OFFER',?)", id, placeId, java.sql.Timestamp.from(NOW));
    }

    private JsonNode body(String json) {
        try {
            return mapper.readTree(json);
        } catch (Exception ex) {
            throw new IllegalStateException(ex);
        }
    }
}
