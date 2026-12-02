package com.socialapp.post.search;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.exception.GlobalExceptionHandler;
import com.socialapp.post.controller.PlaceController;
import com.socialapp.post.repository.PlaceReadRepository;
import com.socialapp.post.service.PlaceQueryService;
import com.socialapp.post.service.PostService;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * PB-67 on a real PostgreSQL schema (V1..V9). Runs only when POST_TEST_POSTGRES_URL is set, like the other
 * Postgres tests in this module.
 *
 * <ul>
 *   <li>AC1: a Place without a declared price level never matches a price band and is never treated as free;</li>
 *   <li>AC2: the area is the declared area of the Place, never inferred from coordinates;</li>
 *   <li>AC3: price and area combine with AND and never ignore the P0 filters;</li>
 *   <li>AC5: archived Places (the closest persisted analogue to unapproved/closed records here) are never returned.</li>
 * </ul>
 */
@EnabledIfEnvironmentVariable(named = "POST_TEST_POSTGRES_URL", matches = "jdbc:postgresql:.*")
class PlacePriceAreaFilterPostgresTest {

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
        schema = "place_price_area_" + UUID.randomUUID().toString().replace("-", "");
        new JdbcTemplate(admin).execute("create schema " + schema);
        var dataSource = new DriverManagerDataSource(url + (url.contains("?") ? "&" : "?") + "currentSchema=" + schema, user, password);
        Flyway.configure().dataSource(dataSource).defaultSchema(schema).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(dataSource);
        mvc = MockMvcBuilders.standaloneSetup(new PlaceController(new PlaceQueryService(new PlaceReadRepository(jdbc, schema)),
                        mock(PostService.class), mapper))
                .setControllerAdvice(new GlobalExceptionHandler()).build();

        place("pa-cheap", "Cheap", "cafe", 1, "district-1");
        place("pa-mid", "Mid", "cafe", 2, "district-3");
        place("pa-high", "High", "cafe", 4, "district-1");
        place("pa-nodata", "No data", "cafe", null, null);
        place("pa-areaonly", "Area only", "cafe", null, "district-1");
        place("pa-archived", "Archived", "cafe", 1, "district-1");
        jdbc.update("update places set record_status = 'ARCHIVED' where id = 'pa-archived'");
    }

    @AfterEach
    void dropSchema() {
        if (admin != null && schema != null) new JdbcTemplate(admin).execute("drop schema " + schema + " cascade");
    }

    @Test
    void priceBandOnlyMatchesDeclaredPrices() throws Exception {
        assertThat(ids(search(get("/api/places").param("minPriceLevel", "2")))).containsExactlyInAnyOrder("pa-mid", "pa-high");
        assertThat(ids(search(get("/api/places").param("maxPriceLevel", "1")))).containsExactly("pa-cheap");
        assertThat(ids(search(get("/api/places").param("minPriceLevel", "1").param("maxPriceLevel", "2"))))
                .containsExactlyInAnyOrder("pa-cheap", "pa-mid");
        // Missing price is neither free nor the cheapest band.
        assertThat(ids(search(get("/api/places").param("minPriceLevel", "1")))).doesNotContain("pa-nodata", "pa-areaonly");
    }

    @Test
    void areaIsTheDeclaredAreaOfThePlace() throws Exception {
        assertThat(ids(search(get("/api/places").param("areaId", "district-1"))))
                .containsExactlyInAnyOrder("pa-cheap", "pa-high", "pa-areaonly");
        assertThat(ids(search(get("/api/places").param("areaId", "binh-thanh")))).isEmpty();
    }

    @Test
    void priceAreaAndP0FiltersCombineWithAnd() throws Exception {
        assertThat(ids(search(get("/api/places").param("areaId", "district-1").param("maxPriceLevel", "2"))))
                .containsExactly("pa-cheap");
        assertThat(ids(search(get("/api/places").param("categoryId", "cafe").param("minPriceLevel", "4")
                .param("areaId", "district-1")))).containsExactly("pa-high");
    }

    @Test
    void responseCarriesDeclaredPriceAndArea() throws Exception {
        JsonNode page = search(get("/api/places").param("areaId", "district-3"));
        JsonNode mid = page.path("content").get(0);
        assertThat(mid.path("id").asText()).isEqualTo("pa-mid");
        assertThat(mid.path("priceLevel").asInt()).isEqualTo(2);
        assertThat(mid.path("areaId").asText()).isEqualTo("district-3");
    }

    @Test
    void invalidPriceAndAreaFiltersAreRejected() throws Exception {
        for (MockHttpServletRequestBuilder request : List.of(
                get("/api/places").param("minPriceLevel", "0"),
                get("/api/places").param("maxPriceLevel", "5"),
                get("/api/places").param("minPriceLevel", "abc"),
                get("/api/places").param("minPriceLevel", "3").param("maxPriceLevel", "2"),
                get("/api/places").param("minPriceLevel", "1").param("minPriceLevel", "2"),
                get("/api/places").param("areaId", "moon-base"),
                get("/api/places").param("areaId", ""),
                get("/api/places").param("priceLevel", "2"),
                get("/api/places").param("area", "district-1"))) {
            mvc.perform(request).andExpect(status().isBadRequest());
        }
    }

    private void place(String id, String name, String category, Integer priceLevel, String areaId) {
        jdbc.update("insert into places(id,name,primary_category_id,address,price_level,area_id) values (?,?,?,?,?,?)",
                id, name, category, "Addr " + id, priceLevel, areaId);
    }

    private JsonNode search(MockHttpServletRequestBuilder request) throws Exception {
        var result = mvc.perform(request).andExpect(status().isOk()).andReturn();
        return mapper.readTree(result.getResponse().getContentAsByteArray()).path("data");
    }

    private static List<String> ids(JsonNode page) {
        List<String> ids = new ArrayList<>();
        page.path("content").forEach(place -> ids.add(place.path("id").asText()));
        return ids;
    }
}
