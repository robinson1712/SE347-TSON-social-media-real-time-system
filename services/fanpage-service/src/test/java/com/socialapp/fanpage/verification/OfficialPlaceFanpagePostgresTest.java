package com.socialapp.fanpage.verification;

import com.socialapp.fanpage.verification.VerificationModel.BusinessSector;
import com.socialapp.fanpage.verification.VerificationModel.EvidenceKind;
import org.hibernate.SessionFactory;
import org.hibernate.cfg.Configuration;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** PB-31 AC4 backstop: the schema itself never holds two Official Fanpages for one Place. */
@EnabledIfEnvironmentVariable(named = "POST_TEST_POSTGRES_URL", matches = "jdbc:postgresql:.*")
class OfficialPlaceFanpagePostgresTest {
    private final String url = System.getenv("POST_TEST_POSTGRES_URL");
    private final String user = System.getenv().getOrDefault("POST_TEST_POSTGRES_USER", "postgres");
    private final String password = System.getenv().getOrDefault("POST_TEST_POSTGRES_PASSWORD", "");
    private final String schema = "fanpage_verify_" + UUID.randomUUID().toString().replace("-", "");
    private JdbcTemplate admin;
    private SessionFactory sessions;

    @BeforeEach
    void setUp() {
        admin = new JdbcTemplate(new DriverManagerDataSource(url, user, password));
        admin.execute("create schema " + schema);
        sessions = new Configuration()
                .addAnnotatedClass(FanpageVerification.class)
                .addAnnotatedClass(OfficialPlaceFanpage.class)
                .setPhysicalNamingStrategy(new org.hibernate.boot.model.naming.CamelCaseToUnderscoresNamingStrategy())
                .setProperty("hibernate.connection.url", url)
                .setProperty("hibernate.connection.username", user)
                .setProperty("hibernate.connection.password", password)
                .setProperty("hibernate.default_schema", schema)
                .setProperty("hibernate.hbm2ddl.auto", "create")
                .buildSessionFactory();
    }

    @AfterEach
    void tearDown() {
        if (sessions != null) sessions.close();
        admin.execute("drop schema " + schema + " cascade");
    }

    @Test
    void secondGrantForSamePlaceIsRejectedByPrimaryKeyAndEvidenceIsPersisted() {
        sessions.inTransaction(session -> {
            session.persist(FanpageVerification.builder().fanpageId("page-a").placeId("place-x").requesterId("u")
                    .sector(BusinessSector.CAFE_FOOD).createdAt(Instant.now())
                    .evidence(new java.util.ArrayList<>(List.of(new FanpageVerification.Evidence(EvidenceKind.SPACE, "m1"),
                            new FanpageVerification.Evidence(EvidenceKind.MENU, "m2")))).build());
            session.persist(grant("place-x", "page-a"));
        });
        assertThatThrownBy(() -> sessions.inTransaction(session -> session.persist(grant("place-x", "page-b"))))
                .isInstanceOf(RuntimeException.class);

        assertThat(admin.queryForObject("select count(*) from " + schema + ".official_place_fanpages where place_id='place-x'", Long.class)).isEqualTo(1);
        assertThat(admin.queryForObject("select fanpage_id from " + schema + ".official_place_fanpages", String.class)).isEqualTo("page-a");
        assertThat(admin.queryForObject("select count(*) from " + schema + ".fanpage_verification_evidence", Long.class)).isEqualTo(2);
        sessions.inTransaction(session -> assertThat(session.createQuery("from FanpageVerification", FanpageVerification.class)
                .getSingleResult().evidenceComplete()).isTrue());
    }

    private static OfficialPlaceFanpage grant(String place, String page) {
        return OfficialPlaceFanpage.builder().placeId(place).fanpageId(page).verificationId(UUID.randomUUID().toString())
                .grantedAt(Instant.now()).build();
    }
}
