package com.socialapp.auth.service;

import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.datasource.init.ScriptUtils;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.boot.test.context.ConfigDataApplicationContextInitializer;
import org.springframework.boot.autoconfigure.flyway.FlywayProperties;
import org.springframework.boot.autoconfigure.orm.jpa.JpaProperties;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Configuration;
import java.sql.DriverManager;
import java.util.UUID;
import static org.assertj.core.api.Assertions.*;

/** The full PostgreSQL migration chain is covered by AuthSchemaMigrationPostgresTest. */
class PasswordResetMigrationTest {
    @Test void cloudMigrationsUseTheSameSchemaAsOtpPersistence() {
        new ApplicationContextRunner().withInitializer(new ConfigDataApplicationContextInitializer())
            .withUserConfiguration(Bindings.class)
            .withPropertyValues("spring.profiles.active=cloud-free", "spring.config.import=", "spring.cloud.config.enabled=false")
            .run(context->{
                assertThat(context).hasNotFailed();
                assertThat(context.getBean(FlywayProperties.class).getDefaultSchema()).isEqualTo("sma_auth");
                assertThat(context.getBean(JpaProperties.class).getProperties().get("hibernate.default_schema")).isEqualTo("sma_auth");
            });
    }
    @Configuration(proxyBeanMethods=false)
    @EnableConfigurationProperties({FlywayProperties.class,JpaProperties.class})
    static class Bindings {}

    @Test void createsOtpStorageAndPreservesExistingChallengeOnRerun() throws Exception {
        try (var connection=DriverManager.getConnection("jdbc:h2:mem:otp_"+UUID.randomUUID());
             var sql=connection.createStatement()) {
            var migration=new ClassPathResource("db/migration/V3__password_reset_otps.sql");
            assertThatCode(()->ScriptUtils.executeSqlScript(connection,migration)).doesNotThrowAnyException();
            sql.executeUpdate("insert into password_reset_otps(account_id,code_hash,expires_at,failed_attempts,used) "
                +"values ('existing','bcrypt-hash',TIMESTAMP WITH TIME ZONE '2026-11-21 00:10:00+00',4,false)");
            ScriptUtils.executeSqlScript(connection,migration);
            try(var rows=sql.executeQuery("select code_hash,failed_attempts,used from password_reset_otps where account_id='existing'")) {
                assertThat(rows.next()).isTrue();
                assertThat(rows.getString(1)).isEqualTo("bcrypt-hash");
                assertThat(rows.getInt(2)).isEqualTo(4);
                assertThat(rows.getBoolean(3)).isFalse();
            }
        }
    }
}
