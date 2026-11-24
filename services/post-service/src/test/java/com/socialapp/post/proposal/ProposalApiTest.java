package com.socialapp.post.proposal;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.dto.ApiResponse;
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
import java.lang.reflect.Proxy;
import java.lang.reflect.InvocationTargetException;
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
        jdbc.execute("create table categories(id varchar primary key)");
        jdbc.execute("insert into categories values ('cafe'),('food')");
        jdbc.execute("create table places(id varchar primary key)");
        jdbc.execute("create table place_proposals(id varchar primary key,proposer_id varchar,name varchar,primary_category_id varchar references categories(id),address varchar,latitude double precision,longitude double precision,status varchar default 'PENDING',place_id varchar references places(id),rejection_reason varchar,created_at timestamp with time zone default current_timestamp)");
        jdbc.execute("create table proposal_images(proposal_id varchar references place_proposals(id),media_id varchar, primary key(proposal_id,media_id))");
        jdbc.execute("create table place_proposal_secondary_categories(proposal_id varchar references place_proposals(id),category_id varchar references categories(id),primary key(proposal_id,category_id))");
        jdbc.execute("create table post_idempotency(actor_id varchar,operation varchar,request_key varchar,request_hash varchar(128),response_status int,response_body jsonb,primary key(actor_id,operation,request_key))");
        }
        if (postgres()) jdbc.execute("insert into categories(id,name) values ('cafe','Cà phê'),('food','Ăn uống') on conflict (id) do nothing");
        media = mock(ProposalMediaClient.class);
        var proxy=new ProxyFactory(new ProposalService(jdbc,media,new ObjectMapper().findAndRegisterModules(),tx.getTransactionManager()));
        proxy.addAdvice(new TransactionInterceptor(tx.getTransactionManager(),new AnnotationTransactionAttributeSource()));
        service=(ProposalService)proxy.getProxy();
        mvc = MockMvcBuilders.standaloneSetup(new ProposalController(service, new ObjectMapper())).setControllerAdvice(new ProposalExceptionHandler()).build();
        CurrentUserContext.setForTests("alice",List.of("USER"));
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

}
