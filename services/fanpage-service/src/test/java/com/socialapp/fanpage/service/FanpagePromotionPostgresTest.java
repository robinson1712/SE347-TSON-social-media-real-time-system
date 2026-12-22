package com.socialapp.fanpage.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.exception.GlobalExceptionHandler;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.fanpage.client.FanpageMediaClient;
import com.socialapp.fanpage.client.PlaceClient;
import com.socialapp.fanpage.controller.FanpageProfileExceptionHandler;
import com.socialapp.fanpage.controller.FanpagePromotionController;
import com.socialapp.fanpage.entity.AdminRole;
import com.socialapp.fanpage.entity.Fanpage;
import com.socialapp.fanpage.entity.PageAdmin;
import com.socialapp.fanpage.entity.PageFollower;
import com.socialapp.fanpage.repository.FanpagePromotionRepository;
import com.socialapp.fanpage.repository.FanpageRepository;
import com.socialapp.fanpage.repository.PageAdminRepository;
import com.socialapp.fanpage.verification.OfficialPlaceFanpage;
import com.socialapp.fanpage.verification.OfficialPlaceFanpageRepository;
import com.socialapp.fanpage.repository.PageFollowerRepository;
import jakarta.persistence.EntityManagerFactory;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.aop.framework.ProxyFactory;
import org.springframework.data.jpa.repository.support.JpaRepositoryFactory;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.orm.jpa.JpaTransactionManager;
import org.springframework.orm.jpa.LocalContainerEntityManagerFactoryBean;
import org.springframework.orm.jpa.SharedEntityManagerCreator;
import org.springframework.orm.jpa.vendor.HibernateJpaVendorAdapter;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionInterceptor;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Properties;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * PostgreSQL integration test for fanpage_promotions schema, lifecycle, and moderation.
 */
@EnabledIfEnvironmentVariable(named = "POST_TEST_POSTGRES_URL", matches = "jdbc:postgresql:.*")
class FanpagePromotionPostgresTest {

    private static final Instant NOW = Instant.parse("2026-12-02T12:00:00Z");

    private final ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
    private JdbcTemplate adminJdbc;
    private String schema;
    private EntityManagerFactory emf;
    private JpaTransactionManager txManager;
    private FanpageRepository fanpageRepo;
    private OfficialPlaceFanpageRepository officialRepo;
    private PageAdminRepository adminRepo;
    private PageFollowerRepository followerRepo;
    private FanpagePromotionRepository promotionRepo;
    private FanpagePromotionService promotionService;
    private PlaceClient placeClient;
    private FanpageMediaClient mediaClient;
    private MockMvc mvc;

    @SuppressWarnings("unchecked")
    @BeforeEach
    void setUp() {
        String url = System.getenv("POST_TEST_POSTGRES_URL");
        String user = System.getenv().getOrDefault("POST_TEST_POSTGRES_USER", "postgres");
        String password = System.getenv().getOrDefault("POST_TEST_POSTGRES_PASSWORD", "");
        adminJdbc = new JdbcTemplate(new DriverManagerDataSource(url, user, password));
        schema = "promo_test_" + UUID.randomUUID().toString().replace("-", "");
        adminJdbc.execute("create schema " + schema);

        String schemaUrl = url + (url.contains("?") ? "&" : "?") + "currentSchema=" + schema;
        DriverManagerDataSource ds = new DriverManagerDataSource(schemaUrl, user, password);

        LocalContainerEntityManagerFactoryBean factoryBean = new LocalContainerEntityManagerFactoryBean();
        factoryBean.setDataSource(ds);
        factoryBean.setPackagesToScan("com.socialapp.fanpage.entity", "com.socialapp.fanpage.verification");
        factoryBean.setJpaVendorAdapter(new HibernateJpaVendorAdapter());
        Properties jpaProps = new Properties();
        jpaProps.put("hibernate.hbm2ddl.auto", "create");
        jpaProps.put("hibernate.default_schema", schema);
        jpaProps.put("hibernate.physical_naming_strategy",
                "org.hibernate.boot.model.naming.CamelCaseToUnderscoresNamingStrategy");
        factoryBean.setJpaProperties(jpaProps);
        factoryBean.afterPropertiesSet();
        emf = factoryBean.getObject();

        txManager = new JpaTransactionManager(emf);
        var sharedEm = SharedEntityManagerCreator.createSharedEntityManager(emf);
        var txAdvice = new TransactionInterceptor(txManager, new AnnotationTransactionAttributeSource());
        var repoFactory = new JpaRepositoryFactory(sharedEm);
        fanpageRepo = repoFactory.getRepository(FanpageRepository.class);
        adminRepo = repoFactory.getRepository(PageAdminRepository.class);
        officialRepo = repoFactory.getRepository(OfficialPlaceFanpageRepository.class);
        followerRepo = repoFactory.getRepository(PageFollowerRepository.class);
        promotionRepo = repoFactory.getRepository(FanpagePromotionRepository.class);

        placeClient = mock(PlaceClient.class);
        mediaClient = mock(FanpageMediaClient.class);
        KafkaTemplate<String, Object> kafkaTemplate = mock(KafkaTemplate.class);

        promotionService = proxy(new FanpagePromotionService(
                fanpageRepo, officialRepo, adminRepo, followerRepo, promotionRepo,
                placeClient, mediaClient, kafkaTemplate, txManager,
                mapper, Clock.fixed(NOW, ZoneOffset.UTC)), txAdvice);

        mvc = MockMvcBuilders.standaloneSetup(new FanpagePromotionController(promotionService))
                .setControllerAdvice(new FanpageProfileExceptionHandler(), new GlobalExceptionHandler())
                .build();

        new TransactionTemplate(txManager).executeWithoutResult(status -> {
            fanpageRepo.save(Fanpage.builder()
                    .id("fp-pg-1").name("Postgres Cafe").ownerId("mgr-1").build());
            officialRepo.save(OfficialPlaceFanpage.builder().placeId("place-pg-1")
                    .fanpageId("fp-pg-1").verificationId("ver-pg-1").grantedAt(NOW).build());
            adminRepo.save(PageAdmin.builder().pageId("fp-pg-1").userId("mgr-1").role(AdminRole.OWNER).build());
            followerRepo.save(PageFollower.builder().pageId("fp-pg-1").userId("follower-1").createdAt(NOW).build());
        });

        when(placeClient.getPlace("place-pg-1")).thenReturn(
                ApiResponse.success(new PlaceClient.PlaceDto("place-pg-1", "Postgres Cafe", "cat-cafe", "ACTIVE")));
    }

