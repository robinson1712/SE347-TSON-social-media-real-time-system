package com.socialapp.post.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.exception.GlobalExceptionHandler;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.post.controller.PostController;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import com.socialapp.common.enums.Privacy;
import com.socialapp.common.exception.ResourceNotFoundException;
import com.socialapp.post.client.UserServiceClient;
import com.socialapp.post.entity.Post;
import com.socialapp.post.controller.PlaceController;
import com.socialapp.post.repository.PlaceLinkedPostRepository;
import com.socialapp.post.repository.PlaceReadRepository;
import com.socialapp.post.repository.PostRepository;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.FlywayException;
import org.hibernate.SessionFactory;
import org.hibernate.boot.model.naming.CamelCaseToUnderscoresNamingStrategy;
import org.hibernate.cfg.Configuration;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.data.jpa.repository.support.JpaRepositoryFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Opt-in test against a disposable PostgreSQL database. Each case owns its schema. */
@EnabledIfEnvironmentVariable(named = "POST_TEST_POSTGRES_URL", matches = "jdbc:postgresql:.*")
class PostMigrationPostgresTest {
    private final String url = System.getenv("POST_TEST_POSTGRES_URL");
    private final String user = System.getenv().getOrDefault("POST_TEST_POSTGRES_USER", "postgres");
    private final String password = System.getenv().getOrDefault("POST_TEST_POSTGRES_PASSWORD", "");

    @Test
    void cleanDatabaseRunsBothMigrationsAndEnforcesConstraints() throws Exception {
        inSchema(schema -> {
            var flyway = flyway(schema, false);
            assertThat(flyway.migrate().migrationsExecuted).isEqualTo(14);
            assertThat(flyway.migrate().migrationsExecuted).isZero();
            var seedJdbc = new JdbcTemplate(new DriverManagerDataSource(url, user, password));
            assertThat(seedJdbc.queryForList("select id from " + schema + ".categories order by id", String.class))
                    .containsExactly("cafe", "fashion-store", "restaurant-food");
            assertThat(seedJdbc.queryForObject("select count(*) from " + schema + ".attribute_definitions", Integer.class))
                    .isEqualTo(11);
            assertThat(seedJdbc.queryForObject("select count(*) from " + schema + ".category_attributes", Integer.class))
                    .isEqualTo(12);
            assertThat(seedJdbc.queryForList(
                    "select attribute_id from " + schema + ".category_attributes where category_id='cafe' order by attribute_id",
                    String.class)).containsExactly("drink-quality", "quiet-space", "service-quality", "study-work-friendly");
            assertThat(seedJdbc.queryForList(
                    "select attribute_id from " + schema + ".category_attributes where category_id='restaurant-food' order by attribute_id",
                    String.class)).containsExactly("comfortable-space", "food-quality", "hygiene", "staff-attitude");
            assertThat(seedJdbc.queryForList(
                    "select attribute_id from " + schema + ".category_attributes where category_id='fashion-store' order by attribute_id",
                    String.class)).containsExactly("fitting-room-experience", "staff-attitude", "style-variety", "value-for-money");
            try (var factory = hibernate(schema, "validate"); var session = factory.openSession()) {
                assertThat(session.createQuery("from Post", Post.class).list()).isEmpty();
            }
            execute(schema, "insert into categories(id, name) values ('food', 'Food')");
            execute(schema, "insert into places(id, name, primary_category_id) values ('branch-a', 'Branch A', 'food')");
            execute(schema, "insert into place_proposals(id, proposer_id, name, primary_category_id) values ('proposal-a', 'author', 'Branch B', 'food')");
            assertRejected(schema, "23514", "insert into posts(id,author_id,privacy,post_type,place_id,place_proposal_id,publish_status,version) values ('both','author','PUBLIC','REVIEW','branch-a','proposal-a','PENDING_PLACE',1)");
            assertRejected(schema, "23503", "insert into places(id,name,primary_category_id) values ('bad','Bad','missing')");
            execute(schema, "insert into posts(id,author_id,privacy,post_type,place_id,publish_status,published_at,version) values ('review','author','PUBLIC','REVIEW','branch-a','PUBLISHED',now(),1)");
            assertRejected(schema, "23514", "insert into review_data(post_id,author_score) values ('review',6)");
            execute(schema, "insert into review_data(post_id,author_score) values ('review',5)");
            execute(schema, "insert into community_ratings(review_post_id,rater_id,score) values ('review','viewer',4)");
            assertRejected(schema, "23505", "insert into community_ratings(review_post_id,rater_id,score) values ('review','viewer',5)");
            execute(schema, "insert into post_idempotency(actor_id,operation,request_key,request_hash) values ('author','create','key','hash')");
            assertRejected(schema, "23505", "insert into post_idempotency(actor_id,operation,request_key,request_hash) values ('author','create','key','other-hash')");
            execute(schema, "insert into review_creation_ledger(author_id,place_id,review_post_id) values ('author','branch-a','review')");
            execute(schema, "delete from posts where id='review'");
            assertRejected(schema, "23505", "insert into review_creation_ledger(author_id,place_id,review_post_id) values ('author','branch-a','review')");
        });
    }

