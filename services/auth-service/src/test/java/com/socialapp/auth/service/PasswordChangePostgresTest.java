package com.socialapp.auth.service;
import com.socialapp.common.exception.ApiException;
import com.socialapp.common.exception.UnauthorizedException;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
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
    @Autowired PlatformTransactionManager transactionManager;

    /** Runs {@code work} in its own transaction on another thread and keeps it open until {@code commit} opens. */
    Future<?> holdTransaction(ExecutorService pool,CountDownLatch commit,Runnable work,CountDownLatch done) {
        return pool.submit(()->new TransactionTemplate(transactionManager).executeWithoutResult(status->{
            work.run(); done.countDown();
            try { if(!commit.await(15,TimeUnit.SECONDS)) throw new IllegalStateException("commit latch timed out"); }
            catch(InterruptedException e){Thread.currentThread().interrupt();throw new IllegalStateException(e);}
        }));
    }

    @Test void loginWithTheOldPasswordDuringAChangeCannotCreateASession() throws Exception {
        var pool=Executors.newFixedThreadPool(2); var commit=new CountDownLatch(1); var changed=new CountDownLatch(1);
        try {
            // The change has revoked old refresh tokens but not committed yet.
            var changing=holdTransaction(pool,commit,()->change.change(id,"old-password","new-password"),changed);
            assertThat(changed.await(15,TimeUnit.SECONDS)).isTrue();
            var login=pool.submit(()->auth.login(login("old-password")));
            Thread.sleep(500);
            assertThat(login.isDone()).as("login must wait for the account row held by the change").isFalse();
            commit.countDown(); changing.get(15,TimeUnit.SECONDS);
            assertThatThrownBy(()->login.get(15,TimeUnit.SECONDS)).hasCauseInstanceOf(UnauthorizedException.class);
            assertThat(refresh.findAll()).allSatisfy(row->assertThat(row.isRevoked()).isFalse()).hasSize(1);
        } finally {commit.countDown();pool.shutdownNow();}
    }

    @Test void loginThatWinsTheRaceIsRevokedByTheChange() throws Exception {
        var pool=Executors.newFixedThreadPool(2); var commit=new CountDownLatch(1); var loggedIn=new CountDownLatch(1);
        var session=new java.util.concurrent.atomic.AtomicReference<com.socialapp.auth.dto.AuthResponse>();
        try {
            var login=holdTransaction(pool,commit,()->session.set(auth.login(login("old-password"))),loggedIn);
            assertThat(loggedIn.await(15,TimeUnit.SECONDS)).isTrue();
            var changing=pool.submit(()->change.change(id,"old-password","new-password"));
            Thread.sleep(500);
            assertThat(changing.isDone()).as("change must wait for the login holding the account row").isFalse();
            commit.countDown(); login.get(15,TimeUnit.SECONDS);
            var fresh=changing.get(15,TimeUnit.SECONDS);
            assertThat(refresh.findByToken(session.get().refreshToken()).orElseThrow().isRevoked()).isTrue();
            assertThat(refresh.findByToken(fresh.refreshToken()).orElseThrow().isRevoked()).isFalse();
        } finally {commit.countDown();pool.shutdownNow();}
    }

    @Test void concurrentWrongCurrentPasswordsCannotExceedTheAttemptBudget() throws Exception {
        for(int i=0;i<4;i++) assertStatus(()->change.change(id,"wrong-password","new-password"),400);
        int racers=4; var pool=Executors.newFixedThreadPool(racers+1); var commit=new CountDownLatch(1); var locked=new CountDownLatch(1);
        try {
            // Hold the account row so every racer passes the early limiter check before any of them compares.
            var holder=holdTransaction(pool,commit,()->accounts.findByIdForUpdate(id).orElseThrow(),locked);
            assertThat(locked.await(15,TimeUnit.SECONDS)).isTrue();
            var attempts=new java.util.ArrayList<Future<Integer>>();
            for(int i=0;i<racers;i++) attempts.add(pool.submit(()->{
                try {change.change(id,"wrong-password","new-password");return 200;}catch(ApiException e){return e.getStatus().value();}
            }));
            Thread.sleep(500);
            commit.countDown(); holder.get(15,TimeUnit.SECONDS);
            var statuses=new java.util.ArrayList<Integer>();
            for(var attempt:attempts) statuses.add(attempt.get(15,TimeUnit.SECONDS));
            assertThat(statuses).containsOnlyOnce(400).containsOnly(400,429);
            assertStatus(()->change.change(id,"old-password","new-password"),429);
        } finally {commit.countDown();pool.shutdownNow();}
    }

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
