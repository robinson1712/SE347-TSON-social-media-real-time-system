package com.socialapp.post.search;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.exception.GlobalExceptionHandler;
import com.socialapp.post.controller.PlaceController;
import com.socialapp.post.repository.PlaceReadRepository;
import com.socialapp.post.service.PostService;
import com.socialapp.post.service.PlaceQueryService;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * PB-25 acceptance cases for GET /api/places?q= on PostgreSQL with the real
 * migrations: accent/case-insensitive name and address matching, nothing from
 * Review content or unapproved data, stable pages without duplicate IDs.
 */
@EnabledIfEnvironmentVariable(named = "POST_TEST_POSTGRES_URL", matches = "jdbc:postgresql:.*")
class PlaceSearchPostgresTest {

    private final ObjectMapper mapper = new ObjectMapper();
    private DriverManagerDataSource admin;
    private JdbcTemplate jdbc;
    private String schema;
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        String url = System.getenv("POST_TEST_POSTGRES_URL");
        String user = System.getenv().getOrDefault("POST_TEST_POSTGRES_USER", "postgres");
        String password = System.getenv().getOrDefault("POST_TEST_POSTGRES_PASSWORD", "");
        admin = new DriverManagerDataSource(url, user, password);
        schema = "place_search_" + UUID.randomUUID().toString().replace("-", "");
        new JdbcTemplate(admin).execute("create schema " + schema);
        var dataSource = new DriverManagerDataSource(url + (url.contains("?") ? "&" : "?") + "currentSchema=" + schema, user, password);
        Flyway.configure().dataSource(dataSource).defaultSchema(schema).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(dataSource);
        mvc = MockMvcBuilders.standaloneSetup(new PlaceController(new PlaceQueryService(new PlaceReadRepository(jdbc, schema)),
                        mock(PostService.class), mapper))
                .setControllerAdvice(new GlobalExceptionHandler()).build();