    @Test
    void mediaQueryCannotUseAnotherAuthorsPublicPostToGrantAccess() throws Exception {
        inSchema(schema -> {
            flyway(schema,false).migrate();
            try(var factory=hibernate(schema,"validate");var session=factory.openSession()) {
                var tx=session.beginTransaction();
                String url="/api/media/private-id/content/image.png";
                session.persist(Post.builder().id("private-post").authorId("alice").privacy(Privacy.FRIENDS).mediaUrls(List.of(url)).build());
                session.persist(Post.builder().id("forged-public").authorId("mallory").privacy(Privacy.PUBLIC).mediaUrls(List.of(url)).build());
                tx.commit();session.clear();
                var repository=new JpaRepositoryFactory(session).getRepository(PostRepository.class);
                var users=mock(UserServiceClient.class);when(users.getFriendIds("alice")).thenReturn(List.of("friend"));
                var service=new PostService(repository, null, users, null);
                assertThat(service.canReadMedia(url,"alice","stranger")).isFalse();
                assertThat(service.canReadMedia(url,"alice","friend")).isTrue();
            }
        });
    }

    @Test
    void legacyUpgradePreservesRowsAndViewerRules() throws Exception {
        inSchema(schema -> {
            // Generate the starting schema from the unchanged legacy JPA mapping, not V1 SQL.
            try (var factory = hibernate(schema, "update"); var session = factory.openSession()) {
                var tx = session.beginTransaction();
                for (var privacy : Privacy.values()) {
                    session.persist(Post.builder().id(privacy.name()).authorId("author").content("old post")
                            .privacy(privacy).mediaUrls(List.of("https://media.test/legacy.jpg"))
                            .customAudienceUserIds(privacy == Privacy.CUSTOM ? List.of("allowed") : List.of())
                            .taggedUserIds(List.of("tagged")).pinned(true).shareCount(3).build());
                }
                tx.commit();
            }
            assertThatThrownBy(() -> flyway(schema, false).migrate()).isInstanceOf(FlywayException.class);
            assertThat(flyway(schema, true).migrate().migrationsExecuted).isEqualTo(13);
            assertThat(flyway(schema, false).migrate().migrationsExecuted).isZero();

            try (var factory = hibernate(schema, "validate"); var session = factory.openSession()) {
                var repository = new JpaRepositoryFactory(session).getRepository(PostRepository.class);
                assertThat(repository.isPlaceLinked("PUBLIC")).isFalse();
                var users = mock(UserServiceClient.class);
                when(users.getFriendIds("author")).thenReturn(List.of("friend"));
                var service = new PostService(repository, null, users, null);
                assertThat(repository.count()).isEqualTo(4);
                for (var privacy : Privacy.values()) {
                    var post = service.getVisiblePost(privacy.name(), "author");
                    assertThat(post.getId()).isEqualTo(privacy.name());
                    assertThat(post.getAuthorId()).isEqualTo("author");
                    assertThat(post.getPrivacy()).isEqualTo(privacy);
                    assertThat(post.getContent()).isEqualTo("old post");
                    assertThat(post.getMediaUrls()).containsExactly("https://media.test/legacy.jpg");
                    assertThat(post.getTaggedUserIds()).containsExactly("tagged");
                    assertThat(post.isPinned()).isTrue();
                    assertThat(post.getShareCount()).isEqualTo(3);
                    assertThat(post.getCreatedAt()).isNotNull();
                }
                assertThat(service.getVisiblePost("PUBLIC", "stranger")).isNotNull();
                assertThat(service.getVisiblePost("FRIENDS", "friend")).isNotNull();
                assertThat(service.getVisiblePost("CUSTOM", "allowed").getCustomAudienceUserIds()).containsExactly("allowed");
                for (var id : List.of("PRIVATE", "CUSTOM", "FRIENDS")) {
                    assertThatThrownBy(() -> service.getVisiblePost(id, "stranger"))
                            .isInstanceOf(ResourceNotFoundException.class);
                }
                // PB-20 AC5: an accepted friend still cannot read PRIVATE or a CUSTOM post outside the allow-list.
                for (var id : List.of("PRIVATE", "CUSTOM")) {
                    assertThatThrownBy(() -> service.getVisiblePost(id, "friend"))
                            .isInstanceOf(ResourceNotFoundException.class);
                }

                // PB-20 AC5: verify HTTP PostController reads preserve PRIVATE/CUSTOM with no Place coercion.
                var jdbc = new JdbcTemplate(new DriverManagerDataSource(url, user, password));
                var linkedPosts = new PlaceLinkedPostService(new PlaceLinkedPostRepository(jdbc, schema),
                        mock(com.socialapp.post.client.PostMediaClient.class),
                        mock(com.socialapp.post.client.PostAccountClient.class),
                        mock(com.socialapp.post.client.PostRelationshipClient.class),
                        new ObjectMapper().findAndRegisterModules(),
                        new com.socialapp.post.repository.PlaceSummaryRepository(jdbc, schema));
                var mvc = MockMvcBuilders.standaloneSetup(new PostController(service, new ObjectMapper().findAndRegisterModules(), linkedPosts))
                        .setControllerAdvice(new com.socialapp.post.controller.PostPayloadExceptionHandler(), new GlobalExceptionHandler())
                        .build();
                try {
                    CurrentUserContext.clearForTests();
                    mvc.perform(get("/api/posts/PRIVATE")).andExpect(status().isUnauthorized());
                    mvc.perform(get("/api/posts/CUSTOM")).andExpect(status().isUnauthorized());

                    CurrentUserContext.setForTests("author", List.of("USER"));
                    mvc.perform(get("/api/posts/PRIVATE")).andExpect(status().isOk())
                            .andExpect(jsonPath("$.data.id").value("PRIVATE"))
                            .andExpect(jsonPath("$.data.privacy").value("PRIVATE"))
                            .andExpect(jsonPath("$.data.placeId").doesNotExist())
                            .andExpect(jsonPath("$.data.postType").doesNotExist());
                    mvc.perform(get("/api/posts/CUSTOM")).andExpect(status().isOk())
                            .andExpect(jsonPath("$.data.id").value("CUSTOM"))
                            .andExpect(jsonPath("$.data.privacy").value("CUSTOM"))
                            .andExpect(jsonPath("$.data.customAudienceUserIds[0]").value("allowed"))
                            .andExpect(jsonPath("$.data.placeId").doesNotExist())
                            .andExpect(jsonPath("$.data.postType").doesNotExist());

                    CurrentUserContext.setForTests("allowed", List.of("USER"));
                    mvc.perform(get("/api/posts/CUSTOM")).andExpect(status().isOk())
                            .andExpect(jsonPath("$.data.privacy").value("CUSTOM"));
                    mvc.perform(get("/api/posts/PRIVATE")).andExpect(status().isNotFound());

                    CurrentUserContext.setForTests("friend", List.of("USER"));
                    mvc.perform(get("/api/posts/PRIVATE")).andExpect(status().isNotFound());
                    mvc.perform(get("/api/posts/CUSTOM")).andExpect(status().isNotFound());

                    CurrentUserContext.setForTests("stranger", List.of("USER"));
                    mvc.perform(get("/api/posts/PRIVATE")).andExpect(status().isNotFound());
                    mvc.perform(get("/api/posts/CUSTOM")).andExpect(status().isNotFound());
                } finally {
                    CurrentUserContext.clearForTests();
                }
            }
            try (var connection = DriverManager.getConnection(url, user, password)) {
                connection.setSchema(schema);
                try (var statement = connection.createStatement(); var rows = statement.executeQuery(
                        "select count(*) from posts where post_type is null and place_id is null and place_proposal_id is null and publish_status is null")) {
                    assertThat(rows.next()).isTrue();
                    assertThat(rows.getInt(1)).isEqualTo(4);
                }
            }

            // V12: the Hibernate-made legacy table has comment_count/reaction_count NOT NULL without a default.
            // A place-linked REVIEW insert omits the counters, so it only succeeds once V12 has restored the defaults.
            execute(schema, "insert into places(id, name, primary_category_id) values ('legacy-place', 'Legacy Cafe', 'cafe')");
            execute(schema, "insert into posts(id,author_id,content,privacy,post_type,place_id,place_proposal_id,publish_status,published_at,edit_count,version,created_at,updated_at) "
                    + "values ('legacy-review','author','Quiet place','PUBLIC','REVIEW','legacy-place',null,'PUBLISHED',now(),null,1,now(),now())");
            var counters = new JdbcTemplate(new DriverManagerDataSource(url, user, password)).queryForMap(
                    "select comment_count, reaction_count, share_count, pinned from " + schema + ".posts where id='legacy-review'");
            assertThat(counters).containsEntry("comment_count", 0).containsEntry("reaction_count", 0)
                    .containsEntry("share_count", 0).containsEntry("pinned", false);
        });
    }