    @AfterEach
    void tearDown() {
        CurrentUserContext.clearForTests();
        if (emf != null) {
            emf.close();
        }
        if (adminJdbc != null && schema != null) {
            adminJdbc.execute("drop schema " + schema + " cascade");
        }
    }

    @SuppressWarnings("unchecked")
    private <T> T proxy(T target, TransactionInterceptor advice) {
        ProxyFactory pf = new ProxyFactory(target);
        pf.addAdvice(advice);
        return (T) pf.getProxy();
    }

    @Test
    void endToEndLifecycleAudienceAndModerationWithOptimisticLocking() throws Exception {
        CurrentUserContext.setForTests("mgr-1", List.of("USER"));

        String createResp = mvc.perform(post("/api/pages/fp-pg-1/promotions")
                        .header("Idempotency-Key", "pg-idem-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "type": "OFFER",
                                  "title": "Postgres VIP Offer",
                                  "summary": "Save 25%",
                                  "audience": "FOLLOWERS_ONLY",
                                  "discountLabel": "25% OFF",
                                  "voucherCode": "PG25",
                                  "endAt": "2026-12-10T12:00:00Z",
                                  "publishNow": false
                                }
                                """))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.data.status").value("DRAFT"))
                .andExpect(jsonPath("$.data.version").value(0))
                .andReturn().getResponse().getContentAsString();

        String promoId = mapper.readTree(createResp).path("data").path("id").asText();

        // Idempotent replay hits DB unique index cleanly
        mvc.perform(post("/api/pages/fp-pg-1/promotions")
                        .header("Idempotency-Key", "pg-idem-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "type": "OFFER",
                                  "title": "Postgres VIP Offer",
                                  "summary": "Save 25%",
                                  "audience": "FOLLOWERS_ONLY",
                                  "discountLabel": "25% OFF",
                                  "voucherCode": "PG25",
                                  "endAt": "2026-12-10T12:00:00Z",
                                  "publishNow": false
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.id").value(promoId));

        // Publish -> ACTIVE, version increments
        mvc.perform(post("/api/pages/fp-pg-1/promotions/" + promoId + "/status")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"action\":\"PUBLISH\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("ACTIVE"))
                .andExpect(jsonPath("$.data.version").value(1));

        // Non-follower sees 0 items on place promotions, follower sees 1 item
        CurrentUserContext.setForTests("stranger-1", List.of("USER"));
        mvc.perform(get("/api/places/place-pg-1/promotions"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalElements").value(0));

        CurrentUserContext.setForTests("follower-1", List.of("USER"));
        mvc.perform(get("/api/places/place-pg-1/promotions"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalElements").value(1))
                .andExpect(jsonPath("$.data.content[0].voucherCode").value("PG25"));

        // Pause -> Resume
        CurrentUserContext.setForTests("mgr-1", List.of("USER"));
        mvc.perform(post("/api/pages/fp-pg-1/promotions/" + promoId + "/status")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"action\":\"PAUSE\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("PAUSED"));

        mvc.perform(post("/api/pages/fp-pg-1/promotions/" + promoId + "/status")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"action\":\"RESUME\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("ACTIVE"));

        // Moderation removal blocks edit & resume
        promotionService.removeForModeration(promoId, "MISLEADING");
        assertThat(promotionRepo.findById(promoId).orElseThrow().getVersion()).isGreaterThan(1L);

        mvc.perform(patch("/api/pages/fp-pg-1/promotions/" + promoId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"title\":\"Attempt bypass\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("PROMOTION_MODERATION_REMOVED"));

        mvc.perform(post("/api/pages/fp-pg-1/promotions/" + promoId + "/status")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"action\":\"RESUME\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("PROMOTION_MODERATION_REMOVED"));
    }
}
