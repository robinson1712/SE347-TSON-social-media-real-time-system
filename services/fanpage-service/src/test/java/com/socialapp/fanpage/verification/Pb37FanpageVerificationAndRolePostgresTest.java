package com.socialapp.fanpage.verification;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.dto.ApiResponse;
import com.socialapp.fanpage.entity.AdminRole;
import com.socialapp.fanpage.repository.PageAdminRepository;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * PB-37 (Issue #81) AC1 & AC2 on real PostgreSQL 16 against fanpage-service:
 * - AC1: 3 Fanpages (PENDING, APPROVED for Place A, APPROVED for Place B) + 1:1 Official Place uniqueness
 *        + internal place-access / chat-access / chat-managers authorization.
 * - AC2: OWNER vs ADMIN vs EDITOR vs regular user role management boundaries (no escalation to OWNER,
 *        owner row cannot be demoted or removed).
 */
@EnabledIfEnvironmentVariable(named = "POST_TEST_POSTGRES_URL", matches = "jdbc:postgresql:.*")
@SpringBootTest(properties = {
        "spring.cloud.config.enabled=false",
        "app.security.require-gateway-auth=false",
        "spring.config.import=",
        "eureka.client.enabled=false",
        "spring.cloud.discovery.enabled=false",
        "management.tracing.enabled=false",
        "spring.kafka.listener.auto-startup=false",
        "spring.jpa.hibernate.ddl-auto=create"
})
@AutoConfigureMockMvc
class Pb37FanpageVerificationAndRolePostgresTest {

    private static final String SCHEMA = "pb37_fanpage_" + UUID.randomUUID().toString().replace("-", "");
    private static JdbcTemplate adminJdbc;

    @DynamicPropertySource
    static void postgres(DynamicPropertyRegistry registry) {
        String url = System.getenv("POST_TEST_POSTGRES_URL");
        String user = System.getenv().getOrDefault("POST_TEST_POSTGRES_USER", "postgres");
        String password = System.getenv().getOrDefault("POST_TEST_POSTGRES_PASSWORD", "");
        adminJdbc = new JdbcTemplate(new DriverManagerDataSource(url, user, password));
        adminJdbc.execute("create schema " + SCHEMA);
        String schemaUrl = url + (url.contains("?") ? "&" : "?") + "currentSchema=" + SCHEMA;
        registry.add("spring.datasource.url", () -> schemaUrl);
        registry.add("spring.datasource.username", () -> user);
        registry.add("spring.datasource.password", () -> password);
        registry.add("spring.jpa.properties.hibernate.default_schema", () -> SCHEMA);
    }

    @AfterAll
    static void dropSchema() {
        if (adminJdbc != null) {
            adminJdbc.execute("drop schema if exists " + SCHEMA + " cascade");
        }
    }

    @Autowired
    private MockMvc mvc;
    @Autowired
    private ObjectMapper mapper;
    @Autowired
    private PageAdminRepository pageAdminRepository;
    @Autowired
    private OfficialPlaceFanpageRepository officialPlaceFanpageRepository;

    @MockBean
    private KafkaTemplate<String, Object> kafkaTemplate;
    @MockBean
    private PlaceDirectoryClient placeDirectory;

    private final String run = UUID.randomUUID().toString().substring(0, 8);
    private String placeA;
    private String placeB;

    @BeforeEach
    void setUpPlaces() {
        placeA = "place-a-" + run;
        placeB = "place-b-" + run;
        when(placeDirectory.get(placeA)).thenReturn(
                ApiResponse.success(new PlaceDirectoryClient.Place(placeA, "Cafe Place A", "cafe", "ACTIVE")));
        when(placeDirectory.get(placeB)).thenReturn(
                ApiResponse.success(new PlaceDirectoryClient.Place(placeB, "Cafe Place B", "cafe", "ACTIVE")));
    }

    @Test
    void ac1_onlyApprovedOfficialFanpageOfExactPlaceReceivesPlaceAndChatAccess() throws Exception {
        String ownerA = "owner-a-" + run;
        String adminA = "admin-a-" + run;
        String editorA = "editor-a-" + run;
        String ownerPending = "owner-pending-" + run;
        String ownerB = "owner-b-" + run;
        String regularUser = "regular-" + run;
        String platformAdmin = "platform-admin-" + run;

        // 1. Create 3 Fanpages: Official Place A, Pending for Place A, Official Place B.
        String pageA = createFanpage(ownerA, "Cafe A Official");
        String pagePending = createFanpage(ownerPending, "Cafe A Pending");
        String pageB = createFanpage(ownerB, "Cafe B Official");

        // Owner A appoints an ADMIN and an EDITOR.
        mvc.perform(post("/api/pages/" + pageA + "/admins")
                        .header("X-User-Id", ownerA).header("X-User-Roles", "USER")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"userId\":\"" + adminA + "\",\"role\":\"ADMIN\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.role").value("ADMIN"));
        mvc.perform(post("/api/pages/" + pageA + "/admins")
                        .header("X-User-Id", ownerA).header("X-User-Roles", "USER")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"userId\":\"" + editorA + "\",\"role\":\"EDITOR\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.role").value("EDITOR"));

        // 2. Submit verifications with complete CAFE_FOOD evidence (SPACE + MENU).
        String verA = submitVerification(ownerA, pageA, placeA, "m-a-1-" + run, "m-a-2-" + run);
        String verPending = submitVerification(ownerPending, pagePending, placeA, "m-p-1-" + run, "m-p-2-" + run);
        String verB = submitVerification(ownerB, pageB, placeB, "m-b-1-" + run, "m-b-2-" + run);

        // Before approval, submitting grants nothing.
        mvc.perform(get("/internal/fanpages/" + pageA + "/place-access")
                        .param("placeId", placeA).param("userId", ownerA))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.officialForPlace").value(false))
                .andExpect(jsonPath("$.manager").value(true));

        // Non-admin user cannot approve verification.
        mvc.perform(post("/api/pages/verifications/" + verA + "/approve")
                        .header("X-User-Id", ownerA).header("X-User-Roles", "USER"))
                .andExpect(status().isForbidden());

        // 3. Platform ADMIN approves Place A (pageA) and Place B (pageB); pagePending remains PENDING.
        mvc.perform(post("/api/pages/verifications/" + verA + "/approve")
                        .header("X-User-Id", platformAdmin).header("X-User-Roles", "USER,ADMIN"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("APPROVED"));
        mvc.perform(post("/api/pages/verifications/" + verB + "/approve")
                        .header("X-User-Id", platformAdmin).header("X-User-Roles", "USER,ADMIN"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("APPROVED"));

        // 4. Verify internal place-access matrix at Place A across all actors & Fanpages.
        for (String manager : new String[]{ownerA, adminA, editorA}) {
            mvc.perform(get("/internal/fanpages/" + pageA + "/place-access")
                            .param("placeId", placeA).param("userId", manager))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.officialForPlace").value(true))
                    .andExpect(jsonPath("$.manager").value(true));
        }
        // Pending Fanpage for Place A -> NOT official.
        mvc.perform(get("/internal/fanpages/" + pagePending + "/place-access")
                        .param("placeId", placeA).param("userId", ownerPending))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.officialForPlace").value(false))
                .andExpect(jsonPath("$.manager").value(true));
        // Official Fanpage of Place B accessing Place A -> NOT official for Place A!
        mvc.perform(get("/internal/fanpages/" + pageB + "/place-access")
                        .param("placeId", placeA).param("userId", ownerB))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.officialForPlace").value(false))
                .andExpect(jsonPath("$.manager").value(true));
        // Regular user claiming pageA -> NOT manager!
        mvc.perform(get("/internal/fanpages/" + pageA + "/place-access")
                        .param("placeId", placeA).param("userId", regularUser))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.officialForPlace").value(true))
                .andExpect(jsonPath("$.manager").value(false));

        // 5. Attempting to approve a second Fanpage (pagePending) for Place A returns 409 CONFLICT.
        mvc.perform(post("/api/pages/verifications/" + verPending + "/approve")
                        .header("X-User-Id", platformAdmin).header("X-User-Roles", "USER,ADMIN"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.success").value(false))
                .andExpect(jsonPath("$.data.status").value("CONFLICT"));
        assertThat(officialPlaceFanpageRepository.findById(placeA))
                .isPresent()
                .get()
                .extracting(OfficialPlaceFanpage::getFanpageId)
                .isEqualTo(pageA);

        // 6. Verify chat-access and chat-managers follow Official status + live manager removal.
        mvc.perform(get("/internal/fanpages/" + pageA + "/chat-access").param("userId", editorA))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.official").value(true))
                .andExpect(jsonPath("$.manager").value(true));
        mvc.perform(get("/internal/fanpages/" + pagePending + "/chat-access").param("userId", ownerPending))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.official").value(false))
                .andExpect(jsonPath("$.manager").value(false));
        mvc.perform(get("/internal/fanpages/" + pagePending + "/chat-managers"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(0));

        // Remove editorA -> immediately loses chat-access and disappears from chat-managers.
        mvc.perform(delete("/api/pages/" + pageA + "/admins/" + editorA)
                        .header("X-User-Id", ownerA).header("X-User-Roles", "USER"))
                .andExpect(status().isOk());
        mvc.perform(get("/internal/fanpages/" + pageA + "/chat-access").param("userId", editorA))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.official").value(true))
                .andExpect(jsonPath("$.manager").value(false));
        JsonNode managers = json(mvc.perform(get("/internal/fanpages/" + pageA + "/chat-managers"))
                .andExpect(status().isOk()).andReturn());
        assertThat(managers.toString()).contains(ownerA, adminA).doesNotContain(editorA);
    }

    @Test
    void ac2_roleHierarchyEnforcedOnRealPostgresAndPreventsOwnerEscalationOrRemoval() throws Exception {
        String owner = "role-owner-" + run;
        String managerAdmin = "role-admin-" + run;
        String managerAdmin2 = "role-admin2-" + run;
        String editor = "role-editor-" + run;
        String editor2 = "role-editor2-" + run;
        String regular = "role-regular-" + run;

        String pageId = createFanpage(owner, "Role Guard Page");

        // OWNER adds ADMIN and EDITOR -> allowed.
        mvc.perform(post("/api/pages/" + pageId + "/admins")
                        .header("X-User-Id", owner).header("X-User-Roles", "USER")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"userId\":\"" + managerAdmin + "\",\"role\":\"ADMIN\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.role").value("ADMIN"));
        mvc.perform(post("/api/pages/" + pageId + "/admins")
                        .header("X-User-Id", owner).header("X-User-Roles", "USER")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"userId\":\"" + managerAdmin2 + "\",\"role\":\"ADMIN\"}"))
                .andExpect(status().isOk());
        mvc.perform(post("/api/pages/" + pageId + "/admins")
                        .header("X-User-Id", owner).header("X-User-Roles", "USER")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"userId\":\"" + editor + "\",\"role\":\"EDITOR\"}"))
                .andExpect(status().isOk());

        // OWNER cannot grant OWNER role or remove themselves via Fanpage API (platform admin only).
        mvc.perform(post("/api/pages/" + pageId + "/admins")
                        .header("X-User-Id", owner).header("X-User-Roles", "USER")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"userId\":\"" + managerAdmin + "\",\"role\":\"OWNER\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));
        mvc.perform(delete("/api/pages/" + pageId + "/admins/" + owner)
                        .header("X-User-Id", owner).header("X-User-Roles", "USER"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));

        // MANAGER (ADMIN) cannot promote self to OWNER, cannot grant ADMIN, cannot demote/remove OWNER or another ADMIN.
        mvc.perform(post("/api/pages/" + pageId + "/admins")
                        .header("X-User-Id", managerAdmin).header("X-User-Roles", "USER")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"userId\":\"" + managerAdmin + "\",\"role\":\"OWNER\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));
        mvc.perform(post("/api/pages/" + pageId + "/admins")
                        .header("X-User-Id", managerAdmin).header("X-User-Roles", "USER")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"userId\":\"" + editor + "\",\"role\":\"ADMIN\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));
        mvc.perform(post("/api/pages/" + pageId + "/admins")
                        .header("X-User-Id", managerAdmin).header("X-User-Roles", "USER")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"userId\":\"" + owner + "\",\"role\":\"EDITOR\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));
        mvc.perform(delete("/api/pages/" + pageId + "/admins/" + owner)
                        .header("X-User-Id", managerAdmin).header("X-User-Roles", "USER"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));
        mvc.perform(delete("/api/pages/" + pageId + "/admins/" + managerAdmin2)
                        .header("X-User-Id", managerAdmin).header("X-User-Roles", "USER"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));

        // MANAGER (ADMIN) CAN add and remove EDITOR.
        mvc.perform(post("/api/pages/" + pageId + "/admins")
                        .header("X-User-Id", managerAdmin).header("X-User-Roles", "USER")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"userId\":\"" + editor2 + "\",\"role\":\"EDITOR\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.role").value("EDITOR"));
        mvc.perform(delete("/api/pages/" + pageId + "/admins/" + editor2)
                        .header("X-User-Id", managerAdmin).header("X-User-Roles", "USER"))
                .andExpect(status().isOk());

        // EDITOR cannot add/promote/remove other admins.
        mvc.perform(post("/api/pages/" + pageId + "/admins")
                        .header("X-User-Id", editor).header("X-User-Roles", "USER")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"userId\":\"" + regular + "\",\"role\":\"EDITOR\"}"))
                .andExpect(status().isForbidden());
        mvc.perform(delete("/api/pages/" + pageId + "/admins/" + managerAdmin)
                        .header("X-User-Id", editor).header("X-User-Roles", "USER"))
                .andExpect(status().isForbidden());

        // Regular user cannot add/remove admins or submit verification.
        mvc.perform(post("/api/pages/" + pageId + "/admins")
                        .header("X-User-Id", regular).header("X-User-Roles", "USER")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"userId\":\"" + regular + "\",\"role\":\"ADMIN\"}"))
                .andExpect(status().isForbidden());
        mvc.perform(delete("/api/pages/" + pageId + "/admins/" + editor)
                        .header("X-User-Id", regular).header("X-User-Roles", "USER"))
                .andExpect(status().isForbidden());
        mvc.perform(post("/api/pages/" + pageId + "/verifications")
                        .header("X-User-Id", regular).header("X-User-Roles", "USER")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"placeId\":\"" + placeA + "\",\"evidence\":[{\"kind\":\"SPACE\",\"mediaId\":\"m1\"},{\"kind\":\"MENU\",\"mediaId\":\"m2\"}]}"))
                .andExpect(status().isForbidden());

        // Verify PostgreSQL state is completely intact: OWNER still OWNER, managerAdmin still ADMIN, regular has no row.
        assertThat(pageAdminRepository.findByPageIdAndUserId(pageId, owner))
                .isPresent().get().extracting(a -> a.getRole()).isEqualTo(AdminRole.OWNER);
        assertThat(pageAdminRepository.findByPageIdAndUserId(pageId, managerAdmin))
                .isPresent().get().extracting(a -> a.getRole()).isEqualTo(AdminRole.ADMIN);
        assertThat(pageAdminRepository.findByPageIdAndUserId(pageId, editor))
                .isPresent().get().extracting(a -> a.getRole()).isEqualTo(AdminRole.EDITOR);
        assertThat(pageAdminRepository.findByPageIdAndUserId(pageId, regular)).isEmpty();
    }

    private String createFanpage(String userId, String name) throws Exception {
        JsonNode created = json(mvc.perform(post("/api/pages")
                        .header("X-User-Id", userId).header("X-User-Roles", "USER")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"" + name + "\",\"category\":\"cafe\",\"description\":\"PB-37 test\"}"))
                .andExpect(status().isCreated())
                .andReturn());
        return created.path("data").path("id").asText();
    }

    private String submitVerification(String userId, String pageId, String placeId, String m1, String m2) throws Exception {
        JsonNode submitted = json(mvc.perform(post("/api/pages/" + pageId + "/verifications")
                        .header("X-User-Id", userId).header("X-User-Roles", "USER")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"placeId\":\"" + placeId + "\",\"evidence\":["
                                + "{\"kind\":\"SPACE\",\"mediaId\":\"" + m1 + "\"},"
                                + "{\"kind\":\"MENU\",\"mediaId\":\"" + m2 + "\"}]}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.data.status").value("PENDING"))
                .andExpect(jsonPath("$.data.evidenceComplete").value(true))
                .andReturn());
        return submitted.path("data").path("id").asText();
    }

    private JsonNode json(MvcResult result) throws Exception {
        return mapper.readTree(result.getResponse().getContentAsString());
    }
}