    @Test
    void visiblePlaceCoverImageAllowsReadWhileArchivedPlaceDenies() throws Exception {
        inSchema(schema -> {
            flyway(schema, false).migrate();
            String activeCover = "/api/media/place-active/content/media.jpg";
            String archivedCover = "/api/media/place-archived/content/media.jpg";
            execute(schema, """
                    insert into places(id, name, primary_category_id, cover_image_url, business_status, record_status)
                    values ('p-cover-active', 'Active Cafe', 'cafe', '/api/media/place-active/content/media.jpg', 'ACTIVE', 'ACTIVE'),
                           ('p-cover-archived', 'Archived Cafe', 'cafe', '/api/media/place-archived/content/media.jpg', 'ACTIVE', 'ARCHIVED')
                    """);
            try (var factory = hibernate(schema, "validate"); var session = factory.openSession()) {
                var repository = new JpaRepositoryFactory(session).getRepository(PostRepository.class);
                var service = new PostService(repository, null, mock(UserServiceClient.class), null);
                assertThat(service.canReadMedia(activeCover, "proposer", "other-user")).isTrue();
                assertThat(service.canReadMedia(activeCover, "proposer", "")).isTrue();
                assertThat(service.canReadMedia(archivedCover, "proposer", "other-user")).isFalse();
            }
        });
    }

