package com.socialapp.post.repository;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** The recommendation catalog query against the real Flyway schema (places have no merged_into column). */
@EnabledIfEnvironmentVariable(named = "POST_TEST_POSTGRES_URL", matches = "jdbc:postgresql:.*")
class PlaceRecommendationInputPostgresTest {
    private JdbcTemplate admin;
    private JdbcTemplate jdbc;
    private String schema;

    @BeforeEach
    void setup() {
        String url = System.getenv("POST_TEST_POSTGRES_URL");
        String user = System.getenv().getOrDefault("POST_TEST_POSTGRES_USER", "postgres");
        String password = System.getenv().getOrDefault("POST_TEST_POSTGRES_PASSWORD", "");
        admin = new JdbcTemplate(new DriverManagerDataSource(url, user, password));
        schema = "rec_input_" + UUID.randomUUID().toString().replace("-", "");
        admin.execute("create schema " + schema);
        Flyway.configure().dataSource(url, user, password).defaultSchema(schema).load().migrate();
        jdbc = new JdbcTemplate(new DriverManagerDataSource(
                url + (url.contains("?") ? "&" : "?") + "currentSchema=" + schema, user, password));
    }

    @AfterEach
    void cleanup() {
        if (schema != null) admin.execute("drop schema " + schema + " cascade");
    }

    @Test
    void mergedPlacesComeFromPlaceRedirectsAndAreLeftOut() {
        for (String id : new String[]{"a", "b", "c"}) {
            jdbc.update("insert into places(id,name,primary_category_id,latitude,longitude) values (?,?, 'cafe', 10, 106)", id, id);
        }
        jdbc.update("insert into place_redirects(source_place_id,target_place_id,kind,actor_id) values ('b','a','MERGED','admin')");
        // A relocation keeps the old Place readable here: only MERGED removes it from the catalog.
        jdbc.update("insert into place_redirects(source_place_id,target_place_id,kind,actor_id) values ('c','a','RELOCATED','admin')");

        var page = new PlaceRecommendationInputRepository(jdbc, schema).page("", 100);

        assertThat(page.places()).extracting(place -> place.placeId()).containsExactly("a", "c");
    }
}