        jdbc.update("insert into categories(id, name) values ('pb25-cafe','Cafe'), ('pb25-food','Food')");
        place("soc", "Cà phê Sóc", "12 Lê Lợi, Quận 1", "ACTIVE");
        place("soc-2", "Cà Phê SÓC", "88 Nguyễn Huệ, Quận 1", "ACTIVE");
        place("soc-archived", "Cà phê Sóc cũ", "1 Lê Lợi", "ARCHIVED");
        place("quiet", "Trà Chiều", "5 Pasteur", "ACTIVE");
        place("dong", "Đông Phố", "9 Đường Đồng Khởi", "ACTIVE");
        place("percent", "Cafe 100%", "Percent Street", "ACTIVE");
        // A Review elsewhere whose content is the only place "yên tĩnh" appears.
        jdbc.update("insert into posts(id,author_id,privacy,post_type,place_id,publish_status,published_at,version,content) "
                + "values ('review-quiet','author','PUBLIC','REVIEW','quiet','PUBLISHED',now(),1,'Quán rất yên tĩnh, gần Lê Lợi Sóc')");
        jdbc.update("insert into review_data(post_id, author_score) values ('review-quiet', 5)");
        // A pending proposal with a matching name must never be returned.
        jdbc.update("insert into place_proposals(id,proposer_id,name,primary_category_id,address) "
                + "values ('pending','author','Cà phê Sóc Chờ Duyệt','pb25-cafe','12 Lê Lợi')");
    }

    @AfterEach
    void dropSchema() {
        if (admin != null && schema != null) new JdbcTemplate(admin).execute("drop schema " + schema + " cascade");
    }

    @Test
    void ac1NameMatchesIgnoreCaseAccentsAndKeepEachBranchSeparate() throws Exception {
        for (String q : List.of("Sóc", "sóc", "SOC", "soc", "cà phê sóc", "CA PHE SOC", "  ca   phe  soc ", "phê Só")) {
            assertThat(ids(search(q, 0, 20))).as(q).containsExactly("soc", "soc-2");
        }
        JsonNode branch = search("88 nguyen hue", 0, 20).path("content").get(0);
        assertThat(branch.path("id").asText()).isEqualTo("soc-2");
        assertThat(branch.path("location").path("address").asText()).isEqualTo("88 Nguyễn Huệ, Quận 1");
        assertThat(ids(search("đông phố", 0, 20))).containsExactly("dong");
        assertThat(ids(search("dong pho", 0, 20))).containsExactly("dong");
    }

    @Test
    void ac2AddressMatchesTheBranchAndReturnsItsFullData() throws Exception {
        JsonNode page = search("Lê Lợi", 0, 20);
        assertThat(ids(page)).containsExactly("soc");
        JsonNode place = page.path("content").get(0);
        assertThat(place.path("name").asText()).isEqualTo("Cà phê Sóc");
        assertThat(place.path("primaryCategoryId").asText()).isEqualTo("pb25-cafe");
        assertThat(place.path("location").path("address").asText()).isEqualTo("12 Lê Lợi, Quận 1");
        assertThat(place.path("location").path("latitude").asDouble()).isEqualTo(10.77);
        assertThat(ids(search("le loi", 0, 20))).containsExactly("soc");
        assertThat(ids(search("duong dong khoi", 0, 20))).containsExactly("dong");
    }

    @Test
    void ac3AndAc5KeywordsOnlyMatchNameOrAddressNeverReviewContent() throws Exception {
        assertThat(ids(search("Sóc", 0, 20))).containsExactly("soc", "soc-2");
        assertThat(ids(search("Lê Lợi", 0, 20))).containsExactly("soc");
        assertThat(ids(search("yên tĩnh", 0, 20))).isEmpty();
        assertThat(ids(search("yen tinh", 0, 20))).isEmpty();
        assertThat(search("yên tĩnh", 0, 20).path("totalElements").asLong()).isZero();
    }

    @Test
    void ac4NoMatchIsEmptyAndUnapprovedOrArchivedDataNeverLeaks() throws Exception {
        JsonNode none = search("không có địa điểm này", 0, 20);
        assertThat(none.path("content").size()).isZero();
        assertThat(none.path("totalElements").asLong()).isZero();
        assertThat(none.path("last").asBoolean()).isTrue();

        assertThat(ids(search("cũ", 0, 20))).isEmpty();
        assertThat(ids(search("chờ duyệt", 0, 20))).isEmpty();
        List<String> all = ids(search("", 0, 100));
        assertThat(all).doesNotContain("soc-archived", "pending").contains("soc", "soc-2", "quiet", "dong", "percent");
        assertThat(ids(search("   ", 0, 100))).isEqualTo(all);
        assertThat(ids(search("100%", 0, 20))).containsExactly("percent");
        assertThat(ids(search("%", 0, 20))).containsExactly("percent");
        assertThat(ids(search("_", 0, 20))).isEmpty();
    }

    @Test
    void ac4PagesAreStableWithoutRepeatedIds() throws Exception {
        for (int i = 0; i < 23; i++) {
            place("chain-" + String.format("%02d", i), i % 2 == 0 ? "Highlands Coffee" : "HIGHLANDS CÔFFEE",
                    (100 + i) + " Lê Văn Sỹ", "ACTIVE");
        }
        List<String> seen = new ArrayList<>();
        JsonNode first = search("highlands coffee", 0, 10);
        assertThat(first.path("totalElements").asLong()).isEqualTo(23);
        assertThat(first.path("totalPages").asInt()).isEqualTo(3);
        for (int page = 0; page < 3; page++) {
            JsonNode current = search("highlands coffee", page, 10);
            assertThat(current.path("last").asBoolean()).isEqualTo(page == 2);
            seen.addAll(ids(current));
        }
        assertThat(seen).hasSize(23).doesNotHaveDuplicates();
        assertThat(ids(search("highlands coffee", 0, 10))).isEqualTo(seen.subList(0, 10));
        assertThat(ids(search("highlands coffee", 3, 10))).isEmpty();
    }

    @Test
    void nameMatchesAreListedBeforeAddressOnlyMatches() throws Exception {
        place("street-cafe", "Quán Ven Đường", "1 Phố Sóc Trăng", "ACTIVE");

        assertThat(ids(search("soc", 0, 20))).containsExactly("soc", "soc-2", "street-cafe");
    }

    @Test
    void sqlNormalisationAgreesWithJavaForEveryMarkedLetter() {
        String marked = PlaceSearchText.MARKED;
        String inDatabase = jdbc.queryForObject("select " + PlaceSearchText.sql("?"), String.class, "  X " + marked + "  Y ");
        assertThat(inDatabase).isEqualTo(PlaceSearchText.normalize("  X " + marked + "  Y "));
    }

    private void place(String id, String name, String address, String recordStatus) {
        jdbc.update("insert into places(id,name,primary_category_id,address,latitude,longitude,record_status) values (?,?,?,?,?,?,?)",
                id, name, "pb25-cafe", address, 10.77, 106.69, recordStatus);
    }

    private JsonNode search(String q, int page, int size) throws Exception {
        var result = mvc.perform(get("/api/places").param("q", q).param("page", String.valueOf(page))
                        .param("size", String.valueOf(size)))
                .andExpect(status().isOk()).andReturn();
        return mapper.readTree(result.getResponse().getContentAsByteArray()).path("data");
    }

    private static List<String> ids(JsonNode page) {
        List<String> ids = new ArrayList<>();
        page.path("content").forEach(place -> ids.add(place.path("id").asText()));
        return ids;
    }
}
