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
    @Test void adminMustSupplyPinBeforeApprovingAnAddressOnlyProposal() throws Exception {
        image("alice", "image/jpeg");
        var proposal = create(request("Address A", null, null, List.of("img")));
        String path = "/api/place-proposals/" + proposal.id() + "/decision";
        String body = """
                {"decision":"APPROVE","location":{"address":"Verified A","latitude":10.77351234,"longitude":106.65987654}}
                """;
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post(path)
                        .header("Idempotency-Key", "approve").contentType("application/json").content(body))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isForbidden());
        com.socialapp.common.security.CurrentUserContext.setForTests("admin", List.of("ADMIN"));
        var noPin = new ProposalRequest.Decision("APPROVE", null);
        assertThatThrownBy(() -> service.approve(proposal.id(), noPin, "approve"))
                .isInstanceOfSatisfying(ProposalFailure.class, error -> assertThat(error.code).isEqualTo("INVALID_LOCATION"));
        var approved = mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post(path)
                        .header("Idempotency-Key", "approve").contentType("application/json").content(body))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isOk()).andReturn();
        var result = service.get(proposal.id());
        assertThat(result.status()).isEqualTo("APPROVED");
        assertThat(jdbc.queryForObject("select latitude from places where id=?", Double.class, result.placeId()))
                .isEqualTo(10.77351234);
        assertThat(jdbc.queryForObject("select longitude from places where id=?", Double.class, result.placeId()))
                .isEqualTo(106.65987654);
        var replay = mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post(path)
                        .header("Idempotency-Key", "approve").contentType("application/json").content(body))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isOk()).andReturn();
        var mapper = new com.fasterxml.jackson.databind.ObjectMapper();
        assertThat(mapper.readTree(replay.getResponse().getContentAsString()).get("data"))
                .isEqualTo(mapper.readTree(approved.getResponse().getContentAsString()).get("data"));
        assertThat(jdbc.queryForObject("select count(*) from places", Integer.class)).isOne();
    }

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

    @Test void concurrentApprovalsWithDifferentKeysCreateOnePlace() throws Exception {
        image("alice","image/jpeg");
        var proposal=create(request("Địa chỉ",10.7,106.6,List.of("img")));
        var executor=java.util.concurrent.Executors.newFixedThreadPool(2);
        var ready=new java.util.concurrent.CountDownLatch(2);
        var start=new java.util.concurrent.CountDownLatch(1);
        try {
            java.util.function.Function<String,java.util.concurrent.Callable<String>> approve=key->()-> {
                com.socialapp.common.security.CurrentUserContext.setForTests("admin",List.of("ADMIN"));
                try { ready.countDown(); start.await();
                    return service.approve(proposal.id(),new ProposalRequest.Decision("APPROVE",null),key).status();
                } catch (ProposalFailure e) { return e.code;
                } finally { com.socialapp.common.security.CurrentUserContext.clearForTests(); }
            };
            var a=executor.submit(approve.apply("approve-a")); var b=executor.submit(approve.apply("approve-b"));
            assertThat(ready.await(5,java.util.concurrent.TimeUnit.SECONDS)).isTrue(); start.countDown();
            assertThat(List.of(a.get(10,java.util.concurrent.TimeUnit.SECONDS),b.get(10,java.util.concurrent.TimeUnit.SECONDS)))
                .containsExactlyInAnyOrder("APPROVED","PROPOSAL_ALREADY_DECIDED");
        } finally { start.countDown(); executor.shutdownNow(); }
        assertThat(jdbc.queryForObject("select count(*) from places",Integer.class)).isOne();
        assertThat(jdbc.queryForObject("select source_proposal_id from places",String.class)).isEqualTo(proposal.id());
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