    @Test
    void placeReviewPaginationAndRatingUseConsolidatedPublishedData() throws Exception {
        inSchema(schema -> {
            flyway(schema, false).migrate();
            execute(schema, "insert into places(id,name,primary_category_id) values ('branch','Cafe','cafe'), ('empty','Empty','cafe')");
            execute(schema, """
                    insert into posts(id,author_id,privacy,post_type,place_id,publish_status,published_at,edit_count,version,content)
                    values ('review-old','alice','PUBLIC','REVIEW','branch','PUBLISHED','2026-09-01',null,1,'Old review'),
                           ('review-new','alice','PUBLIC','REVIEW','branch','PUBLISHED','2026-10-01',null,1,'Current review'),
                           ('review-bob','bob','PUBLIC','REVIEW','branch','PUBLISHED','2026-10-02',null,1,'Other review'),
                           ('share','alice','PUBLIC','SHARE','branch','PUBLISHED','2026-11-01',0,1,'Newest share')
                    """);
            execute(schema, "insert into review_data(post_id,author_score) values ('review-old',5),('review-new',3),('review-bob',4)");
            var jdbc = new JdbcTemplate(new DriverManagerDataSource(url, user, password));
            try (var factory = hibernate(schema, "validate"); var session = factory.openSession()) {
                var repository = new JpaRepositoryFactory(session).getRepository(PostRepository.class);
                var posts = new PostService(repository, null, null, null);
                var mvc = MockMvcBuilders.standaloneSetup(new PlaceController(
                                new PlaceQueryService(new PlaceReadRepository(jdbc, schema)), posts, new ObjectMapper()))
                        .setControllerAdvice(new GlobalExceptionHandler()).build();
                String path = "/api/places/branch/posts";
                mvc.perform(get(path).param("size", "1")).andExpect(status().isOk())
                        .andExpect(jsonPath("$.data.content[0].id").value("share"));
                mvc.perform(get(path).param("postType", "REVIEW").param("size", "1")).andExpect(status().isOk())
                        .andExpect(jsonPath("$.data.content[0].id").value("review-bob"))
                        .andExpect(jsonPath("$.data.content[0].postType").value("REVIEW"))
                        .andExpect(jsonPath("$.data.last").value(false));
                mvc.perform(get(path).param("postType", "REVIEW").param("size", "1").param("page", "1"))
                        .andExpect(status().isOk()).andExpect(jsonPath("$.data.content[0].id").value("review-new"));
                mvc.perform(get("/api/places/branch/rating")).andExpect(status().isOk())
                        .andExpect(jsonPath("$.data.rating").value(3.5)).andExpect(jsonPath("$.data.nReview").value(2));
                mvc.perform(get("/api/places/empty/rating")).andExpect(status().isOk())
                        .andExpect(jsonPath("$.data.rating").value(org.hamcrest.Matchers.nullValue()))
                        .andExpect(jsonPath("$.data.nReview").value(0));
            }
        });
    }

