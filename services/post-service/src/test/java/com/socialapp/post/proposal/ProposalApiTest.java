package com.socialapp.post.proposal;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.event.PlaceProposalNotificationEvent;
import com.socialapp.common.event.PostCreatedEvent;
import com.socialapp.common.security.CurrentUserContext;
import org.junit.jupiter.api.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.interceptor.TransactionInterceptor;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.aop.framework.ProxyFactory;
import org.springframework.jdbc.datasource.DelegatingDataSource;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.lang.reflect.Proxy;
import java.lang.reflect.InvocationTargetException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.concurrent.atomic.AtomicInteger;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import java.util.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class ProposalApiTest {
    JdbcTemplate jdbc; ProposalMediaClient media; ProposalService service; MockMvc mvc;
    TransactionTemplate tx;
    ObjectMapper jsonMapper;
    final AtomicInteger selects=new AtomicInteger();
    @BeforeEach void setup() {
        var ds = new DelegatingDataSource(dataSource()) {
            @Override public Connection getConnection() throws SQLException {
                var real=super.getConnection();
                return (Connection)Proxy.newProxyInstance(Connection.class.getClassLoader(),new Class<?>[]{Connection.class},(proxy,method,args)->{
                    if(method.getName().equals("prepareStatement") && args[0].toString().stripLeading().toLowerCase(Locale.ROOT).startsWith("select")) selects.incrementAndGet();
                    try {return method.invoke(real,args);} catch(InvocationTargetException ex) {throw ex.getCause();}
                });
            }
        };
        jdbc = new JdbcTemplate(ds); tx = new TransactionTemplate(new DataSourceTransactionManager(ds));
        if (!postgres()) {
            jdbc.execute("create table categories(id varchar primary key, name varchar)");
            jdbc.execute("insert into categories(id,name) values ('cafe','Cà phê'),('food','Ăn uống')");
            jdbc.execute("create table places(id varchar primary key,name varchar,primary_category_id varchar references categories(id),address varchar,latitude double precision,longitude double precision,cover_image_url varchar,business_status varchar default 'ACTIVE',record_status varchar default 'ACTIVE',source_proposal_id varchar,created_at timestamp with time zone default current_timestamp,updated_at timestamp with time zone default current_timestamp)");
            jdbc.execute("create table place_secondary_categories(place_id varchar references places(id),category_id varchar references categories(id),primary key(place_id,category_id))");
            jdbc.execute("create table place_proposals(id varchar primary key,proposer_id varchar,name varchar,primary_category_id varchar references categories(id),address varchar,latitude double precision,longitude double precision,cover_image_url varchar,status varchar default 'PENDING',place_id varchar references places(id),rejection_reason varchar,created_at timestamp with time zone default current_timestamp,decided_at timestamp with time zone)");
            jdbc.execute("create table proposal_images(proposal_id varchar references place_proposals(id),media_id varchar, primary key(proposal_id,media_id))");
            jdbc.execute("create table place_proposal_secondary_categories(proposal_id varchar references place_proposals(id),category_id varchar references categories(id),primary key(proposal_id,category_id))");
            jdbc.execute("create table posts(id varchar primary key,author_id varchar not null,content text,privacy varchar not null,post_type varchar,place_id varchar references places(id),place_proposal_id varchar references place_proposals(id),publish_status varchar,published_at timestamp with time zone,edit_count int,version bigint,discard_reason varchar,discard_retry_at timestamp with time zone,created_at timestamp with time zone default current_timestamp,updated_at timestamp with time zone default current_timestamp)");
            jdbc.execute("create table review_data(post_id varchar primary key references posts(id) on delete cascade,author_score smallint not null,edit_count int default 0,version bigint default 1)");
            jdbc.execute("create table review_creation_ledger(id bigserial primary key,author_id varchar not null,place_id varchar not null references places(id),review_post_id varchar not null unique,created_at timestamp with time zone not null default current_timestamp)");
            jdbc.execute("create table post_idempotency(actor_id varchar,operation varchar,request_key varchar,request_hash varchar(128),response_status int,response_body jsonb,primary key(actor_id,operation,request_key))");
            jdbc.execute("create table post_outbox(event_id uuid primary key,event_type varchar(100) not null,aggregate_id varchar(255) not null,payload jsonb not null,created_at timestamp with time zone default current_timestamp,published_at timestamp with time zone)");
        }
        if (postgres()) jdbc.execute("insert into categories(id,name) values ('cafe','Cà phê'),('food','Ăn uống') on conflict (id) do nothing");
        media = mock(ProposalMediaClient.class);
        jsonMapper = new ObjectMapper().findAndRegisterModules();
        service = serviceWithClock(Clock.systemUTC());
        mvc = MockMvcBuilders.standaloneSetup(new ProposalController(service, new ObjectMapper())).setControllerAdvice(new ProposalExceptionHandler()).build();
        CurrentUserContext.setForTests("alice",List.of("USER"));
    }
    ProposalService serviceWithClock(Clock clock) {
        var proxy=new ProxyFactory(new ProposalService(jdbc,media,jsonMapper,tx.getTransactionManager(),clock));
        proxy.addAdvice(new TransactionInterceptor(tx.getTransactionManager(),new AnnotationTransactionAttributeSource()));
        return (ProposalService)proxy.getProxy();
    }
    boolean postgres() { return false; }
    DriverManagerDataSource dataSource() {
        return new DriverManagerDataSource("jdbc:h2:mem:"+UUID.randomUUID()+";MODE=PostgreSQL;DB_CLOSE_DELAY=-1", "sa", "");
    }
    @AfterEach void clear() { CurrentUserContext.clearForTests(); }
    ProposalRequest request(String address,Double lat,Double lon,List<String> images) {
        return new ProposalRequest("Quán A","cafe",List.of("food"),images,address,lat,lon);
    }
    ProposalView create(ProposalRequest request) {
        return service.create(request, UUID.randomUUID().toString());
    }
    void image(String owner,String type) { doReturn(ApiResponse.success(new ProposalMediaClient.Media("img",owner,type))).when(media).get("img"); }
    @Test void minePendingListsOnlyTheCallersPendingProposals() throws Exception {
        image("alice","image/jpeg");
        var mine=create(request("Địa chỉ A",null,null,List.of("img")));
        jdbc.update("insert into place_proposals(id,proposer_id,name,primary_category_id,address,status) values ('bob-p','bob','B','cafe','x','PENDING')");
        jdbc.update("insert into places(id" + (postgres() ? ",name,primary_category_id" : "") + ") values ('pl'" + (postgres() ? ",'Done','cafe'" : "") + ")");
        jdbc.update("insert into place_proposals(id,proposer_id,name,primary_category_id,address,status,place_id) values ('done','alice','D','cafe','x','APPROVED','pl')");
        mvc.perform(get("/api/place-proposals/mine")).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.length()").value(1))
                .andExpect(jsonPath("$.data[0].id").value(mine.id()))
                .andExpect(jsonPath("$.data[0].status").value("PENDING"));
        mvc.perform(get("/api/place-proposals/mine").param("size","0")).andExpect(status().isBadRequest());
        CurrentUserContext.clearForTests();
        mvc.perform(get("/api/place-proposals/mine")).andExpect(status().isUnauthorized());
    }
    @Test void persistsPendingWithTraceableImagesAndNoPublicPlace() {
        image("alice","image/jpeg");
        var p=create(request("Địa chỉ",10.7,106.6,List.of("img")));
        assertThat(p.status()).isEqualTo("PENDING"); assertThat(p.placeId()).isNull();
        assertThat(p.imageIds()).containsExactly("img"); assertThat(p.address()).isEqualTo("Địa chỉ");
        assertThat(p.latitude()).isEqualTo(10.7); assertThat(p.longitude()).isEqualTo(106.6);
        assertThat(p.secondaryCategoryIds()).containsExactly("food");
        assertThat(jdbc.queryForObject("select count(*) from places",Integer.class)).isZero();
        CurrentUserContext.setForTests("admin",List.of("ADMIN"));
        assertThat(service.pending(0,20)).containsExactly(p);
        assertThat(service.get(p.id())).isEqualTo(p);
    }
    @Test void acceptsAddressOnlyAndPinOnlyIncludingBoundaries() {
        image("alice","image/png");
        assertThat(create(request("Địa chỉ",null,null,List.of("img"))).latitude()).isNull();
        assertThat(create(request(null,-90.0,180.0,List.of("img"))).address()).isNull();
    }
    @Test void rejectsMissingDuplicateOrTooManyImagesAndRollsBack() {
        for (var images:List.of(List.<String>of(),List.of("img","img"),Collections.nCopies(21,"img"),List.of(" ")))
            assertThatThrownBy(()->create(request("Địa chỉ",null,null,images))).isInstanceOf(ProposalFailure.class);
        assertThat(jdbc.queryForObject("select count(*) from place_proposals",Integer.class)).isZero();
    }
    @Test void rejectsIncompleteOutOfRangeAndNonFiniteCoordinatesEvenWithAddress() {
        Double[][] bad={{91.0,10.0},{10.0,-181.0},{Double.NaN,10.0},{10.0,Double.POSITIVE_INFINITY},{10.0,null},{null,10.0}};
        for(var pair:bad) assertThatThrownBy(()->create(request("Địa chỉ",pair[0],pair[1],List.of("img"))))
            .isInstanceOfSatisfying(ProposalFailure.class,e->assertThat(e.code).isEqualTo("INVALID_LOCATION"));
        assertThatThrownBy(()->create(request(null,null,null,List.of("img")))).isInstanceOf(ProposalFailure.class);
    }
    @Test void rejectsForeignVideoMissingAndUnavailableMedia() {
        image("bob","image/jpeg"); assertThatThrownBy(()->create(request("X",null,null,List.of("img")))).isInstanceOfSatisfying(ProposalFailure.class,e->assertThat(e.status.value()).isEqualTo(403));
        image("alice","video/mp4"); assertThatThrownBy(()->create(request("X",null,null,List.of("img")))).isInstanceOf(ProposalFailure.class);
        when(media.get("img")).thenReturn(null); assertThatThrownBy(()->create(request("X",null,null,List.of("img")))).isInstanceOf(ProposalFailure.class);
        when(media.get("img")).thenThrow(new IllegalStateException()); assertThatThrownBy(()->create(request("X",null,null,List.of("img")))).isInstanceOfSatisfying(ProposalFailure.class,e->assertThat(e.status.value()).isEqualTo(503));
        assertThat(jdbc.queryForObject("select count(*) from place_proposals",Integer.class)).isZero();
    }
    @Test void hidesOtherUsersProposalAndProtectsAdminQueue() {
        image("alice","image/jpeg"); var p=create(request("X",null,null,List.of("img")));
        CurrentUserContext.setForTests("bob",List.of("USER"));
        assertThatThrownBy(()->service.get(p.id())).isInstanceOfSatisfying(ProposalFailure.class,e->assertThat(e.status.value()).isEqualTo(404));
        assertThatThrownBy(()->service.pending(0,20)).isInstanceOfSatisfying(ProposalFailure.class,e->assertThat(e.status.value()).isEqualTo(403));
        CurrentUserContext.clearForTests(); assertThatThrownBy(()->service.get(p.id())).isInstanceOf(ProposalFailure.class);
    }
    @Test void rejectsUnknownCategoryAndBlankNameAndInvalidKey() {
        assertThatThrownBy(()->create(new ProposalRequest(" ","cafe",null,List.of("img"),"X",null,null))).isInstanceOf(ProposalFailure.class);
        assertThatThrownBy(()->create(new ProposalRequest("X","missing",null,List.of("img"),"X",null,null))).isInstanceOf(ProposalFailure.class);
        assertThatThrownBy(()->service.create(request("X",null,null,List.of("img")),null)).isInstanceOf(ProposalFailure.class);
    }
    @Test void httpReturns422ForMissingImageAnd400ForMalformedJson() throws Exception {
        mvc.perform(post("/api/place-proposals").header("Idempotency-Key","x").contentType("application/json")
            .content("{\"name\":\"X\",\"primaryCategoryId\":\"cafe\",\"imageIds\":[],\"address\":\"X\"}"))
            .andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.code").value("INVALID_PROPOSAL"));
        mvc.perform(post("/api/place-proposals").contentType("application/json").content("{"))
            .andExpect(status().isBadRequest());
    }
    @Test void httpRejectsInvalidCoordinatesWithoutWriting() throws Exception {
        for (String values : List.of("91,106.6", "10.7,181", "106.6,10.7", "NaN,106.6")) {
            String[] point = values.split(",");
            mvc.perform(post("/api/place-proposals").header("Idempotency-Key", "invalid-pin")
                    .contentType("application/json").content("""
                            {"name":"X","primaryCategoryId":"cafe","imageIds":["img"],"latitude":%s,"longitude":%s}
                            """.formatted(point[0], point[1])))
                    .andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.code").value("INVALID_LOCATION"));
        }
        assertThat(jdbc.queryForObject("select count(*) from place_proposals", Integer.class)).isZero();
        assertThat(jdbc.queryForObject("select count(*) from post_idempotency", Integer.class)).isZero();
    }

    @Test void httpCreatesPendingAndAllowsAdminToReadEvidence() throws Exception {
        image("alice","image/jpeg");
        var result=mvc.perform(post("/api/place-proposals").header("Idempotency-Key","http-create").contentType("application/json")
            .content("{\"name\":\"Quán A\",\"primaryCategoryId\":\"cafe\",\"imageIds\":[\"img\"],\"latitude\":10.7,\"longitude\":106.6}"))
            .andExpect(status().isCreated()).andExpect(jsonPath("$.data.status").value("PENDING"))
            .andExpect(jsonPath("$.data.placeId").doesNotExist()).andReturn();
        String id=new ObjectMapper().readTree(result.getResponse().getContentAsString()).path("data").path("id").asText();
        CurrentUserContext.setForTests("admin",List.of("ADMIN"));
        mvc.perform(get("/api/place-proposals/"+id)).andExpect(status().isOk())
            .andExpect(jsonPath("$.data.imageIds[0]").value("img"))
            .andExpect(jsonPath("$.data.latitude").value(10.7)).andExpect(jsonPath("$.data.longitude").value(106.6));
    }

    @Test void rejectsOverlongNameBeforeDatabaseWrite() {
        image("alice","image/jpeg");
        assertThatThrownBy(()->create(new ProposalRequest("X".repeat(256),"cafe",null,List.of("img"),"X",null,null)))
            .isInstanceOfSatisfying(ProposalFailure.class,e->assertThat(e.status.value()).isEqualTo(422));
    }
    @Test void translatesWrappedMissingMediaTo422() {
        var req=feign.Request.create(feign.Request.HttpMethod.GET,"http://media/api/media/img",Map.of(),null,java.nio.charset.StandardCharsets.UTF_8,null);
        var missing=new feign.FeignException.NotFound("missing",req,null,Map.of());
        when(media.get("img")).thenThrow(new org.springframework.cloud.client.circuitbreaker.NoFallbackAvailableException("wrapped",missing));
        assertThatThrownBy(()->create(request("X",null,null,List.of("img"))))
            .isInstanceOfSatisfying(ProposalFailure.class,e->assertThat(e.status.value()).isEqualTo(422));
    }

    @Test void verifiesMediaBeforeStartingDatabaseTransactionOrClaimingIdempotencyKey() {
        when(media.get("img")).thenAnswer(call->{
            assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
            assertThat(TransactionSynchronizationManager.isSynchronizationActive()).isFalse();
            assertThat(TransactionSynchronizationManager.hasResource(jdbc.getDataSource())).isFalse();
            assertThat(jdbc.queryForObject("select count(*) from post_idempotency",Integer.class)).isZero();
            return ApiResponse.success(new ProposalMediaClient.Media("img","alice","image/jpeg"));
        });
        assertThat(create(request("X",null,null,List.of("img"))).status()).isEqualTo("PENDING");
    }

    @Test void rejectsSecondaryCategoryMatchingPrimaryBeforeWriting() {
        image("alice","image/jpeg");
        assertThatThrownBy(()->create(new ProposalRequest("X","cafe",List.of("cafe"),List.of("img"),"X",null,null)))
            .isInstanceOfSatisfying(ProposalFailure.class,e->assertThat(e.status.value()).isEqualTo(422));
        assertThat(jdbc.queryForObject("select count(*) from place_proposals",Integer.class)).isZero();
        assertThat(jdbc.queryForObject("select count(*) from post_idempotency",Integer.class)).isZero();
    }

    @Test void mediaFailureDoesNotClaimKeyAndTheSameRequestCanRetry() {
        when(media.get("img")).thenThrow(new IllegalStateException("unavailable"));
        var req=request("X",null,null,List.of("img"));
        assertThatThrownBy(()->service.create(req,"retry-after-media-failure"))
            .isInstanceOfSatisfying(ProposalFailure.class,e->assertThat(e.status.value()).isEqualTo(503));
        assertThat(jdbc.queryForObject("select count(*) from post_idempotency",Integer.class)).isZero();
        image("alice","image/jpeg");
        assertThat(service.create(req,"retry-after-media-failure").status()).isEqualTo("PENDING");
        assertThat(jdbc.queryForObject("select count(*) from place_proposals",Integer.class)).isEqualTo(1);
    }

    @Test void databaseValidationFailureRollsBackClaimedKeyAndProposal() {
        image("alice","image/jpeg");
        var req=new ProposalRequest("X","missing",null,List.of("img"),"X",null,null);
        assertThatThrownBy(()->create(req)).isInstanceOfSatisfying(ProposalFailure.class,e->assertThat(e.code).isEqualTo("INVALID_CATEGORY"));
        assertThat(jdbc.queryForObject("select count(*) from post_idempotency",Integer.class)).isZero();
        assertThat(jdbc.queryForObject("select count(*) from place_proposals",Integer.class)).isZero();
    }

    @Test void pendingBatchesChildrenWithConstantQueryCountAsPageGrows() {
        image("alice","image/jpeg");
        when(media.get("other")).thenReturn(ApiResponse.success(new ProposalMediaClient.Media("other","alice","image/png")));
        var first=create(request("First",null,null,List.of("img")));
        var second=create(new ProposalRequest("Second","food",List.of(),List.of("other"),"Second",null,null));
        var third=create(request("Third",null,null,List.of("img","other")));
        CurrentUserContext.setForTests("admin",List.of("ADMIN"));
        selects.set(0); var small=service.pending(0,1); int smallQueries=selects.get();
        selects.set(0); var large=service.pending(0,3); int largeQueries=selects.get();
        assertThat(large).containsExactlyInAnyOrder(first,second,third).containsAll(small);
        assertThat(largeQueries).isEqualTo(smallQueries).isLessThanOrEqualTo(3);
        assertThat(service.pending(10,3)).isEmpty();
    }

    // ---- PB-15 helpers & AC1–AC4 tests (run on both H2 and PostgreSQL via ProposalPostgresTest) ----

    void insertPendingPost(String postId, String authorId, String proposalId, String postType, Instant createdAt) {
        jdbc.update("insert into posts(id,author_id,content,privacy,post_type,place_proposal_id,publish_status,edit_count,version,created_at,updated_at) "
                        + "values (?,?,?,'PUBLIC',?,?,'PENDING_PLACE',?,1,?,?)",
                postId, authorId, "Pending " + postType, postType, proposalId,
                "SHARE".equals(postType) ? 0 : null, Timestamp.from(createdAt), Timestamp.from(createdAt));
        if ("REVIEW".equals(postType)) {
            jdbc.update("insert into review_data(post_id,author_score) values (?,5)", postId);
        }
    }

    void insertPublishedReview(String postId, String authorId, String placeId, Instant publishedAt) {
        jdbc.update("insert into posts(id,author_id,content,privacy,post_type,place_id,publish_status,published_at,edit_count,version,created_at,updated_at) "
                        + "values (?,?,?,'PUBLIC','REVIEW',?,'PUBLISHED',?,null,1,?,?)",
                postId, authorId, "Existing review", placeId, Timestamp.from(publishedAt),
                Timestamp.from(publishedAt), Timestamp.from(publishedAt));
        jdbc.update("insert into review_data(post_id,author_score) values (?,4)", postId);
        jdbc.update("insert into review_creation_ledger(author_id,place_id,review_post_id,created_at) values (?,?,?,?)",
                authorId, placeId, postId, Timestamp.from(publishedAt));
    }

    <T> T readOutboxJson(String raw, Class<T> type) {
        try {
            var tree = jsonMapper.readTree(raw);
            if (tree.isTextual()) return jsonMapper.readValue(tree.textValue(), type);
            return jsonMapper.treeToValue(tree, type);
        } catch (Exception ex) {
            throw new IllegalStateException(ex);
        }
    }

    Instant toInstant(Object value) {
        if (value instanceof Timestamp ts) return ts.toInstant();
        if (value instanceof java.time.OffsetDateTime odt) return odt.toInstant();
        throw new IllegalStateException("Unexpected timestamp value: " + value);
    }

    List<PlaceProposalNotificationEvent> notificationEvents() {
        return jdbc.query("select payload from post_outbox where event_type='PLACE_PROPOSAL_NOTIFICATION' order by created_at,event_id",
                (rs, row) -> readOutboxJson(rs.getString(1), PlaceProposalNotificationEvent.class));
    }

    List<PostCreatedEvent> postCreatedEvents() {
        return jdbc.query("select payload from post_outbox where event_type='POST_CREATED' order by created_at,event_id",
                (rs, row) -> readOutboxJson(rs.getString(1), PostCreatedEvent.class));
    }

    @Test void pb15Ac1ApprovePublishesPendingPostsOnceRetryReplaysAndNewDecisionConflicts() throws Exception {
        image("alice", "image/jpeg");
        var proposal = create(request("Quán Học Bài", 10.7735, 106.659, List.of("img")));
        Instant t1 = Instant.parse("2026-11-18T08:00:00Z");
        insertPendingPost("pending-share", "alice", proposal.id(), "SHARE", t1);
        insertPendingPost("pending-review", "alice", proposal.id(), "REVIEW", t1.plusSeconds(60));

        CurrentUserContext.setForTests("admin", List.of("ADMIN"));
        String path = "/api/place-proposals/" + proposal.id() + "/decision";
        String approveBody = "{\"decision\":\"APPROVE\"}";

        var firstResponse = mvc.perform(post(path).header("Idempotency-Key", "approve-k1")
                        .contentType("application/json").content(approveBody))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("APPROVED"))
                .andExpect(jsonPath("$.data.placeId").isNotEmpty())
                .andReturn();
        String placeId = jsonMapper.readTree(firstResponse.getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8)).path("data").path("placeId").asText();

        assertThat(jdbc.queryForObject("select count(*) from places", Integer.class)).isOne();
        var shareRow = jdbc.queryForMap("select publish_status,place_id,place_proposal_id,published_at from posts where id='pending-share'");
        assertThat(shareRow.get("publish_status")).isEqualTo("PUBLISHED");
        assertThat(shareRow.get("place_id")).isEqualTo(placeId);
        assertThat(shareRow.get("place_proposal_id")).isNull();
        assertThat(shareRow.get("published_at")).isNotNull();

        var reviewRow = jdbc.queryForMap("select publish_status,place_id,place_proposal_id,published_at from posts where id='pending-review'");
        assertThat(reviewRow.get("publish_status")).isEqualTo("PUBLISHED");
        assertThat(reviewRow.get("place_id")).isEqualTo(placeId);
        assertThat(reviewRow.get("place_proposal_id")).isNull();
        assertThat(reviewRow.get("published_at")).isNotNull();

        assertThat(jdbc.queryForObject("select count(*) from review_creation_ledger where review_post_id='pending-review' and place_id=?", Integer.class, placeId)).isOne();
        assertThat(postCreatedEvents()).extracting(PostCreatedEvent::postId).containsExactlyInAnyOrder("pending-share", "pending-review");
        assertThat(notificationEvents()).extracting(PlaceProposalNotificationEvent::notificationType)
                .containsExactlyInAnyOrder("PENDING_POST_PUBLISHED", "PENDING_POST_PUBLISHED", "PLACE_PROPOSAL_APPROVED");

        // Retry with same Idempotency-Key and same payload returns exact cached snapshot without duplicating data.
        var replayResponse = mvc.perform(post(path).header("Idempotency-Key", "approve-k1")
                        .contentType("application/json").content(approveBody))
                .andExpect(status().isOk()).andReturn();
        assertThat(jsonMapper.readTree(replayResponse.getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8)).get("data"))
                .isEqualTo(jsonMapper.readTree(firstResponse.getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8)).get("data"));
        assertThat(jdbc.queryForObject("select count(*) from places", Integer.class)).isOne();
        assertThat(postCreatedEvents()).hasSize(2);
        assertThat(notificationEvents()).hasSize(3);

        // Sending a new decision (new Idempotency-Key) after approval returns 409 PROPOSAL_ALREADY_DECIDED.
        mvc.perform(post(path).header("Idempotency-Key", "approve-k2")
                        .contentType("application/json").content(approveBody))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("PROPOSAL_ALREADY_DECIDED"));
        mvc.perform(post(path).header("Idempotency-Key", "reject-k3")
                        .contentType("application/json").content("{\"decision\":\"REJECT\",\"reason\":\"Trùng địa điểm\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("PROPOSAL_ALREADY_DECIDED"));
        assertThat(jdbc.queryForObject("select count(*) from places", Integer.class)).isOne();
        assertThat(postCreatedEvents()).hasSize(2);
        assertThat(notificationEvents()).hasSize(3);
    }

    @Test void pb15Ac2RejectDiscardsPendingPostsWithoutPublishingAndNotifiesAuthor() throws Exception {
        image("alice", "image/jpeg");
        var proposal = create(request("Quán Không Tồn Tại", 10.77, 106.65, List.of("img")));
        Instant t1 = Instant.parse("2026-11-18T08:00:00Z");
        insertPendingPost("rej-share", "alice", proposal.id(), "SHARE", t1);
        insertPendingPost("rej-review", "alice", proposal.id(), "REVIEW", t1.plusSeconds(30));

        CurrentUserContext.setForTests("admin", List.of("ADMIN"));
        String path = "/api/place-proposals/" + proposal.id() + "/decision";

        // Missing or blank reason is rejected with 422 before mutating state.
        mvc.perform(post(path).header("Idempotency-Key", "bad-reject")
                        .contentType("application/json").content("{\"decision\":\"REJECT\",\"reason\":\"  \"}"))
                .andExpect(status().isUnprocessableEntity());

        mvc.perform(post(path).header("Idempotency-Key", "reject-1")
                        .contentType("application/json").characterEncoding("UTF-8")
                        .content("{\"decision\":\"REJECT\",\"reason\":\"Ảnh không đủ căn cứ xác minh\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("REJECTED"))
                .andExpect(jsonPath("$.data.rejectionReason").value("Ảnh không đủ căn cứ xác minh"))
                .andExpect(jsonPath("$.data.placeId").doesNotExist());

        assertThat(jdbc.queryForObject("select count(*) from places", Integer.class)).isZero();
        assertThat(postCreatedEvents()).isEmpty();
        assertThat(jdbc.queryForObject("select count(*) from review_creation_ledger", Integer.class)).isZero();

        for (String postId : List.of("rej-share", "rej-review")) {
            var row = jdbc.queryForMap("select publish_status,place_id,published_at,discard_reason,discard_retry_at from posts where id=?", postId);
            assertThat(row.get("publish_status")).isEqualTo("DISCARDED");
            assertThat(row.get("place_id")).isNull();
            assertThat(row.get("published_at")).isNull();
            assertThat(row.get("discard_reason")).isEqualTo("PROPOSAL_REJECTED");
            assertThat(row.get("discard_retry_at")).isNull();
        }

        var notifications = notificationEvents();
        assertThat(notifications).extracting(PlaceProposalNotificationEvent::notificationType)
                .containsExactlyInAnyOrder("PENDING_POST_DISCARDED", "PENDING_POST_DISCARDED", "PLACE_PROPOSAL_REJECTED");
        assertThat(notifications).allSatisfy(event -> {
            assertThat(event.recipientId()).isEqualTo("alice");
            assertThat(event.reasonCode()).isEqualTo("PROPOSAL_REJECTED");
            assertThat(event.reason()).isEqualTo("Ảnh không đủ căn cứ xác minh");
        });
    }

    @Test void pb15Ac3CooldownViolationDiscardsPendingReviewWithRetryAtWhileShareStillPublishes() throws Exception {
        image("alice", "image/jpeg");
        // First proposal P1 creates canonical Place P (verifies V6 lets duplicate proposal Q also link to Place P).
        var firstProposal = create(request("Quán Cà Phê Chuẩn", 10.7735, 106.659, List.of("img")));
        CurrentUserContext.setForTests("admin", List.of("ADMIN"));
        Instant p1ApprovedAt = Instant.parse("2026-10-15T10:00:00Z");
        String existingPlaceId = serviceWithClock(Clock.fixed(p1ApprovedAt, ZoneOffset.UTC))
                .decide(firstProposal.id(), new ProposalRequest.Decision("APPROVE", null), "approve-p1").placeId();

        // X (alice) already has a published REVIEW at Place P at 2026-11-01 10:00 UTC.
        Instant firstReviewAt = Instant.parse("2026-11-01T10:00:00Z");
        insertPublishedReview("existing-review", "alice", existingPlaceId, firstReviewAt);

        // X submits duplicate Proposal Q and attaches a pending REVIEW + a pending SHARE.
        CurrentUserContext.setForTests("alice", List.of("USER"));
        var proposalQ = create(request("Quán Cà Phê Trùng", 10.7735, 106.659, List.of("img")));
        insertPendingPost("pending-review-q", "alice", proposalQ.id(), "REVIEW", Instant.parse("2026-11-19T10:00:00Z"));
        insertPendingPost("pending-share-q", "alice", proposalQ.id(), "SHARE", Instant.parse("2026-11-19T10:05:00Z"));

        // Admin approves Q and links it to existing Place P at 2026-11-20 10:00 UTC.
        Instant approveQAt = Instant.parse("2026-11-20T10:00:00Z");
        Instant expectedRetryAt = Instant.parse("2026-12-01T10:00:00Z");
        CurrentUserContext.setForTests("admin", List.of("ADMIN"));
        var fixedService = serviceWithClock(Clock.fixed(approveQAt, ZoneOffset.UTC));
        var fixedMvc = MockMvcBuilders.standaloneSetup(new ProposalController(fixedService, new ObjectMapper()))
                .setControllerAdvice(new ProposalExceptionHandler()).build();

        fixedMvc.perform(post("/api/place-proposals/" + proposalQ.id() + "/decision")
                        .header("Idempotency-Key", "link-q-to-p")
                        .contentType("application/json")
                        .content("{\"decision\":\"APPROVE\",\"targetPlaceId\":\"" + existingPlaceId + "\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("APPROVED"))
                .andExpect(jsonPath("$.data.placeId").value(existingPlaceId));

        // Still only 1 Place in total (no duplicate Place created).
        assertThat(jdbc.queryForObject("select count(*) from places", Integer.class)).isOne();

        // Pending REVIEW is DISCARDED (not PENDING_CONFLICT), keeps retryAt = 2026-12-01T10:00:00Z, no new ledger entry.
        var reviewRow = jdbc.queryForMap("select publish_status,place_id,published_at,discard_reason,discard_retry_at from posts where id='pending-review-q'");
        assertThat(reviewRow.get("publish_status")).isEqualTo("DISCARDED");
        assertThat(reviewRow.get("place_id")).isNull();
        assertThat(reviewRow.get("published_at")).isNull();
        assertThat(reviewRow.get("discard_reason")).isEqualTo("REVIEW_COOLDOWN");
        assertThat(toInstant(reviewRow.get("discard_retry_at"))).isEqualTo(expectedRetryAt);
        assertThat(jdbc.queryForObject("select count(*) from review_creation_ledger where author_id='alice' and place_id=?", Integer.class, existingPlaceId)).isOne();

        // Pending SHARE on the same Proposal still publishes normally to existing Place P.
        var shareRow = jdbc.queryForMap("select publish_status,place_id,place_proposal_id,published_at from posts where id='pending-share-q'");
        assertThat(shareRow.get("publish_status")).isEqualTo("PUBLISHED");
        assertThat(shareRow.get("place_id")).isEqualTo(existingPlaceId);
        assertThat(shareRow.get("place_proposal_id")).isNull();
        assertThat(toInstant(shareRow.get("published_at"))).isEqualTo(approveQAt);

        // Only the SHARE emits POST_CREATED; discarded REVIEW never enters feed.
        assertThat(postCreatedEvents()).extracting(PostCreatedEvent::postId).containsExactly("pending-share-q");

        // Author receives cooldown discard notification with exact retryAt = 2026-12-01T10:00:00Z.
        var discardNotif = notificationEvents().stream()
                .filter(e -> "PENDING_POST_DISCARDED".equals(e.notificationType()) && "pending-review-q".equals(e.postId()))
                .findFirst().orElseThrow();
        assertThat(discardNotif.recipientId()).isEqualTo("alice");
        assertThat(discardNotif.reasonCode()).isEqualTo("REVIEW_COOLDOWN");
        assertThat(discardNotif.retryAt()).isEqualTo(expectedRetryAt);
    }

    @Test void pb15Ac4OnlyAdminCanDecideAndOppositeDecisionAfterwardsReturns409WithoutDuplicates() throws Exception {
        image("alice", "image/jpeg");
        var proposal = create(request("Quán Bảo Mật", 10.77, 106.65, List.of("img")));
        insertPendingPost("auth-post", "alice", proposal.id(), "SHARE", Instant.parse("2026-11-18T09:00:00Z"));
        String path = "/api/place-proposals/" + proposal.id() + "/decision";

        // Unauthenticated caller -> 401, no change.
        CurrentUserContext.clearForTests();
        mvc.perform(post(path).header("Idempotency-Key", "anon-1")
                        .contentType("application/json").content("{\"decision\":\"APPROVE\"}"))
                .andExpect(status().isUnauthorized());

        // Ordinary user -> 403 for both APPROVE and REJECT, no state change or idempotency write.
        CurrentUserContext.setForTests("bob", List.of("USER"));
        mvc.perform(post(path).header("Idempotency-Key", "user-approve")
                        .contentType("application/json").content("{\"decision\":\"APPROVE\"}"))
                .andExpect(status().isForbidden());
        mvc.perform(post(path).header("Idempotency-Key", "user-reject")
                        .contentType("application/json").content("{\"decision\":\"REJECT\",\"reason\":\"Spam\"}"))
                .andExpect(status().isForbidden());
        assertThat(jdbc.queryForObject("select status from place_proposals where id=?", String.class, proposal.id())).isEqualTo("PENDING");
        assertThat(jdbc.queryForObject("select publish_status from posts where id='auth-post'", String.class)).isEqualTo("PENDING_PLACE");
        assertThat(jdbc.queryForObject("select count(*) from post_outbox", Integer.class)).isZero();

        // Admin rejects once -> 200 REJECTED.
        CurrentUserContext.setForTests("admin", List.of("ADMIN"));
        mvc.perform(post(path).header("Idempotency-Key", "admin-reject")
                        .contentType("application/json").characterEncoding("UTF-8")
                        .content("{\"decision\":\"REJECT\",\"reason\":\"Không hợp lệ\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("REJECTED"));
        int outboxAfterReject = jdbc.queryForObject("select count(*) from post_outbox", Integer.class);
        assertThat(outboxAfterReject).isEqualTo(2);

        // Opposite decision (APPROVE) afterwards -> 409 PROPOSAL_ALREADY_DECIDED, no Place, no duplicate post/notifications.
        mvc.perform(post(path).header("Idempotency-Key", "admin-late-approve")
                        .contentType("application/json").content("{\"decision\":\"APPROVE\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("PROPOSAL_ALREADY_DECIDED"));
        assertThat(jdbc.queryForObject("select count(*) from places", Integer.class)).isZero();
        assertThat(jdbc.queryForObject("select publish_status from posts where id='auth-post'", String.class)).isEqualTo("DISCARDED");
        assertThat(jdbc.queryForObject("select count(*) from post_outbox", Integer.class)).isEqualTo(outboxAfterReject);
    }

    @Test void persistsFirstSubmittedImageUrlAsProposalCoverAndCopiesOnApprove() {
        when(media.get("z-first")).thenReturn(ApiResponse.success(
                new ProposalMediaClient.Media("z-first", "alice", "image/jpeg", "/api/media/z-first/content/media.jpg")));
        when(media.get("a-second")).thenReturn(ApiResponse.success(
                new ProposalMediaClient.Media("a-second", "alice", "image/png", "/api/media/a-second/content/media.png")));
        var created = create(request("Quán có bìa", 10.77, 106.70, List.of("z-first", "a-second")));
        assertThat(jdbc.queryForObject("select cover_image_url from place_proposals where id=?", String.class, created.id()))
                .isEqualTo("/api/media/z-first/content/media.jpg");

        CurrentUserContext.setForTests("admin", List.of("ADMIN"));
        var approved = service.decide(created.id(), new ProposalRequest.Decision("APPROVE", null), "approve-cover-key");
        assertThat(approved.placeId()).isNotBlank();
        assertThat(jdbc.queryForObject("select cover_image_url from places where id=?", String.class, approved.placeId()))
                .isEqualTo("/api/media/z-first/content/media.jpg");

        CurrentUserContext.setForTests("alice", List.of("USER"));
        when(media.get("bad-url")).thenReturn(ApiResponse.success(
                new ProposalMediaClient.Media("bad-url", "alice", "image/png", "javascript:alert(1)")));
        var sanitized = create(request("Quán URL lạ", 10.77, 106.70, List.of("bad-url")));
        assertThat(jdbc.queryForObject("select cover_image_url from place_proposals where id=?", String.class, sanitized.id()))
                .isNull();
    }

}
