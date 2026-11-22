package com.socialapp.auth.config;

import com.socialapp.auth.entity.Account;
import com.socialapp.auth.entity.AccountStatus;
import com.socialapp.auth.entity.RefreshToken;
import com.socialapp.auth.reset.PasswordResetOtp;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.FlywayException;
import org.hibernate.boot.model.naming.CamelCaseToUnderscoresNamingStrategy;
import org.hibernate.cfg.Configuration;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.hibernate.SessionFactory;

import java.sql.DriverManager;
import java.sql.SQLException;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** PostgreSQL migration tests. Each case owns a disposable schema. */
@EnabledIfEnvironmentVariable(named = "RUN_NATIVE_POSTGRES_TESTS", matches = "true")
class AuthSchemaMigrationPostgresTest {
    private final String url = System.getenv().getOrDefault(
            "AUTH_TEST_POSTGRES_URL", "jdbc:postgresql://127.0.0.1:5432/auth_bootstrap_test");
    private final String user = System.getenv().getOrDefault("DB_USER", "postgres");
    private final String password = System.getenv().getOrDefault("DB_PASSWORD", "socialapp-ci");

    @Test
    void cleanDatabaseRunsMigrationsAndMatchesJpaMappings() throws Exception {
        inSchema(schema -> {
            var flyway = flyway(schema, false);
            assertThat(flyway.migrate().migrationsExecuted).isEqualTo(3);
            assertThat(flyway.migrate().migrationsExecuted).isZero();
            try (var factory = hibernate(schema, "validate"); var session = factory.openSession()) {
                assertThat(session.createQuery("from Account", Account.class).list()).isEmpty();
                assertThat(session.createQuery("from PasswordResetOtp", PasswordResetOtp.class).list()).isEmpty();
            }
            execute(schema, "insert into accounts(id,email,password_hash,phone,status,full_name,created_at) "
                    + "values ('existing-active','existing-active@example.test','hash','+84901234567','ACTIVE','Existing',now())");
            assertPhoneRules(schema);
        });
    }

    @Test
    void existingHibernateSchemaIsBaselinedAndUpgradedWithoutLosingAccounts() throws Exception {
        inSchema(schema -> {
            try (var factory = hibernate(schema, "create"); var session = factory.openSession()) {
                var tx = session.beginTransaction();
                session.persist(Account.builder()
                        .id("legacy-active")
                        .email("legacy@example.test")
                        .passwordHash("hash")
                        .phone("+84 90-123 4567")
                        .status(AccountStatus.ACTIVE)
                        .fullName("Legacy")
                        .roles(List.of("USER"))
                        .createdAt(Instant.parse("2026-01-01T00:00:00Z"))
                        .build());
                session.persist(Account.builder()
                        .id("legacy-banned")
                        .email("legacy-banned@example.test")
                        .passwordHash("hash")
                        .phone("090 123-4567")
                        .status(AccountStatus.BANNED)
                        .fullName("Legacy banned")
                        .roles(List.of("USER"))
                        .createdAt(Instant.parse("2026-01-02T00:00:00Z"))
                        .build());
                tx.commit();
            }

            // Simulate the unversioned index created by the previous PR commit.
            execute(schema, "insert into password_reset_otps(account_id,code_hash,expires_at,failed_attempts,used) "
                    + "values ('legacy-active','existing-bcrypt-hash',now()+interval '10 minutes',4,false)");
            execute(schema, "create unique index uk_accounts_active_phone on accounts(phone) "
                    + "where status = 'ACTIVE' and phone is not null");
            assertThatThrownBy(() -> flyway(schema, false).migrate()).isInstanceOf(FlywayException.class);
            assertThat(flyway(schema, true).migrate().migrationsExecuted).isEqualTo(2);

            try (var factory = hibernate(schema, "validate"); var session = factory.openSession()) {
                var migrated = session.createQuery("from Account", Account.class).list();
                assertThat(migrated).hasSize(2);
                assertThat(migrated).extracting(Account::getPhone).containsOnly("+84901234567");
                assertThat(migrated).extracting(Account::getEmail)
                        .containsExactlyInAnyOrder("legacy@example.test", "legacy-banned@example.test");
                var otp=session.find(PasswordResetOtp.class,"legacy-active");
                assertThat(otp.getFailedAttempts()).isEqualTo(4);
                assertThat(otp.getCodeHash()).isEqualTo("existing-bcrypt-hash");
            }
            assertPhoneRules(schema);
        });
    }

    private Flyway flyway(String schema, boolean baseline) {
        return Flyway.configure()
                .dataSource(url, user, password)
                .defaultSchema(schema)
                .schemas(schema)
                .baselineVersion("1")
                .baselineOnMigrate(baseline)
                .load();
    }

    private SessionFactory hibernate(String schema, String ddl) {
        return new Configuration()
                .addAnnotatedClass(Account.class)
                .addAnnotatedClass(RefreshToken.class)
                .addAnnotatedClass(PasswordResetOtp.class)
                .setPhysicalNamingStrategy(new CamelCaseToUnderscoresNamingStrategy())
                .setProperty("hibernate.connection.url", url)
                .setProperty("hibernate.connection.username", user)
                .setProperty("hibernate.connection.password", password)
                .setProperty("hibernate.default_schema", schema)
                .setProperty("hibernate.hbm2ddl.auto", ddl)
                .buildSessionFactory();
    }

    private void assertPhoneRules(String schema) throws SQLException {
        assertRejected(schema, "23505", "insert into accounts(id,email,password_hash,phone,status,full_name,created_at) "
                + "values ('duplicate-active','duplicate-active@example.test','hash','+84901234567','ACTIVE','Duplicate',now())");
        execute(schema, "insert into accounts(id,email,password_hash,phone,status,full_name,created_at) "
                + "values ('banned-reuse','banned-reuse@example.test','hash','+84901234567','BANNED','Banned',now())");
    }

    private void assertRejected(String schema, String state, String sql) {
        assertThatThrownBy(() -> execute(schema, sql)).isInstanceOfSatisfying(SQLException.class,
                failure -> assertThat(failure.getSQLState()).isEqualTo(state));
    }

    private void execute(String schema, String sql) throws SQLException {
        try (var connection = DriverManager.getConnection(url, user, password);
             var statement = connection.createStatement()) {
            connection.setSchema(schema);
            statement.execute(sql);
        }
    }

    private void inSchema(SchemaTest test) throws Exception {
        var schema = "auth_migration_" + UUID.randomUUID().toString().replace("-", "");
        execute("public", "create schema " + schema);
        try {
            test.run(schema);
        } finally {
            execute("public", "drop schema " + schema + " cascade");
        }
    }

    @FunctionalInterface
    private interface SchemaTest {
        void run(String schema) throws Exception;
    }
}
