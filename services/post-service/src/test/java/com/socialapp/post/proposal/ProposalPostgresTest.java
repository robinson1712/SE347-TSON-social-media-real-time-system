package com.socialapp.post.proposal;
import com.socialapp.common.security.CurrentUserContext;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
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

    @Test void pb15Ac3ExactThirtyDayBoundaryPublishesPendingReviewAndClosedTargetIsRejected() throws Exception {
        image("alice", "image/jpeg");
        var firstProposal = create(request("Quán Cà Phê Gốc", 10.77, 106.65, List.of("img")));
        CurrentUserContext.setForTests("admin", List.of("ADMIN"));
        String placeId = serviceWithClock(Clock.fixed(Instant.parse("2026-10-01T10:00:00Z"), ZoneOffset.UTC))
                .decide(firstProposal.id(), new ProposalRequest.Decision("APPROVE", null), "p1-approve").placeId();
        insertPublishedReview("rev-nov1", "alice", placeId, Instant.parse("2026-11-01T10:00:00Z"));

        // Approving a duplicate proposal at exact 30x24h boundary (2026-12-01T10:00:00Z) publishes the pending REVIEW.
        CurrentUserContext.setForTests("alice", List.of("USER"));
        var proposalAtBoundary = create(request("Quán Cà Phê Gốc 2", 10.77, 106.65, List.of("img")));
        insertPendingPost("rev-boundary", "alice", proposalAtBoundary.id(), "REVIEW", Instant.parse("2026-11-30T10:00:00Z"));

        CurrentUserContext.setForTests("admin", List.of("ADMIN"));
        Instant exactBoundary = Instant.parse("2026-12-01T10:00:00Z");
        serviceWithClock(Clock.fixed(exactBoundary, ZoneOffset.UTC))
                .decide(proposalAtBoundary.id(), new ProposalRequest.Decision("APPROVE", null, placeId, null), "boundary-approve");
        assertThat(jdbc.queryForObject("select publish_status from posts where id='rev-boundary'", String.class)).isEqualTo("PUBLISHED");
        assertThat(jdbc.queryForObject("select place_id from posts where id='rev-boundary'", String.class)).isEqualTo(placeId);
        assertThat(jdbc.queryForObject("select place_proposal_id from posts where id='rev-boundary'", String.class)).isNull();
        assertThat(jdbc.queryForObject("select count(*) from review_creation_ledger where author_id='alice' and place_id=?", Integer.class, placeId)).isEqualTo(2);

        // Two pending REVIEWs from the same author on one proposal: first publishes, second is discarded by cooldown.
        CurrentUserContext.setForTests("alice", List.of("USER"));
        var twoReviewsProposal = create(request("Quán Mới Hai Review", 10.78, 106.66, List.of("img")));
        insertPendingPost("rev-first", "alice", twoReviewsProposal.id(), "REVIEW", Instant.parse("2026-12-02T08:00:00Z"));
        insertPendingPost("rev-second", "alice", twoReviewsProposal.id(), "REVIEW", Instant.parse("2026-12-02T08:01:00Z"));
        CurrentUserContext.setForTests("admin", List.of("ADMIN"));
        Instant dec2 = Instant.parse("2026-12-02T10:00:00Z");
        serviceWithClock(Clock.fixed(dec2, ZoneOffset.UTC))
                .decide(twoReviewsProposal.id(), new ProposalRequest.Decision("APPROVE", null), "two-rev-approve");
        assertThat(jdbc.queryForObject("select publish_status from posts where id='rev-first'", String.class)).isEqualTo("PUBLISHED");
        assertThat(jdbc.queryForObject("select publish_status from posts where id='rev-second'", String.class)).isEqualTo("DISCARDED");
        assertThat(jdbc.queryForObject("select discard_reason from posts where id='rev-second'", String.class)).isEqualTo("REVIEW_COOLDOWN");
        assertThat(jdbc.queryForObject("select discard_retry_at from posts where id='rev-second'", Timestamp.class).toInstant())
                .isEqualTo(dec2.plus(java.time.Duration.ofDays(30)));

        // Linking a proposal to a PERMANENTLY_CLOSED target Place is rejected with 409 PLACE_CLOSED.
        jdbc.update("update places set business_status='PERMANENTLY_CLOSED' where id=?", placeId);
        CurrentUserContext.setForTests("alice", List.of("USER"));
        var closedLinkProposal = create(request("Quán Đã Đóng", 10.77, 106.65, List.of("img")));
        CurrentUserContext.setForTests("admin", List.of("ADMIN"));
        assertThatThrownBy(() -> service.decide(closedLinkProposal.id(),
                new ProposalRequest.Decision("APPROVE", null, placeId, null), "closed-target"))
                .isInstanceOfSatisfying(ProposalFailure.class, ex -> {
                    assertThat(ex.status.value()).isEqualTo(409);
                    assertThat(ex.code).isEqualTo("PLACE_CLOSED");
                });
    }

    @Test void pb15Ac4ConcurrentApproveAndRejectProduceExactlyOneOutcomeAndNoDuplicatePostsOrNotifications() throws Exception {
        image("alice", "image/jpeg");
        var proposal = create(request("Quán Tranh Chấp", 10.77, 106.65, List.of("img")));
        insertPendingPost("race-share", "alice", proposal.id(), "SHARE", Instant.parse("2026-11-18T10:00:00Z"));
        insertPendingPost("race-review", "alice", proposal.id(), "REVIEW", Instant.parse("2026-11-18T10:01:00Z"));

        var executor = java.util.concurrent.Executors.newFixedThreadPool(2);
        var ready = new java.util.concurrent.CountDownLatch(2);
        var start = new java.util.concurrent.CountDownLatch(1);
        try {
            java.util.concurrent.Callable<String> approveTask = () -> {
                com.socialapp.common.security.CurrentUserContext.setForTests("admin-1", List.of("ADMIN"));
                try {
                    ready.countDown();
                    start.await();
                    return service.decide(proposal.id(), new ProposalRequest.Decision("APPROVE", null), "race-approve").status();
                } catch (ProposalFailure ex) {
                    return ex.code;
                } finally {
                    com.socialapp.common.security.CurrentUserContext.clearForTests();
                }
            };
            java.util.concurrent.Callable<String> rejectTask = () -> {
                com.socialapp.common.security.CurrentUserContext.setForTests("admin-2", List.of("ADMIN"));
                try {
                    ready.countDown();
                    start.await();
                    return service.decide(proposal.id(), new ProposalRequest.Decision("REJECT", null, null, "Không đạt"), "race-reject").status();
                } catch (ProposalFailure ex) {
                    return ex.code;
                } finally {
                    com.socialapp.common.security.CurrentUserContext.clearForTests();
                }
            };
            var first = executor.submit(approveTask);
            var second = executor.submit(rejectTask);
            assertThat(ready.await(5, java.util.concurrent.TimeUnit.SECONDS)).isTrue();
            start.countDown();
            var outcomes = List.of(first.get(10, java.util.concurrent.TimeUnit.SECONDS), second.get(10, java.util.concurrent.TimeUnit.SECONDS));
            assertThat(outcomes).contains("PROPOSAL_ALREADY_DECIDED");
            assertThat(outcomes).anyMatch(s -> "APPROVED".equals(s) || "REJECTED".equals(s));
        } finally {
            start.countDown();
            executor.shutdownNow();
        }
        String finalStatus = jdbc.queryForObject("select status from place_proposals where id=?", String.class, proposal.id());
        if ("APPROVED".equals(finalStatus)) {
            assertThat(jdbc.queryForObject("select count(*) from places", Integer.class)).isOne();
            assertThat(postCreatedEvents()).hasSize(2);
            assertThat(notificationEvents()).hasSize(3);
        } else {
            assertThat(finalStatus).isEqualTo("REJECTED");
            assertThat(jdbc.queryForObject("select count(*) from places", Integer.class)).isZero();
            assertThat(postCreatedEvents()).isEmpty();
            assertThat(notificationEvents()).hasSize(3);
        }
    }

    @Test void pb15Ac5ProposerHasNoOwnershipToEditOrDeleteApprovedPlace() throws Exception {
        image("alice", "image/jpeg");
        var proposal = create(new ProposalRequest("Quán Của Alice Đề Xuất", "cafe", List.of("food"),
                List.of("img"), "268 Lý Thường Kiệt", 10.7735, 106.659));
        com.socialapp.common.security.CurrentUserContext.setForTests("admin", List.of("ADMIN"));
        String placeId = service.decide(proposal.id(), new ProposalRequest.Decision("APPROVE", null), "approve-ac5").placeId();

        var placeRepo = new com.socialapp.post.repository.PlaceReadRepository(jdbc, schema);
        var placeService = new com.socialapp.post.service.PlaceQueryService(placeRepo);
        var placeMvc = org.springframework.test.web.servlet.setup.MockMvcBuilders
                .standaloneSetup(new com.socialapp.post.controller.PlaceController(placeService, mock(com.socialapp.post.service.PostService.class), jsonMapper))
                .setControllerAdvice(new com.socialapp.common.exception.GlobalExceptionHandler())
                .build();

        // Proposer U (alice) attempts to edit and delete the approved Place -> 403 Forbidden.
        com.socialapp.common.security.CurrentUserContext.setForTests("alice", List.of("USER"));
        placeMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch("/api/places/" + placeId)
                        .contentType("application/json").characterEncoding("UTF-8").content("{\"name\":\"Alice tự sửa\"}"))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isForbidden());
        placeMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete("/api/places/" + placeId))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isForbidden());
        assertThat(jdbc.queryForMap("select name, record_status from places where id=?", placeId))
                .containsEntry("name", "Quán Của Alice Đề Xuất")
                .containsEntry("record_status", "ACTIVE");

        // Unauthenticated guest -> 401 Unauthorized.
        com.socialapp.common.security.CurrentUserContext.clearForTests();
        placeMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete("/api/places/" + placeId))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isUnauthorized());

        // Admin retains full management control (PATCH & DELETE archive).
        com.socialapp.common.security.CurrentUserContext.setForTests("admin", List.of("ADMIN"));
        placeMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch("/api/places/" + placeId)
                        .contentType("application/json").characterEncoding("UTF-8").content("{\"name\":\"Admin chỉnh sửa\"}"))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isOk())
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.data.name").value("Admin chỉnh sửa"));
        placeMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete("/api/places/" + placeId))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isOk())
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.data.recordStatus").value("ARCHIVED"));
    }

    @Test
    @SuppressWarnings("unchecked")
    void pb15OutboxPublisherDeliversFeedAndProposalNotificationsOnceAndOwnerReadsDiscardedState() throws Exception {
        image("alice", "image/jpeg");
        var proposal = create(request("Quán Outbox", 10.77, 106.65, List.of("img")));
        insertPendingPost("outbox-share", "alice", proposal.id(), "SHARE", Instant.parse("2026-11-18T10:00:00Z"));
        com.socialapp.common.security.CurrentUserContext.setForTests("admin", List.of("ADMIN"));
        service.decide(proposal.id(), new ProposalRequest.Decision("APPROVE", null), "outbox-approve");

        org.springframework.kafka.core.KafkaTemplate<String, Object> kafka = mock(org.springframework.kafka.core.KafkaTemplate.class);
        when(kafka.send(anyString(), anyString(), any())).thenReturn(java.util.concurrent.CompletableFuture.completedFuture(null));
        var publisherProxy = new org.springframework.aop.framework.ProxyFactory(
                new com.socialapp.post.service.PostOutboxPublisher(jdbc, kafka, jsonMapper, schema));
        publisherProxy.addAdvice(new org.springframework.transaction.interceptor.TransactionInterceptor(
                tx.getTransactionManager(), new org.springframework.transaction.annotation.AnnotationTransactionAttributeSource()));
        var publisher = (com.socialapp.post.service.PostOutboxPublisher) publisherProxy.getProxy();

        publisher.publish();
        publisher.publish();
        assertThat(jdbc.queryForObject("select count(*) from post_outbox where published_at is null", Long.class)).isZero();
        verify(kafka, times(1)).send(eq(com.socialapp.common.event.KafkaTopics.POST_CREATED), eq("outbox-share"), any(com.socialapp.common.event.PostCreatedEvent.class));
        verify(kafka, times(2)).send(eq(com.socialapp.common.event.KafkaTopics.PLACE_PROPOSAL_NOTIFICATION), anyString(), any(com.socialapp.common.event.PlaceProposalNotificationEvent.class));

        // Verify PlaceLinkedPostService.read exposes discardReason + retryAt only to the owner.
        com.socialapp.common.security.CurrentUserContext.setForTests("alice", List.of("USER"));
        var rejectedProposal = create(request("Quán Từ Chối", 10.77, 106.65, List.of("img")));
        insertPendingPost("owner-discarded", "alice", rejectedProposal.id(), "REVIEW", Instant.parse("2026-11-19T10:00:00Z"));
        com.socialapp.common.security.CurrentUserContext.setForTests("admin", List.of("ADMIN"));
        service.decide(rejectedProposal.id(), new ProposalRequest.Decision("REJECT", null, null, "Thiếu thông tin"), "rej-owner");

        var linkedPosts = new com.socialapp.post.service.PlaceLinkedPostService(
                new com.socialapp.post.repository.PlaceLinkedPostRepository(jdbc, schema),
                mock(com.socialapp.post.client.PostMediaClient.class),
                mock(com.socialapp.post.client.PostAccountClient.class),
                mock(com.socialapp.post.client.PostRelationshipClient.class),
                jsonMapper,
                new com.socialapp.post.repository.PlaceSummaryRepository(jdbc, schema));
        var ownerView = linkedPosts.read("owner-discarded", "alice").orElseThrow();
        assertThat(ownerView.path("publishStatus").asText()).isEqualTo("DISCARDED");
        assertThat(ownerView.path("discardReason").asText()).isEqualTo("PROPOSAL_REJECTED");
        assertThat(ownerView.path("accessMode").asText()).isEqualTo("OWNER_STATE");
        assertThatThrownBy(() -> linkedPosts.read("owner-discarded", "stranger"))
                .isInstanceOf(com.socialapp.post.service.PostPayloadFailure.class);
    }

}
