package com.socialapp.auth.service;
import com.socialapp.common.exception.ApiException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase;
import org.springframework.test.context.TestPropertySource;
import java.util.List;
import java.util.concurrent.*;
import static org.assertj.core.api.Assertions.*;
@AutoConfigureTestDatabase(replace=AutoConfigureTestDatabase.Replace.NONE)
// create-drop builds tables without the migrations' partial indexes: keep them out of the schema other Postgres tests validate.
@TestPropertySource(properties={"spring.datasource.url=${AUTH_TEST_POSTGRES_URL:jdbc:postgresql://127.0.0.1:5432/auth_bootstrap_test}?currentSchema=password_change_test",
    "spring.jpa.properties.hibernate.default_schema=password_change_test","spring.jpa.properties.hibernate.hbm2ddl.create_namespaces=true"})
@EnabledIfEnvironmentVariable(named="RUN_NATIVE_POSTGRES_TESTS",matches="true")
class PasswordChangePostgresTest extends PasswordChangeApiTest {
    @Test void simultaneousChangesWithTheSameCurrentPasswordSucceedOnlyOnce() throws Exception {
        var start=new CountDownLatch(1); var pool=Executors.newFixedThreadPool(2);
        try {
            Callable<String> first=()->{start.await();try {change.change(id,"old-password","first-password");return "first-password";}catch(ApiException e){return null;}};
            Callable<String> second=()->{start.await();try {change.change(id,"old-password","second-password");return "second-password";}catch(ApiException e){return null;}};
            var a=pool.submit(first);var b=pool.submit(second);start.countDown();
            var results=new java.util.ArrayList<>(List.of(String.valueOf(a.get(15,TimeUnit.SECONDS)),String.valueOf(b.get(15,TimeUnit.SECONDS))));
            assertThat(results).containsOnlyOnce("null");
            results.remove("null");
            assertThat(encoder.matches(results.get(0),accounts.findById(id).orElseThrow().getPasswordHash())).isTrue();
        } finally {start.countDown();pool.shutdownNow();}
    }
}
