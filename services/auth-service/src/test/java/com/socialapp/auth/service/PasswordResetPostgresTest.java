package com.socialapp.auth.service;
import com.socialapp.common.exception.ApiException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase;
import org.springframework.test.context.TestPropertySource;
import java.util.concurrent.*;
import static org.assertj.core.api.Assertions.*;
@AutoConfigureTestDatabase(replace=AutoConfigureTestDatabase.Replace.NONE)
// create-drop không dùng Flyway nên chạy trong schema riêng; nếu dùng public, bảng do Hibernate tạo sẽ thiếu
// unique index SĐT và làm hỏng các test PostgreSQL khác dùng chung database.
@TestPropertySource(properties={
    "spring.datasource.url=${AUTH_TEST_POSTGRES_URL:jdbc:postgresql://127.0.0.1:5432/auth_bootstrap_test}?currentSchema=auth_password_reset_test",
    "spring.datasource.hikari.connection-init-sql=create schema if not exists auth_password_reset_test"})
@EnabledIfEnvironmentVariable(named="RUN_NATIVE_POSTGRES_TESTS",matches="true")
class PasswordResetPostgresTest extends PasswordResetApiTest {
    @Test void simultaneousConfirmConsumesOtpOnlyOnce() throws Exception {
        reset.request("alice@example.test"); String otp=code();
        var start=new CountDownLatch(1); var pool=Executors.newFixedThreadPool(2);
        try {
            Callable<Boolean> operation=()->{start.await();try {reset.reset("alice@example.test",otp,"new-password");return true;}catch(ApiException e){return false;}};
            var a=pool.submit(operation);var b=pool.submit(operation);start.countDown();
            assertThat(java.util.List.of(a.get(15,TimeUnit.SECONDS),b.get(15,TimeUnit.SECONDS))).containsExactlyInAnyOrder(true,false);
        } finally {start.countDown();pool.shutdownNow();}
    }
}
