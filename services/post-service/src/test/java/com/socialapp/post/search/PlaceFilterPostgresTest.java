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
 * PB-26 acceptance cases for GET /api/places with categoryId, minRating, amenityIds and attributeIds
 * on PostgreSQL with the real migrations (seeded categories, 12 attributes and amenities).
 */
@EnabledIfEnvironmentVariable(named = "POST_TEST_POSTGRES_URL", matches = "jdbc:postgresql:.*")
class PlaceFilterPostgresTest {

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
        schema = "place_filter_" + UUID.randomUUID().toString().replace("-", "");
        new JdbcTemplate(admin).execute("create schema " + schema);
        var dataSource = new DriverManagerDataSource(url + (url.contains("?") ? "&" : "?") + "currentSchema=" + schema, user, password);
        Flyway.configure().dataSource(dataSource).defaultSchema(schema).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(dataSource);
        mvc = MockMvcBuilders.standaloneSetup(new PlaceController(new PlaceQueryService(new PlaceReadRepository(jdbc, schema)),
                        mock(PostService.class), mapper))
                .setControllerAdvice(new GlobalExceptionHandler()).build();

        // p-match: Café, R 4.2, Wi-Fi + parking, study-work-friendly is an advantage (3 of 4 positive).
        place("p-match", "Cafe Match", "cafe");
        rating("p-match", "4.2000");
        amenities("p-match", "wifi", "parking");
        attribute("p-match", "study-work-friendly", 4, 3, 0);
        attribute("p-match", "service-quality", 4, 1, 3);
        // p-low: same as p-match except R 3.9.
        place("p-low", "Cafe Low", "cafe");
        rating("p-low", "3.9000");
        amenities("p-low", "wifi");
        attribute("p-low", "study-work-friendly", 2, 2, 0);
        // p-nowifi: R 4.8 and the attribute, but no declared Wi-Fi.
        place("p-nowifi", "Cafe No Wifi", "cafe");
        rating("p-nowifi", "4.8000");
        amenities("p-nowifi", "parking");
        attribute("p-nowifi", "study-work-friendly", 3, 3, 0);
        // p-half: exactly 50% positive is not an advantage; Wi-Fi declared but no attribute answers for service.
        place("p-half", "Cafe Half", "cafe");
        rating("p-half", "4.5000");
        amenities("p-half", "wifi");
        attribute("p-half", "study-work-friendly", 4, 2, 0);
        // p-food: a restaurant whose summary row carries a café attribute (other category) must never match.
        place("p-food", "Food Place", "restaurant-food");
        rating("p-food", "5.0000");
        amenities("p-food", "wifi");
        attribute("p-food", "study-work-friendly", 5, 5, 0);
        // p-norating: Wi-Fi only, no rating summary row at all.
        place("p-norating", "Cafe Unrated", "cafe");
        amenities("p-norating", "wifi");
        // Archived place that would match everything.
        place("p-archived", "Cafe Archived", "cafe");
        jdbc.update("update places set record_status = 'ARCHIVED' where id = 'p-archived'");
        rating("p-archived", "5.0000");
        amenities("p-archived", "wifi");
        attribute("p-archived", "study-work-friendly", 5, 5, 0);
    }

    @AfterEach
    void dropSchema() {
        if (admin != null && schema != null) new JdbcTemplate(admin).execute("drop schema " + schema + " cascade");
    }

    @Test
    void ac1CategoryAndMinRatingUseTheAggregatedPlaceRating() throws Exception {
        assertThat(ids(search(get("/api/places").param("categoryId", "cafe").param("minRating", "4"))))
                .containsExactly("p-half", "p-match", "p-nowifi");
        assertThat(ids(search(get("/api/places").param("minRating", "4.2"))))
                .containsExactly("p-half", "p-match", "p-nowifi", "p-food");
        // A Place with no R never matches a rating threshold.
        assertThat(ids(search(get("/api/places").param("minRating", "1")))).doesNotContain("p-norating");
    }

    @Test
    void ac2AndAc7AmenitiesReadTheDeclaredSourceOnly() throws Exception {
        assertThat(ids(search(get("/api/places").param("amenityIds", "wifi"))))
                .containsExactly("p-half", "p-low", "p-match", "p-norating", "p-food");
        assertThat(ids(search(get("/api/places").param("amenityIds", "wifi").param("amenityIds", "parking"))))
                .containsExactly("p-match");
        assertThat(ids(search(get("/api/places").param("amenityIds", "wifi,parking")))).containsExactly("p-match");
        // Declared Wi-Fi is not an attribute answer: p-half has no service-quality advantage.
        assertThat(ids(search(get("/api/places").param("amenityIds", "wifi").param("attributeIds", "service-quality"))))
                .isEmpty();
    }

    @Test
    void ac3AttributesNeedAnAdvantageOfThePlacesOwnCategory() throws Exception {
        assertThat(ids(search(get("/api/places").param("attributeIds", "study-work-friendly"))))
                .containsExactly("p-low", "p-match", "p-nowifi");
        // service-quality is a disadvantage at p-match and unanswered elsewhere.
        assertThat(ids(search(get("/api/places").param("attributeIds", "service-quality")))).isEmpty();
    }

    @Test
    void ac6AndAc8AllFiltersCombineWithAndAndRemovingOneOnlyDropsThatCondition() throws Exception {
        MockHttpServletRequestBuilder all = get("/api/places").param("categoryId", "cafe").param("minRating", "4")
                .param("amenityIds", "wifi").param("attributeIds", "study-work-friendly");
        JsonNode page = search(all);
        assertThat(ids(page)).containsExactly("p-match");
        assertThat(page.path("totalElements").asLong()).isEqualTo(1);
        assertThat(page.path("totalPages").asInt()).isEqualTo(1);

        assertThat(ids(search(get("/api/places").param("categoryId", "cafe").param("amenityIds", "wifi")
                .param("attributeIds", "study-work-friendly")))).containsExactly("p-low", "p-match");
        assertThat(ids(search(get("/api/places").param("categoryId", "cafe").param("minRating", "4")
                .param("attributeIds", "study-work-friendly")))).containsExactly("p-match", "p-nowifi");
    }

    @Test
    void ac4PaginationTotalsMatchTheFilteredSet() throws Exception {
        JsonNode first = search(get("/api/places").param("amenityIds", "wifi").param("page", "0").param("size", "2"));
        assertThat(first.path("totalElements").asLong()).isEqualTo(5);
        assertThat(first.path("totalPages").asInt()).isEqualTo(3);
        List<String> seen = new ArrayList<>(ids(first));
        for (int page = 1; page < 3; page++) {
            seen.addAll(ids(search(get("/api/places").param("amenityIds", "wifi")
                    .param("page", String.valueOf(page)).param("size", "2"))));
        }
        assertThat(seen).hasSize(5).doesNotHaveDuplicates().doesNotContain("p-archived");
    }

    @Test
    void invalidOrUnknownFiltersAreRejected() throws Exception {
        for (MockHttpServletRequestBuilder request : List.of(
                get("/api/places").param("minRating", "0.5"),
                get("/api/places").param("minRating", "5.1"),
                get("/api/places").param("minRating", "abc"),
                get("/api/places").param("minRating", "NaN"),
                get("/api/places").param("minRating", "4").param("minRating", "3"),
                get("/api/places").param("amenityIds", "jacuzzi"),
                get("/api/places").param("amenityIds", "wifi,wifi"),
                get("/api/places").param("amenityIds", ""),
                get("/api/places").param("attributeIds", "not-an-attribute"),
                get("/api/places").param("priceLevel", "2"),
                get("/api/places").param("area", "district-1"))) {
            mvc.perform(request).andExpect(status().isBadRequest());
        }
    }

    private void place(String id, String name, String category) {
        jdbc.update("insert into places(id,name,primary_category_id,address) values (?,?,?,?)", id, name, category, "Addr " + id);
    }

    private void rating(String placeId, String value) {
        jdbc.update("insert into place_rating_summary(place_id, rating, review_count) values (?, ?::numeric, 1)", placeId, value);
    }

    private void amenities(String placeId, String... amenityIds) {
        for (String amenity : amenityIds) {
            jdbc.update("insert into place_declared_amenities(place_id, amenity_id) values (?, ?)", placeId, amenity);
        }
    }

    private void attribute(String placeId, String attributeId, int respondents, int positive, int negative) {
        jdbc.update("insert into place_attribute_summary(place_id, attribute_id, respondents, average_score, positive_count,"
                + " negative_count) values (?, ?, ?, 3.5, ?, ?)", placeId, attributeId, respondents, positive, negative);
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
