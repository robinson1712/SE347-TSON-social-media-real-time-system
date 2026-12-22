package com.socialapp.post.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.post.client.FanpagePlaceAccessClient;
import com.socialapp.post.repository.FanpagePlaceRepository;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** PB-32 against real PostgreSQL: V8 tables, upserts and the canonical Place staying untouched. */
@EnabledIfEnvironmentVariable(named = "POST_TEST_POSTGRES_URL", matches = "jdbc:postgresql:.*")
class FanpagePlacePostgresTest {
    private final Instant now = Instant.parse("2026-11-26T00:00:00Z");
    private final FanpagePlaceAccessClient access = mock(FanpagePlaceAccessClient.class);
    private JdbcTemplate admin;
    private JdbcTemplate jdbc;
    private String schema;
    private FanpagePlaceRepository repository;
    private FanpagePlaceService service;

    @BeforeEach
    void setup() {
        String url = System.getenv("POST_TEST_POSTGRES_URL");
        String user = System.getenv().getOrDefault("POST_TEST_POSTGRES_USER", "postgres");
        String password = System.getenv().getOrDefault("POST_TEST_POSTGRES_PASSWORD", "");
        admin = new JdbcTemplate(new DriverManagerDataSource(url, user, password));
        schema = "fanpage_place_" + UUID.randomUUID().toString().replace("-", "");
        admin.execute("create schema " + schema);
        Flyway.configure().dataSource(url, user, password).defaultSchema(schema).load().migrate();
        var dataSource = new DriverManagerDataSource(url + (url.contains("?") ? "&" : "?") + "currentSchema=" + schema, user, password);
        jdbc = new JdbcTemplate(dataSource);
        repository = new FanpagePlaceRepository(jdbc, schema);
        service = new FanpagePlaceService(repository, access, mock(com.socialapp.post.client.PostMediaClient.class), new TransactionTemplate(new DataSourceTransactionManager(dataSource)),
                new ObjectMapper(), Clock.fixed(now, ZoneOffset.UTC));
        jdbc.update("insert into places(id,name,primary_category_id,address,latitude,longitude) values ('place-x','Cafe X','cafe','1 Street',10.5,106.7)");
        jdbc.update("insert into places(id,name,primary_category_id,business_status) values ('place-closed','Old','cafe','PERMANENTLY_CLOSED')");
        insertReview("review-x", "place-x");
        insertReview("review-closed", "place-closed");
        when(access.get(anyString(), anyString(), anyString())).thenReturn(new FanpagePlaceAccessClient.PlaceAccess(true, true));
    }

    private void insertReview(String id, String place) {
        Timestamp at = Timestamp.from(now);
        jdbc.update("insert into posts(id,author_id,content,privacy,post_type,place_id,publish_status,published_at,edit_count,version,created_at,updated_at) "
                + "values (?,'author','Ngon','FRIENDS','REVIEW',?,'PUBLISHED',?,null,1,?,?)", id, place, at, at, at);
        jdbc.update("insert into review_data(post_id,author_score) values (?,4)", id);
    }

    @AfterEach
    void cleanup() {
        if (schema != null) admin.execute("drop schema " + schema + " cascade");
    }

    @Test
    void replyIsUpsertedOncePerReviewAndKeepsTheReviewUntouched() throws Exception {
        var mapper = new ObjectMapper();
        service.reply("review-x", "manager-a", "page-a", mapper.readTree("{\"content\":\"Cảm ơn\"}"));
        var second = service.reply("review-x", "manager-b", "page-a", mapper.readTree("{\"content\":\"Cảm ơn nhiều\"}"));

        assertThat(second).containsEntry("content", "Cảm ơn nhiều").containsEntry("fanpageId", "page-a");
        assertThat(jdbc.queryForObject("select count(*) from review_fanpage_replies", Integer.class)).isEqualTo(1);
        assertThat(jdbc.queryForObject("select content from posts where id='review-x'", String.class)).isEqualTo("Ngon");
        assertThat(jdbc.queryForObject("select author_score from review_data where post_id='review-x'", Integer.class)).isEqualTo(4);
        assertThat(repository.repliesFor(List.of("review-x", "review-closed"))).containsOnlyKeys("review-x");

        Throwable closed = catchThrowable(() -> service.reply("review-closed", "manager-a", "page-a",
                mapper.readTree("{\"content\":\"Hi\"}")));
        assertThat(((PostPayloadFailure) closed).code()).isEqualTo("PLACE_CLOSED");
    }

    @Test
    void selfDeclaredInfoAndAmenitiesNeverChangeTheCanonicalPlace() throws Exception {
        var mapper = new ObjectMapper();
        service.updateSelfDeclared("place-x", "manager-a", "page-a", mapper.readTree("""
                {"openingHours":[{"day":"MON","open":"07:00","close":"22:00"}],
                 "menuMediaIds":["menu-1"],"photoMediaIds":["photo-1"],"amenityIds":["wifi","parking"]}"""));
        var view = service.updateSelfDeclared("place-x", "manager-a", "page-a",
                mapper.readTree("{\"amenityIds\":[\"wifi\"]}"));

        assertThat(view.get("amenities")).isEqualTo(List.of(Map.of("id", "wifi", "name", "Wi-Fi")));
        assertThat(view.get("openingHours").toString()).isEqualTo("[]");
        assertThat(jdbc.queryForList("select amenity_id from place_declared_amenities where place_id='place-x'", String.class))
                .containsExactly("wifi");
        var place = jdbc.queryForMap("select name, address, latitude, longitude from places where id='place-x'");
        assertThat(place).containsEntry("name", "Cafe X").containsEntry("address", "1 Street")
                .containsEntry("latitude", 10.5).containsEntry("longitude", 106.7);
        assertThat(repository.amenityDefinitions()).extracting(row -> row.get("id")).contains("wifi", "parking");
    }
}