    @Test
    void placeDetailKeepsPhysicalBranchesDistinctAndClosedPlacesReadable() throws Exception {
        inSchema(schema -> {
            flyway(schema, false).migrate();
            execute(schema, "insert into categories(id, name) values ('food','Food'), ('study','Study')");
            execute(schema, """
                    insert into places(id, name, primary_category_id, address, latitude, longitude, business_status, record_status)
                    values ('a','Cafe','food','Address A',10.5,106.5,'ACTIVE','ACTIVE'),
                           ('b','Cafe','food','Address B',null,null,'PERMANENTLY_CLOSED','ACTIVE'),
                           ('hidden','Cafe','food','Address C',null,null,'ACTIVE','ARCHIVED')
                    """);
            execute(schema, "insert into place_secondary_categories values ('a','study')");
            execute(schema, "insert into place_secondary_categories values ('b','study')");
            execute(schema, "insert into places(id, name, primary_category_id, address) values ('literal','Cafe 100%', 'food', 'Percent Street')");
            var jdbc = new JdbcTemplate(new DriverManagerDataSource(url, user, password));
            var mvc = MockMvcBuilders.standaloneSetup(new PlaceController(new PlaceQueryService(
                            new PlaceReadRepository(jdbc, schema)), mock(PostService.class), new ObjectMapper()))
                    .setControllerAdvice(new GlobalExceptionHandler()).build();

            mvc.perform(get("/api/places/a")).andExpect(status().isOk())
                    .andExpect(content().json("""
                            {"success":true,"message":"OK","data":{"id":"a","name":"Cafe","primaryCategoryId":"food",
                            "secondaryCategoryIds":["study"],"businessStatus":"ACTIVE","recordStatus":"ACTIVE",
                            "location":{"address":"Address A","latitude":10.5,"longitude":106.5}}}
                            """));
            mvc.perform(get("/api/places/b")).andExpect(status().isOk())
                    .andExpect(content().json("""
                            {"data":{"id":"b","secondaryCategoryIds":["study"],"businessStatus":"PERMANENTLY_CLOSED",
                            "location":{"address":"Address B","latitude":null,"longitude":null}}}
                            """));
            mvc.perform(get("/api/places/hidden")).andExpect(status().isNotFound());
            mvc.perform(get("/api/places/missing")).andExpect(status().isNotFound());
            mvc.perform(get("/api/places").param("q", "Cafe").param("categoryId", "study").param("page", "0").param("size", "1"))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.data.content.length()").value(1))
                    .andExpect(jsonPath("$.data.content[0].id").value("a"))
                    .andExpect(jsonPath("$.data.totalElements").value(2))
                    .andExpect(jsonPath("$.data.page").value(0)).andExpect(jsonPath("$.data.size").value(1));
            mvc.perform(get("/api/places").param("q", "Cafe").param("categoryId", "study").param("page", "1").param("size", "1"))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.data.content[0].id").value("b"))
                    .andExpect(jsonPath("$.data.totalPages").value(2)).andExpect(jsonPath("$.data.last").value(true));
            mvc.perform(get("/api/places").param("q", "%")).andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.content.length()").value(1))
                    .andExpect(jsonPath("$.data.content[0].id").value("literal"));
            mvc.perform(get("/api/places").param("minRating", "6"))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.success").value(false));
            mvc.perform(get("/api/places").param("branch", "district-1")).andExpect(status().isBadRequest());
            mvc.perform(get("/api/places").param("q", "Cafe").param("q", "Food"))
                    .andExpect(status().isBadRequest());
            mvc.perform(get("/api/places").param("page", "0").param("size", "101"))
                    .andExpect(status().isBadRequest());

            try {
                CurrentUserContext.setForTests("operator", List.of("ADMIN"));
                mvc.perform(get("/api/places/hidden")).andExpect(status().isOk())
                        .andExpect(jsonPath("$.data.recordStatus").value("ARCHIVED"));
                mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch("/api/places/a")
                                .contentType("application/json").content("""
                                        {"name":"Cafe Renamed","primaryCategoryId":"food","secondaryCategoryIds":[],
                                         "businessStatus":"TEMPORARILY_CLOSED","location":{"address":"New Address","latitude":10.6,"longitude":106.6}}
                                        """))
                        .andExpect(status().isOk()).andExpect(jsonPath("$.data.name").value("Cafe Renamed"))
                        .andExpect(jsonPath("$.data.secondaryCategoryIds.length()").value(0))
                        .andExpect(jsonPath("$.data.businessStatus").value("TEMPORARILY_CLOSED"))
                        .andExpect(jsonPath("$.data.location.latitude").value(10.6));
            } finally {
                CurrentUserContext.clearForTests();
            }
            try {
                CurrentUserContext.setForTests("ordinary-user", List.of("USER"));
                mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch("/api/places/a")
                                .contentType("application/json").content("{\"name\":\"Forbidden edit\"}"))
                        .andExpect(status().isForbidden());
            } finally {
                CurrentUserContext.clearForTests();
            }
            try {
                CurrentUserContext.setForTests("operator", List.of("ADMIN"));
                mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch("/api/places/a")
                                .contentType("application/json").content("{\"name\":\"Must not persist\",\"businessStatus\":\"RELOCATED\"}"))
                        .andExpect(status().isBadRequest());
                mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch("/api/places/a")
                                .contentType("application/json").content("{\"unknownField\":\"value\"}"))
                        .andExpect(status().isBadRequest());
                mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch("/api/places/a")
                                .contentType("application/json").content("{\"location\":{\"address\":\"A\",\"latitude\":91,\"longitude\":0}}"))
                        .andExpect(status().isBadRequest());
                mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch("/api/places/a")
                                .contentType("application/json").content("{\"secondaryCategoryIds\":[\"food\"]}"))
                        .andExpect(status().isBadRequest());
                mvc.perform(get("/api/places/a")).andExpect(status().isOk())
                        .andExpect(jsonPath("$.data.name").value("Cafe Renamed"));
            } finally {
                CurrentUserContext.clearForTests();
            }
        });
    }

    @Test
    void legacyPutGuardReadsStoredTypeFromPostgres() throws Exception {
        inSchema(schema -> {
            flyway(schema, false).migrate();
            execute(schema, "insert into categories(id,name) values ('food','Food')");
            execute(schema, "insert into places(id,name,primary_category_id) values ('place','Place','food')");
            execute(schema, """
                    insert into posts(id,author_id,privacy,post_type,place_id,publish_status,published_at,version,edit_count)
                    values ('typed','author','PUBLIC','SHARE','place','PUBLISHED',now(),1,0)
                    """);
            try (var factory = hibernate(schema, "validate"); var session = factory.openSession()) {
                var repository = new JpaRepositoryFactory(session).getRepository(PostRepository.class);
                assertThat(repository.isPlaceLinked("typed")).isTrue();
                var service = new PostService(repository, null, null, null);
                var mvc = MockMvcBuilders.standaloneSetup(new PostController(service, new ObjectMapper(), null))
                        .setControllerAdvice(new GlobalExceptionHandler(), new com.socialapp.post.controller.PostPayloadExceptionHandler()).build();
                var request = org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put("/api/posts/typed")
                        .contentType(MediaType.APPLICATION_JSON).content("{\"content\":\"Must not persist\"}");
                try {
                    CurrentUserContext.setForTests("author", List.of("USER"));
                    mvc.perform(request).andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isConflict());
                } finally {
                    CurrentUserContext.clearForTests();
                }
                session.clear();
                assertThat(repository.findById("typed").orElseThrow().getContent()).isNull();
            }
        });
    }

    @Test
    void repeatedApprovalCannotCreateSecondPlaceForOneProposal() throws Exception {
        inSchema(schema -> {
            flyway(schema, false).migrate();
            execute(schema, "insert into place_proposals(id,proposer_id,name,primary_category_id) values ('p1','alice','Cafe','cafe'),('p2','bob','Cafe','cafe'),('p3','carol','Cafe','cafe')");
            execute(schema, "insert into places(id,name,primary_category_id,source_proposal_id) values ('place-1','Cafe','cafe','p1')");
            // A replayed approval of p1 must not produce a second Place.
            assertRejected(schema, "23505", "insert into places(id,name,primary_category_id,source_proposal_id) values ('place-2','Cafe','cafe','p1')");
            assertRejected(schema, "23503", "insert into places(id,name,primary_category_id,source_proposal_id) values ('place-3','Cafe','cafe','missing')");
            execute(schema, "update place_proposals set status='APPROVED', place_id='place-1' where id='p1'");
            // PB-15 AC3: another duplicate proposal can be approved and linked onto an existing Place.
            execute(schema, "update place_proposals set status='APPROVED', place_id='place-1' where id='p2'");
            // APPROVED always carries a Place, PENDING never does.
            assertRejected(schema, "23514", "update place_proposals set status='APPROVED' where id='p3'");
            // Branches of the same chain stay separate rows.
            execute(schema, "insert into places(id,name,primary_category_id,address) values ('branch-2','Cafe','cafe','Other street')");
            // PB-15 V6: discard metadata is only valid on DISCARDED posts, and REVIEW_COOLDOWN requires retry_at.
            assertRejected(schema, "23514", "insert into posts(id,author_id,privacy,post_type,place_proposal_id,publish_status,version,discard_reason) values ('bad-cd','alice','PUBLIC','REVIEW','p3','DISCARDED',1,'REVIEW_COOLDOWN')");
            assertRejected(schema, "23514", "insert into posts(id,author_id,privacy,post_type,place_id,publish_status,published_at,version,edit_count,discard_reason) values ('bad-pub','alice','PUBLIC','SHARE','place-1','PUBLISHED',now(),1,0,'PROPOSAL_REJECTED')");
            execute(schema, "insert into posts(id,author_id,privacy,post_type,place_proposal_id,publish_status,version,discard_reason,discard_retry_at) values ('good-cd','alice','PUBLIC','REVIEW','p3','DISCARDED',1,'REVIEW_COOLDOWN',now())");

            var jdbc = new JdbcTemplate(new DriverManagerDataSource(url, user, password));
            assertThat(jdbc.queryForList("select indexname from pg_indexes where schemaname = ?", String.class, schema))
                    .contains("uq_places_source_proposal", "idx_place_proposals_place", "idx_places_active_name",
                            "idx_places_active_category", "idx_place_secondary_categories_category",
                            "idx_place_proposals_pending", "idx_place_proposals_proposer", "idx_community_ratings_rater",
                            "idx_review_attribute_answers_attribute", "idx_posts_place_status", "idx_posts_proposal_status");
        });
    }

    @Test
    void integrityUpgradeKeepsExistingPlaceDataAndLinksApprovedProposals() throws Exception {
        inSchema(schema -> {
            assertThat(Flyway.configure().dataSource(url, user, password).defaultSchema(schema).target("4").load()
                    .migrate().migrationsExecuted).isEqualTo(4);
            execute(schema, "insert into places(id,name,primary_category_id,address) values ('approved','Cafe','cafe','A'),('manual','Cafe','cafe','B')");
            execute(schema, "insert into place_proposals(id,proposer_id,name,primary_category_id,status,place_id) values ('p1','alice','Cafe','cafe','APPROVED','approved')");
            execute(schema, "insert into place_proposals(id,proposer_id,name,primary_category_id) values ('p2','bob','Cafe','cafe')");
            execute(schema, "insert into posts(id,author_id,privacy,post_type,place_proposal_id,publish_status,version,edit_count) values ('pending','bob','PUBLIC','SHARE','p2','PENDING_PLACE',1,0)");
            assertThat(flyway(schema, false).migrate().migrationsExecuted).isEqualTo(10);
            var jdbc = new JdbcTemplate(new DriverManagerDataSource(url, user, password));
            assertThat(jdbc.queryForList("select id || ':' || coalesce(source_proposal_id,'-') from " + schema + ".places order by id", String.class))
                    .containsExactly("approved:p1", "manual:-");
            assertThat(jdbc.queryForObject("select publish_status from " + schema + ".posts where id='pending'", String.class))
                    .isEqualTo("PENDING_PLACE");
            assertThat(jdbc.queryForObject("select count(*) from " + schema + ".category_attributes", Integer.class))
                    .isEqualTo(12);
        });
    }

    @Test
    void concurrentRatingsKeepOneEffectiveScorePerRaterAndReview() throws Exception {
        inSchema(schema -> {
            flyway(schema, false).migrate();
            execute(schema, "insert into places(id,name,primary_category_id) values ('place','Cafe','cafe')");
            execute(schema, "insert into posts(id,author_id,privacy,post_type,place_id,publish_status,published_at,version) values ('review','author','PUBLIC','REVIEW','place','PUBLISHED',now(),1)");
            execute(schema, "insert into review_data(post_id,author_score) values ('review',4)");
            var executor = java.util.concurrent.Executors.newFixedThreadPool(2);
            var ready = new java.util.concurrent.CountDownLatch(2);
            var start = new java.util.concurrent.CountDownLatch(1);
            try {
                java.util.function.IntFunction<java.util.concurrent.Callable<String>> rate = score -> () -> {
                    ready.countDown();
                    start.await();
                    try {
                        execute(schema, "insert into community_ratings(review_post_id,rater_id,score) values ('review','viewer'," + score + ")");
                        return "ok";
                    } catch (SQLException e) {
                        return e.getSQLState();
                    }
                };
                var a = executor.submit(rate.apply(4));
                var b = executor.submit(rate.apply(5));
                assertThat(ready.await(5, java.util.concurrent.TimeUnit.SECONDS)).isTrue();
                start.countDown();
                assertThat(List.of(a.get(10, java.util.concurrent.TimeUnit.SECONDS), b.get(10, java.util.concurrent.TimeUnit.SECONDS)))
                        .containsExactlyInAnyOrder("ok", "23505");
            } finally {
                start.countDown();
                executor.shutdownNow();
            }
            var jdbc = new JdbcTemplate(new DriverManagerDataSource(url, user, password));
            assertThat(jdbc.queryForObject("select count(*) from " + schema + ".community_ratings", Integer.class)).isOne();
            assertRejected(schema, "23503", "insert into community_ratings(review_post_id,rater_id,score) values ('missing','viewer',3)");
        });
    }

    @Test
    void brokenRelationRollsBackWholeReviewWrite() throws Exception {
        inSchema(schema -> {
            flyway(schema, false).migrate();
            execute(schema, "insert into places(id,name,primary_category_id) values ('place','Cafe','cafe')");
            try (var connection = DriverManager.getConnection(url, user, password)) {
                connection.setSchema(schema);
                connection.setAutoCommit(false);
                try (var statement = connection.createStatement()) {
                    statement.execute("insert into posts(id,author_id,privacy,post_type,place_id,publish_status,published_at,version) values ('review','author','PUBLIC','REVIEW','place','PUBLISHED',now(),1)");
                    statement.execute("insert into review_data(post_id,author_score) values ('review',5)");
                    assertThatThrownBy(() -> statement.execute(
                            "insert into review_attribute_answers(review_post_id,attribute_id,score) values ('review','unknown-attribute',4)"))
                            .isInstanceOfSatisfying(SQLException.class, e -> assertThat(e.getSQLState()).isEqualTo("23503"));
                }
                connection.rollback();
            }
            var jdbc = new JdbcTemplate(new DriverManagerDataSource(url, user, password));
            assertThat(jdbc.queryForObject("select count(*) from " + schema + ".posts", Integer.class)).isZero();
            assertThat(jdbc.queryForObject("select count(*) from " + schema + ".review_data", Integer.class)).isZero();
            // A typed post that points at no Place/Proposal is rejected outright.
            assertRejected(schema, "23514", "insert into posts(id,author_id,privacy,post_type,publish_status,version,edit_count) values ('orphan','author','PUBLIC','SHARE','PUBLISHING',1,0)");
            assertRejected(schema, "23503", "insert into posts(id,author_id,privacy,post_type,place_id,publish_status,version,edit_count) values ('ghost','author','PUBLIC','SHARE','missing','PUBLISHING',1,0)");
        });
    }

    @Test
    void failedMigrationLeavesNoPartialChangeAndKeepsHistory() throws Exception {
        inSchema(schema -> {
            try (var factory = hibernate(schema, "update"); var session = factory.openSession()) {
                var tx = session.beginTransaction();
                session.persist(Post.builder().id("legacy").authorId("author").content("old post").privacy(Privacy.PUBLIC).build());
                tx.commit();
            }
            assertThat(flyway(schema, true).migrate().migrationsExecuted).isEqualTo(13);
            var jdbc = new JdbcTemplate(new DriverManagerDataSource(url, user, password));
            String history = "select count(*) from " + schema + ".flyway_schema_history";
            int historyBefore = jdbc.queryForObject(history, Integer.class);

            var broken = java.nio.file.Files.createTempDirectory("post-broken-migration");
            try {
                java.nio.file.Files.writeString(broken.resolve("V900__broken_midway.sql"), """
                        create table half_done(id int primary key);
                        alter table posts add column half_done_flag boolean;
                        update posts set content = 'overwritten';
                        insert into places(id,name,primary_category_id) values ('x','X','missing-category');
                        """);
                var failing = Flyway.configure().dataSource(url, user, password).defaultSchema(schema)
                        .locations("classpath:db/migration", "filesystem:" + broken.toAbsolutePath()).load();
                assertThatThrownBy(failing::migrate).isInstanceOf(FlywayException.class);
            } finally {
                try (var files = java.nio.file.Files.list(broken)) {
                    for (var file : files.toList()) java.nio.file.Files.delete(file);
                }
                java.nio.file.Files.delete(broken);
            }

            assertThat(jdbc.queryForObject("select count(*) from information_schema.tables where table_schema=? and table_name='half_done'", Integer.class, schema)).isZero();
            assertThat(jdbc.queryForObject("select count(*) from information_schema.columns where table_schema=? and table_name='posts' and column_name='half_done_flag'", Integer.class, schema)).isZero();
            assertThat(jdbc.queryForObject("select content from " + schema + ".posts where id='legacy'", String.class)).isEqualTo("old post");
            assertThat(jdbc.queryForObject(history, Integer.class)).isEqualTo(historyBefore);
            assertThat(jdbc.queryForObject("select count(*) from " + schema + ".flyway_schema_history where version='900'", Integer.class)).isZero();
            // After the faulty script is removed the schema is already current; nothing reruns or is lost.
            assertThat(flyway(schema, false).migrate().migrationsExecuted).isZero();
            assertThat(flyway(schema, false).validateWithResult().validationSuccessful).isTrue();
        });
    }

    private Flyway flyway(String schema, boolean baseline) {
        return Flyway.configure().dataSource(url, user, password).defaultSchema(schema)
                .baselineVersion("1").baselineOnMigrate(baseline).load();
    }

    private SessionFactory hibernate(String schema, String ddl) {
        return new Configuration().addAnnotatedClass(Post.class)
                .setPhysicalNamingStrategy(new CamelCaseToUnderscoresNamingStrategy())
                .setProperty("hibernate.connection.url", url)
                .setProperty("hibernate.connection.username", user)
                .setProperty("hibernate.connection.password", password)
                .setProperty("hibernate.default_schema", schema)
                .setProperty("hibernate.hbm2ddl.auto", ddl)
                .buildSessionFactory();
    }

    private void assertRejected(String schema, String state, String sql) {
        assertThatThrownBy(() -> execute(schema, sql)).isInstanceOfSatisfying(SQLException.class,
                failure -> assertThat(failure.getSQLState()).isEqualTo(state));
    }

    private void execute(String schema, String sql) throws SQLException {
        try (var connection = DriverManager.getConnection(url, user, password); var statement = connection.createStatement()) {
            connection.setSchema(schema);
            statement.execute(sql);
        }
    }

    private void inSchema(SchemaTest test) throws Exception {
        var schema = "post_test_" + UUID.randomUUID().toString().replace("-", "");
        execute("public", "create schema " + schema);
        try {
            test.run(schema);
        } finally {
            execute("public", "drop schema " + schema + " cascade");
        }
    }

    @FunctionalInterface
    private interface SchemaTest {
        void run(String schema) throws Exception;
    }
}
