package com.socialapp.post.stats;

import com.socialapp.common.exception.GlobalExceptionHandler;
import com.socialapp.common.security.CurrentUserContext;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * PB-49 (#95) on PostgreSQL with the real migrations: only Admin reads the totals, each total
 * matches the committed rows, waiting/discarded/removed posts never count as published, and the
 * time and category filters count only matching rows.
 */
@EnabledIfEnvironmentVariable(named = "POST_TEST_POSTGRES_URL", matches = "jdbc:postgresql:.*")
class AdminContentStatsPostgresTest {

    private static final Instant NOW = Instant.parse("2026-12-01T00:00:00Z");

    private JdbcTemplate adminJdbc;
    private JdbcTemplate jdbc;
    private String schema;
    private AdminContentStatsService service;
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        String url = System.getenv("POST_TEST_POSTGRES_URL");
        String user = System.getenv().getOrDefault("POST_TEST_POSTGRES_USER", "postgres");
        String password = System.getenv().getOrDefault("POST_TEST_POSTGRES_PASSWORD", "");
        adminJdbc = new JdbcTemplate(new DriverManagerDataSource(url, user, password));
        schema = "pb49_stats_" + UUID.randomUUID().toString().replace("-", "");
        adminJdbc.execute("create schema " + schema);
        Flyway.configure().dataSource(url, user, password).defaultSchema(schema)
                .locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(new DriverManagerDataSource(
                url + (url.contains("?") ? "&" : "?") + "currentSchema=" + schema, user, password));
        service = new AdminContentStatsService(jdbc, schema);
        mvc = MockMvcBuilders.standaloneSetup(new AdminContentStatsController(service))
                .setControllerAdvice(new GlobalExceptionHandler()).build();
        seed();
    }

    @AfterEach
    void tearDown() {
        CurrentUserContext.clearForTests();
        adminJdbc.execute("drop schema if exists " + schema + " cascade");
    }

    @Test
    void ac1OnlyAdminReadsTheTotals() throws Exception {
        mvc.perform(get("/api/posts/admin/stats")).andExpect(status().isUnauthorized());
        CurrentUserContext.setForTests("user-1", List.of("USER"));
        mvc.perform(get("/api/posts/admin/stats"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.data").doesNotExist());

        CurrentUserContext.setForTests("admin-1", List.of("USER", "ADMIN"));
        mvc.perform(get("/api/posts/admin/stats"))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", org.hamcrest.Matchers.containsString("no-store")))
                .andExpect(jsonPath("$.data.places.total").value(4));
    }

    @Test
    void ac2TotalsMatchCommittedRowsAndUnpublishedPostsStaySeparate() {
        CurrentUserContext.setForTests("admin-1", List.of("ADMIN"));

        var stats = service.stats(null, null, null, NOW);

        assertThat(stats.places().total()).isEqualTo(4);
        assertThat(stats.places().byRecordStatus()).containsEntry("ACTIVE", 3L).containsEntry("ARCHIVED", 1L).containsEntry("MERGED", 0L);
        assertThat(stats.places().byBusinessStatus()).containsEntry("PERMANENTLY_CLOSED", 1L);
        assertThat(stats.proposals().byStatus()).containsEntry("PENDING", 1L).containsEntry("APPROVED", 1L).containsEntry("REJECTED", 1L);
        assertThat(stats.posts().published()).containsEntry("SHARE", 1L).containsEntry("REVIEW", 2L).containsEntry("LEGACY", 1L);
        assertThat(stats.posts().publishedTotal()).isEqualTo(4);
        assertThat(stats.posts().pending()).isEqualTo(1);
        assertThat(stats.posts().discarded()).isEqualTo(1);
        assertThat(stats.posts().removed()).isEqualTo(1);
        // Cross-check against the source table: published typed posts only.
        assertThat(jdbc.queryForObject("select count(*) from posts where publish_status = 'PUBLISHED'", Long.class)).isEqualTo(3L);
    }

    @Test
    void ac3TimeWindowCountsOnlyRowsInsideIt() {
        CurrentUserContext.setForTests("admin-1", List.of("ADMIN"));

        var november = service.stats(Instant.parse("2026-11-01T00:00:00Z"), Instant.parse("2026-12-01T00:00:00Z"), null, NOW);

        assertThat(november.posts().published()).containsEntry("REVIEW", 1L).containsEntry("SHARE", 1L).containsEntry("LEGACY", 0L);
        assertThat(november.proposals().total()).isEqualTo(2);
        // Total and status breakdown cover only Places created in the window (place-food).
        assertThat(november.places().total()).isEqualTo(1);
        assertThat(november.places().byRecordStatus()).containsEntry("ACTIVE", 1L).containsEntry("ARCHIVED", 0L);
        assertThat(november.places().byBusinessStatus()).containsEntry("ACTIVE", 1L).containsEntry("PERMANENTLY_CLOSED", 0L);
        // Places created earlier only appear in the separately labelled running total.
        assertThat(november.places().cumulative().total()).isEqualTo(4);
        assertThat(november.places().cumulative().byRecordStatus()).containsEntry("ARCHIVED", 1L);
        assertThat(november.places().cumulative().byBusinessStatus()).containsEntry("PERMANENTLY_CLOSED", 1L);

        // A window starting after place-cafe-1 and place-old leaves them out of the status breakdown.
        var fromOct2 = service.stats(Instant.parse("2026-10-02T00:00:00Z"), Instant.parse("2026-12-01T00:00:00Z"), null, NOW);
        assertThat(fromOct2.places().total()).isEqualTo(2);
        assertThat(fromOct2.places().byRecordStatus()).containsEntry("ACTIVE", 2L).containsEntry("ARCHIVED", 0L);
        assertThat(fromOct2.places().byBusinessStatus()).containsEntry("ACTIVE", 1L).containsEntry("PERMANENTLY_CLOSED", 1L);
    }

    @Test
    void ac3CategoryFilterLimitsPlacesProposalsAndLinkedPosts() {
        CurrentUserContext.setForTests("admin-1", List.of("ADMIN"));

        var food = service.stats(null, null, "pb49-food", NOW);

        assertThat(food.places().total()).isEqualTo(1);
        assertThat(food.proposals().total()).isEqualTo(1);
        assertThat(food.posts().published()).containsEntry("REVIEW", 1L).containsEntry("SHARE", 0L).doesNotContainKey("LEGACY");
        assertThat(food.posts().pending()).isEqualTo(1);
    }

    @Test
    void ac4ResponseCarriesOnlyCounts() throws Exception {
        CurrentUserContext.setForTests("admin-1", List.of("ADMIN"));
        String body = mvc.perform(get("/api/posts/admin/stats")).andReturn().getResponse().getContentAsString();

        assertThat(body).doesNotContain("author-", "review-", "share-", "legacy-1", "Ngon", "FRIENDS");
    }

    @Test
    void ac5EmptyDatabaseReportsRealZerosAndBadInputIsRefused() throws Exception {
        jdbc.execute("delete from review_data; delete from posts; delete from place_proposals; delete from places");
        CurrentUserContext.setForTests("admin-1", List.of("ADMIN"));

        var empty = service.stats(null, null, null, NOW);
        assertThat(empty.places().total()).isZero();
        assertThat(empty.places().cumulative().total()).isZero();
        assertThat(empty.posts().publishedTotal()).isZero();

        mvc.perform(get("/api/posts/admin/stats").param("from", "2026-12-02T00:00:00Z").param("to", "2026-12-01T00:00:00Z"))
                .andExpect(status().isBadRequest());
        mvc.perform(get("/api/posts/admin/stats").param("categoryId", "no-such-category"))
                .andExpect(status().isBadRequest());
    }

    private void seed() {
        jdbc.update("insert into categories(id, name) values ('pb49-cafe', 'Cafe'), ('pb49-food', 'Food')");
        place("place-cafe-1", "pb49-cafe", "ACTIVE", "ACTIVE", "2026-10-01T00:00:00Z");
        place("place-cafe-2", "pb49-cafe", "ACTIVE", "PERMANENTLY_CLOSED", "2026-10-02T00:00:00Z");
        place("place-food", "pb49-food", "ACTIVE", "ACTIVE", "2026-11-10T00:00:00Z");
        place("place-old", "pb49-cafe", "ARCHIVED", "ACTIVE", "2026-09-01T00:00:00Z");

        proposal("prop-approved", "pb49-cafe", "APPROVED", "place-cafe-1", "2026-10-01T00:00:00Z");
        proposal("prop-rejected", "pb49-cafe", "REJECTED", null, "2026-11-02T00:00:00Z");
        proposal("prop-pending", "pb49-food", "PENDING", null, "2026-11-03T00:00:00Z");

        typed("review-1", "REVIEW", "place-cafe-1", null, "PUBLISHED", "2026-10-05T00:00:00Z", "PUBLIC");
        typed("review-2", "REVIEW", "place-food", null, "PUBLISHED", "2026-11-15T00:00:00Z", "FRIENDS");
        typed("share-1", "SHARE", "place-cafe-1", null, "PUBLISHED", "2026-11-20T00:00:00Z", "PUBLIC");
        typed("review-pending", "REVIEW", null, "prop-pending", "PENDING_PLACE", null, "PUBLIC");
        typed("share-discarded", "SHARE", "place-cafe-2", null, "DISCARDED", null, "PUBLIC");
        typed("review-deleted", "REVIEW", "place-cafe-1", null, "DELETED", null, "PUBLIC");
        jdbc.update("insert into posts(id,author_id,privacy,content,created_at) values ('legacy-1','author-9','PUBLIC','Ngon','2026-10-10T00:00:00Z')");
    }

    private void place(String id, String category, String record, String business, String createdAt) {
        jdbc.update("insert into places(id,name,primary_category_id,address,latitude,longitude,record_status,business_status,created_at) "
                + "values (?,?,?,?,?,?,?,?,?::timestamptz)", id, id, category, "1 Lê Lợi", 10.77, 106.69, record, business, createdAt);
    }

    private void proposal(String id, String category, String status, String placeId, String createdAt) {
        jdbc.update("insert into place_proposals(id,proposer_id,name,primary_category_id,address,status,place_id,created_at) "
                + "values (?,?,?,?,?,?,?,?::timestamptz)", id, "author-p", id, category, "1 Lê Lợi", status, placeId, createdAt);
    }

    private void typed(String id, String type, String placeId, String proposalId, String status, String publishedAt, String privacy) {
        String created = publishedAt != null ? publishedAt : "2026-11-25T00:00:00Z";
        jdbc.update("insert into posts(id,author_id,privacy,post_type,place_id,place_proposal_id,publish_status,published_at,edit_count,version,content,created_at) "
                        + "values (?,?,?,?,?,?,?,?::timestamptz,?,1,'Ngon',?::timestamptz)",
                id, "author-" + id, privacy, type, placeId, proposalId, status, publishedAt,
                "SHARE".equals(type) ? 0 : null, created);
        if ("REVIEW".equals(type)) {
            jdbc.update("insert into review_data(post_id, author_score) values (?, 4)", id);
        }
    }
}
