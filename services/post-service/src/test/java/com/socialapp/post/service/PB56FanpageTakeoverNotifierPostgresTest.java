package com.socialapp.post.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.event.FanpageTakeoverEvent;
import com.socialapp.common.event.PlaceProposalNotificationEvent;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * PB-56 (#96) on PostgreSQL with the real migrations: who is notified when an Official Fanpage
 * takes over a Place, that replays add nothing, that the event exposes no REVIEW, and that REVIEW
 * ownership, visibility and score are untouched.
 */
@EnabledIfEnvironmentVariable(named = "POST_TEST_POSTGRES_URL", matches = "jdbc:postgresql:.*")
class PB56FanpageTakeoverNotifierPostgresTest {

    private static final Instant APPROVED_AT = Instant.parse("2026-12-01T10:00:00Z");

    private final ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
    private JdbcTemplate adminJdbc;
    private JdbcTemplate jdbc;
    private String schema;
    private FanpageTakeoverNotifier notifier;

    @BeforeEach
    void setUp() {
        String url = System.getenv("POST_TEST_POSTGRES_URL");
        String user = System.getenv().getOrDefault("POST_TEST_POSTGRES_USER", "postgres");
        String password = System.getenv().getOrDefault("POST_TEST_POSTGRES_PASSWORD", "");
        adminJdbc = new JdbcTemplate(new DriverManagerDataSource(url, user, password));
        schema = "pb56_takeover_" + UUID.randomUUID().toString().replace("-", "");
        adminJdbc.execute("create schema " + schema);
        var dataSource = new DriverManagerDataSource(
                url + (url.contains("?") ? "&" : "?") + "currentSchema=" + schema, user, password);
        Flyway.configure().dataSource(dataSource).defaultSchema(schema).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(dataSource);
        notifier = new FanpageTakeoverNotifier(jdbc, mapper, schema);

        jdbc.update("insert into categories(id, name) values ('pb56-cafe', 'Cafe')");
        place("place-a");
        place("place-b");
        // Eligible at Place A: alice (two REVIEWs, notified once) and bob (FRIENDS REVIEW).
        review("r-alice-1", "alice", "place-a", "PUBLIC", "PUBLISHED", "2026-11-01T08:00:00Z", 5);
        review("r-alice-2", "alice", "place-a", "PUBLIC", "PUBLISHED", "2026-11-20T08:00:00Z", 4);
        review("r-bob", "bob", "place-a", "FRIENDS", "PUBLISHED", "2026-11-15T08:00:00Z", 2);
        // Not eligible: REVIEW after the approval, deleted REVIEW, SHARE, REVIEW at Place B.
        review("r-late", "late", "place-a", "PUBLIC", "PUBLISHED", "2026-12-02T08:00:00Z", 3);
        review("r-deleted", "erin", "place-a", "PUBLIC", "DELETED", null, 1);
        jdbc.update("insert into posts(id,author_id,privacy,post_type,place_id,publish_status,published_at,edit_count,version,content) "
                + "values ('s-frank','frank','PUBLIC','SHARE','place-a','PUBLISHED','2026-11-10T08:00:00Z',0,1,'share')");
        review("r-carol", "carol", "place-b", "PUBLIC", "PUBLISHED", "2026-11-10T08:00:00Z", 5);
    }

    @AfterEach
    void dropSchema() {
        adminJdbc.execute("drop schema if exists " + schema + " cascade");
    }

    @Test
    void ac2OnlyEarlierReviewAuthorsOfThatPlaceAreNotifiedOnce() {
        assertThat(notifier.enqueue(takeover("ver-1", "place-a"))).isEqualTo(2);

        assertThat(recipients()).containsExactly("alice", "bob");
    }

    @Test
    void ac4ReplayedOrRestartedConsumerAddsNoDuplicate() {
        notifier.enqueue(takeover("ver-1", "place-a"));

        assertThat(notifier.enqueue(takeover("ver-1", "place-a"))).isZero();
        assertThat(notifier.enqueue(takeover("ver-1", "place-a"))).isZero();
        assertThat(recipients()).containsExactly("alice", "bob");
    }

    @Test
    void takeoverOfAnotherPlaceNotifiesItsOwnAuthorsOnly() {
        notifier.enqueue(takeover("ver-1", "place-a"));
        notifier.enqueue(takeover("ver-2", "place-b"));

        assertThat(recipients()).containsExactly("alice", "bob", "carol");
    }

    @Test
    void ac5EventNamesOnlyThePlaceAndTheFanpage() throws Exception {
        notifier.enqueue(takeover("ver-1", "place-a"));

        List<Map<String, Object>> rows = jdbc.queryForList(
                "select event_id::text as id, aggregate_id, payload::text as body from post_outbox "
                        + "where event_type = 'PLACE_PROPOSAL_NOTIFICATION'");
        assertThat(rows).hasSize(2);
        for (Map<String, Object> row : rows) {
            String body = (String) row.get("body");
            assertThat(body).doesNotContain("r-alice", "r-bob", "FRIENDS", "author_score", "authorScore");
            var event = mapper.readValue(body, PlaceProposalNotificationEvent.class);
            assertThat(event.eventId()).isEqualTo(row.get("id"));
            assertThat(event.notificationType()).isEqualTo("FANPAGE_TAKEOVER");
            assertThat(event.targetType()).isEqualTo("PLACE");
            assertThat(event.targetId()).isEqualTo("place-a");
            assertThat(event.actorId()).isNull();
            assertThat(event.postId()).isNull();
            assertThat(event.reason()).isEqualTo("Highlands Q1");
            assertThat(row.get("aggregate_id")).isEqualTo("place-a");
        }
    }

    @Test
    void ac3ReviewsKeepAuthorVisibilityAndScore() {
        notifier.enqueue(takeover("ver-1", "place-a"));

        Map<String, Object> bob = jdbc.queryForMap(
                "select p.author_id, p.privacy, p.version, r.author_score from posts p join review_data r on r.post_id = p.id "
                        + "where p.id = 'r-bob'");
        assertThat(bob.get("author_id")).isEqualTo("bob");
        assertThat(bob.get("privacy")).isEqualTo("FRIENDS");
        assertThat(((Number) bob.get("version")).longValue()).isEqualTo(1L);
        assertThat(((Number) bob.get("author_score")).intValue()).isEqualTo(2);
    }

    @Test
    void ignoresIncompleteEvents() {
        assertThat(notifier.enqueue(null)).isZero();
        assertThat(notifier.enqueue(takeover(null, "place-a"))).isZero();
        assertThat(notifier.enqueue(takeover("ver-x", " "))).isZero();
        assertThat(recipients()).isEmpty();
    }

    private FanpageTakeoverEvent takeover(String verificationId, String placeId) {
        return new FanpageTakeoverEvent(verificationId, "fp-1", "Highlands Q1", placeId, APPROVED_AT);
    }

    private List<String> recipients() {
        return jdbc.queryForList("select payload->>'recipientId' from post_outbox "
                + "where payload->>'notificationType' = 'FANPAGE_TAKEOVER' order by 1", String.class);
    }

    private void place(String id) {
        jdbc.update("insert into places(id,name,primary_category_id,address,latitude,longitude) values (?,?,?,?,?,?)",
                id, id, "pb56-cafe", "1 Lê Lợi", 10.77, 106.69);
    }

    private void review(String id, String author, String placeId, String privacy, String status, String publishedAt,
                        int score) {
        jdbc.update("insert into posts(id,author_id,privacy,post_type,place_id,publish_status,published_at,version,content) "
                        + "values (?,?,?,'REVIEW',?,?,?::timestamptz,1,'review')",
                id, author, privacy, placeId, status, publishedAt);
        jdbc.update("insert into review_data(post_id, author_score) values (?, ?)", id, score);
    }
}
