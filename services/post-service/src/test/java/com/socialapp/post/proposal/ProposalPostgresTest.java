package com.socialapp.post.proposal;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import java.util.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
@EnabledIfEnvironmentVariable(named="POST_TEST_POSTGRES_URL",matches="jdbc:postgresql:.*")
class ProposalPostgresTest extends ProposalApiTest {
    String schema;
    DriverManagerDataSource admin;
    @Override boolean postgres() { return true; }
    @Override DriverManagerDataSource dataSource() {
        String url=System.getenv("POST_TEST_POSTGRES_URL");
        String user=System.getenv().getOrDefault("POST_TEST_POSTGRES_USER","postgres");
        String pass=System.getenv().getOrDefault("POST_TEST_POSTGRES_PASSWORD","");
        admin=new DriverManagerDataSource(url,user,pass);
        schema="proposal_"+UUID.randomUUID().toString().replace("-","");
        new JdbcTemplate(admin).execute("create schema "+schema);
        var ds=new DriverManagerDataSource(url+(url.contains("?")?"&":"?")+"currentSchema="+schema,user,pass);
        Flyway.configure().dataSource(ds).defaultSchema(schema).locations("classpath:db/migration").load().migrate();
        return ds;
    }
    @AfterEach void cleanupSchema() { if (admin!=null && schema!=null) new JdbcTemplate(admin).execute("drop schema "+schema+" cascade"); }
    @Test void retriesReplaySnapshotAndRejectDifferentPayload() {
        image("alice","image/jpeg");
        var req=request("X",null,null,List.of("img"));
        var first=service.create(req,"repeat");
        var replay=service.create(req,"repeat");
        assertThat(replay).isEqualTo(first);
        assertThat(jdbc.queryForObject("select count(*) from place_proposals",Integer.class)).isEqualTo(1);
        assertThatThrownBy(()->service.create(request("Changed",null,null,List.of("img")),"repeat"))
            .isInstanceOfSatisfying(ProposalFailure.class,e->assertThat(e.status.value()).isEqualTo(409));
    }
    @Test void concurrentRetriesCreateOneProposal() throws Exception {
        image("alice","image/jpeg");
        var executor=java.util.concurrent.Executors.newFixedThreadPool(2);
        var ready=new java.util.concurrent.CountDownLatch(2);
        var start=new java.util.concurrent.CountDownLatch(1);
        try {
            java.util.concurrent.Callable<ProposalView> submit=()-> {
                com.socialapp.common.security.CurrentUserContext.setForTests("alice",List.of("USER"));
                try { ready.countDown(); start.await();
                    return service.create(request("X",null,null,List.of("img")),"concurrent");
                } finally { com.socialapp.common.security.CurrentUserContext.clearForTests(); }
            };
            var a=executor.submit(submit); var b=executor.submit(submit);
            assertThat(ready.await(5,java.util.concurrent.TimeUnit.SECONDS)).isTrue(); start.countDown();
            assertThat(a.get(10,java.util.concurrent.TimeUnit.SECONDS)).isEqualTo(b.get(10,java.util.concurrent.TimeUnit.SECONDS));
            assertThat(jdbc.queryForObject("select count(*) from place_proposals",Integer.class)).isEqualTo(1);
        } finally { start.countDown(); executor.shutdownNow(); }
    }

    @Test void committedReplayAndPayloadConflictDoNotDependOnMediaAvailability() {
        image("alice","image/jpeg");
        var req=request("X",null,null,List.of("img"));
        var first=service.create(req,"committed-replay");
        reset(media);
        when(media.get("img")).thenThrow(new IllegalStateException("media offline"));
        assertThat(service.create(req,"committed-replay")).isEqualTo(first);
        assertThatThrownBy(()->service.create(request("Changed",null,null,List.of("img")),"committed-replay"))
            .isInstanceOfSatisfying(ProposalFailure.class,e->assertThat(e.status.value()).isEqualTo(409));
        verifyNoInteractions(media);
    }

}
