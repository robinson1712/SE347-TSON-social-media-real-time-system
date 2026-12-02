package com.socialapp.post.service;

import com.socialapp.post.repository.FanpagePromotionRepository;
import com.socialapp.post.repository.PlaceSummaryRepository;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import java.time.Instant;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * PB-48 on a real PostgreSQL schema (V1..V10). Runs only when POST_TEST_POSTGRES_URL is set.
 * Checks the schema accepts PROMOTION, that promotions never feed the Place rating R (AC2) and that
 * an ended promotion is kept with its history (AC3).
 */
@EnabledIfEnvironmentVariable(named = "POST_TEST_POSTGRES_URL", matches = "jdbc:postgresql:.*")
class FanpagePromotionPostgresTest {

    private DriverManagerDataSource admin;
    private JdbcTemplate jdbc;
    private String schema;

    @BeforeEach
    void setUp() {
        String url = System.getenv("POST_TEST_POSTGRES_URL");
        String user = System.getenv().getOrDefault("POST_TEST_POSTGRES_USER", "postgres");
        String password = System.getenv().getOrDefault("POST_TEST_POSTGRES_PASSWORD", "");
        admin = new DriverManagerDataSource(url, user, password);
        schema = "promotion_" + UUID.randomUUID().toString().replace("-", "");
        new JdbcTemplate(admin).execute("create schema " + schema);
        var dataSource = new DriverManagerDataSource(url + (url.contains("?") ? "&" : "?") + "currentSchema=" + schema, user, password);
        Flyway.configure().dataSource(dataSource).defaultSchema(schema).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(dataSource);
        jdbc.update("insert into places(id,name,primary_category_id,address) values ('place-1','Cafe','cafe','Addr')");
    }

    @AfterEach
    void dropSchema() {
        if (admin != null && schema != null) new JdbcTemplate(admin).execute("drop schema " + schema + " cascade");
    }

    @Test
    void promotionIsStoredAsTypedPostAndNeverCountsAsRating() {
        var promotions = new FanpagePromotionRepository(jdbc, schema);
        Instant now = Instant.parse("2026-06-01T10:00:00Z");
        promotions.insert("promo-1", "manager-1", "fanpage-1", "place-1", "Giảm 20%", "OFFER", null,
                now.plusSeconds(3600), now);

        Integer reviews = jdbc.queryForObject("select count(*) from review_data where post_id = 'promo-1'", Integer.class);
        assertThat(reviews).isZero();

        new PlaceSummaryRepository(jdbc, schema).recalculateRatingSummary("place-1");
        // The summary row exists but carries no rating: a promotion adds no REVIEW to R.
        assertThat(jdbc.queryForObject("select rating from place_rating_summary where place_id = 'place-1'", Object.class)).isNull();
        assertThat(jdbc.queryForObject("select review_count from place_rating_summary where place_id = 'place-1'", Integer.class))
                .isZero();
    }

    @Test
    void endedPromotionKeepsItsRowAndHistory() {
        var promotions = new FanpagePromotionRepository(jdbc, schema);
        Instant now = Instant.parse("2026-06-01T10:00:00Z");
        promotions.insert("promo-2", "manager-1", "fanpage-1", "place-1", "Sự kiện", "EVENT", now.minusSeconds(60),
                now.plusSeconds(3600), now.minusSeconds(60));
        promotions.markExpired("promo-2", now);
        promotions.markExpired("promo-2", now.plusSeconds(10));

        Object expiredAt = jdbc.queryForObject("select expired_at from fanpage_promotions where post_id = 'promo-2'", Object.class);
        assertThat(expiredAt).isNotNull();
        assertThat(jdbc.queryForObject("select count(*) from posts where id = 'promo-2'", Integer.class)).isEqualTo(1);
    }

    @Test
    void readAndLockQueriesRunOnRealPostgres() {
        var promotions = new FanpagePromotionRepository(jdbc, schema);
        Instant now = Instant.parse("2026-06-01T10:00:00Z");
        promotions.insert("promo-5", "manager-1", "fanpage-1", "place-1", "Ưu đãi", "OFFER", null, now.plusSeconds(60), now);

        var read = promotions.find("promo-5").orElseThrow();
        assertThat(read.get("fanpage_id")).isEqualTo("fanpage-1");
        assertThat(read.get("kind")).isEqualTo("OFFER");
        assertThat(read.get("business_status")).isEqualTo("ACTIVE");

        var locked = promotions.findForUpdate("promo-5").orElseThrow();
        assertThat(locked.get("content")).isEqualTo("Ưu đãi");
        assertThat(promotions.find("missing")).isEmpty();
    }

    @Test
    void placeLinkedReadExposesTheFanpageAndExpiryOfAPromotion() {
        var promotions = new FanpagePromotionRepository(jdbc, schema);
        Instant now = Instant.parse("2026-06-01T10:00:00Z");
        promotions.insert("promo-6", "manager-1", "fanpage-1", "place-1", "Sự kiện", "EVENT", null, null, now);
        promotions.markExpired("promo-6", now);

        var details = new com.socialapp.post.repository.PlaceLinkedPostRepository(jdbc, schema).promotion("promo-6").orElseThrow();
        assertThat(details.get("fanpage_id")).isEqualTo("fanpage-1");
        assertThat(details.get("expired_at")).isNotNull();
    }

    @Test
    void schemaRefusesUnknownPromotionKindsAndInvertedWindows() {
        var promotions = new FanpagePromotionRepository(jdbc, schema);
        Instant now = Instant.parse("2026-06-01T10:00:00Z");
        assertThatThrownBy(() -> promotions.insert("promo-3", "manager-1", "fanpage-1", "place-1", "x", "SALE", null,
                null, now)).isInstanceOf(org.springframework.dao.DataAccessException.class);
        assertThatThrownBy(() -> promotions.insert("promo-4", "manager-1", "fanpage-1", "place-1", "x", "EVENT",
                now.plusSeconds(60), now, now)).isInstanceOf(org.springframework.dao.DataAccessException.class);
    }
}
