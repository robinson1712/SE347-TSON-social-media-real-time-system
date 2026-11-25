package com.socialapp.post.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.exception.BadRequestException;
import com.socialapp.common.exception.GlobalExceptionHandler;
import com.socialapp.common.exception.ResourceNotFoundException;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.post.client.PostAccountClient;
import com.socialapp.post.client.PostMediaClient;
import com.socialapp.post.client.PostRelationshipClient;
import com.socialapp.post.controller.CategoryController;
import com.socialapp.post.dto.AttributeResponse;
import com.socialapp.post.repository.PlaceLinkedPostRepository;
import com.socialapp.post.repository.PlaceReadRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class PlaceLinkedPostVisibilityAndAttributesUnitTest {
    private final ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
    private final PlaceLinkedPostRepository repository = mock(PlaceLinkedPostRepository.class);
    private final PostAccountClient accounts = mock(PostAccountClient.class);
    private final Instant now = Instant.parse("2026-11-24T12:00:00Z");
    private final PlaceLinkedPostService service = new PlaceLinkedPostService(
            repository, mock(PostMediaClient.class), accounts, mock(PostRelationshipClient.class),
            mapper, Clock.fixed(now, ZoneOffset.UTC));

    @BeforeEach
    void setup() {
        CurrentUserContext.setForTests("author-1", List.of("USER"));
        when(accounts.get("author-1")).thenReturn(ApiResponse.success(new PostAccountClient.Account("author-1", "ACTIVE")));
        when(repository.replay(anyString(), eq("UPDATE_POST_VISIBILITY"), anyString())).thenReturn(Optional.empty());
        when(repository.mediaUrls("post-1")).thenReturn(List.of());
        when(repository.attributes("post-1")).thenReturn(List.of());
        when(repository.interactive("place-1")).thenReturn(true);
    }

    @AfterEach
    void teardown() {
        CurrentUserContext.clearForTests();
    }

    private Map<String, Object> publishedRow(String visibility, long version) {
        var row = new LinkedHashMap<String, Object>();
        row.put("id", "post-1");
        row.put("author_id", "author-1");
        row.put("post_type", "REVIEW");
        row.put("privacy", visibility);
        row.put("place_id", "place-1");
        row.put("publish_status", "PUBLISHED");
        row.put("published_at", Timestamp.from(now.minusSeconds(60)));
        row.put("version", version);
        row.put("content", "Cà phê ngon");
        row.put("author_score", 4);
        return row;
    }

    private Map<String, Object> activePlace(String businessStatus) {
        return Map.of("id", "place-1", "record_status", "ACTIVE", "business_status", businessStatus, "primary_category_id", "cafe");
    }

    @Test
    void friendsToPublicSucceedsAndPublicToFriendsIsRejected() throws Exception {
        when(repository.findForUpdate("post-1")).thenReturn(Optional.of(publishedRow("FRIENDS", 1L)));
        when(repository.place("place-1")).thenReturn(Optional.of(activePlace("ACTIVE")));
        when(repository.updateVisibility("post-1", "PUBLIC", now)).thenReturn(2L);

        var updated = service.updateVisibility("post-1", mapper.readTree("{\"visibility\":\"PUBLIC\",\"expectedVersion\":1}"), "k-upgrade");
        assertThat(updated.path("visibility").asText()).isEqualTo("PUBLIC");
        assertThat(updated.path("version").asLong()).isEqualTo(2L);
        verify(repository).updateVisibility("post-1", "PUBLIC", now);
        verify(repository).remember(eq("author-1"), eq("UPDATE_POST_VISIBILITY"), eq("k-upgrade"), anyString(), eq(200), anyString());

        when(repository.findForUpdate("post-1")).thenReturn(Optional.of(publishedRow("PUBLIC", 2L)));
        assertThatThrownBy(() -> service.updateVisibility("post-1",
                mapper.readTree("{\"visibility\":\"FRIENDS\",\"expectedVersion\":2}"), "k-downgrade"))
                .isInstanceOfSatisfying(PostPayloadFailure.class, failure -> {
                    assertThat(failure.status()).isEqualTo(409);
                    assertThat(failure.code()).isEqualTo("VISIBILITY_DOWNGRADE_NOT_ALLOWED");
                });
        verify(repository, never()).updateVisibility(eq("post-1"), eq("FRIENDS"), any());
    }

    @Test
    void nonOwnerVersionConflictAndClosedPlaceAreRejectedWithoutMutation() throws Exception {
        when(repository.findForUpdate("post-1")).thenReturn(Optional.of(publishedRow("FRIENDS", 2L)));
        when(repository.place("place-1")).thenReturn(Optional.of(activePlace("ACTIVE")));

        assertThatThrownBy(() -> service.updateVisibility("post-1",
                mapper.readTree("{\"visibility\":\"PUBLIC\",\"expectedVersion\":1}"), "k-stale"))
                .isInstanceOfSatisfying(PostPayloadFailure.class, failure -> {
                    assertThat(failure.status()).isEqualTo(409);
                    assertThat(failure.code()).isEqualTo("CONCURRENT_MODIFICATION");
                    assertThat(failure.details()).containsEntry("currentVersion", 2L);
                });

        when(repository.place("place-1")).thenReturn(Optional.of(activePlace("PERMANENTLY_CLOSED")));
        assertThatThrownBy(() -> service.updateVisibility("post-1",
                mapper.readTree("{\"visibility\":\"PUBLIC\",\"expectedVersion\":2}"), "k-closed"))
                .isInstanceOfSatisfying(PostPayloadFailure.class, failure -> {
                    assertThat(failure.status()).isEqualTo(409);
                    assertThat(failure.code()).isEqualTo("PLACE_CLOSED");
                    assertThat(failure.details()).containsEntry("businessStatus", "PERMANENTLY_CLOSED");
                });

        CurrentUserContext.setForTests("stranger", List.of("USER"));
        when(accounts.get("stranger")).thenReturn(ApiResponse.success(new PostAccountClient.Account("stranger", "ACTIVE")));
        assertThatThrownBy(() -> service.updateVisibility("post-1",
                mapper.readTree("{\"visibility\":\"PUBLIC\",\"expectedVersion\":2}"), "k-other"))
                .isInstanceOfSatisfying(PostPayloadFailure.class, failure -> {
                    assertThat(failure.status()).isEqualTo(403);
                    assertThat(failure.code()).isEqualTo("PERMISSION_DENIED");
                });
        verify(repository, never()).updateVisibility(anyString(), anyString(), any());
        verify(repository, never()).remember(anyString(), anyString(), anyString(), anyString(), anyInt(), anyString());
    }

    @Test
    void categoryAttributesControllerReturnsCatalogAndRejectsMissingOrBlankCategory() throws Exception {
        var readRepo = mock(PlaceReadRepository.class);
        var queryService = new PlaceQueryService(readRepo);
        when(readRepo.categoryExists("cafe")).thenReturn(true);
        when(readRepo.attributesByCategory("cafe")).thenReturn(List.of(
                new AttributeResponse("drink-quality", "Chất lượng đồ uống"),
                new AttributeResponse("quiet-space", "Không gian yên tĩnh"),
                new AttributeResponse("service-quality", "Chất lượng phục vụ"),
                new AttributeResponse("study-work-friendly", "Phù hợp học tập/làm việc")));
        when(readRepo.categoryExists("unknown")).thenReturn(false);

        var mvc = MockMvcBuilders.standaloneSetup(new CategoryController(queryService))
                .setControllerAdvice(new GlobalExceptionHandler()).build();
        mvc.perform(get("/api/categories/cafe/attributes")).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.length()").value(4))
                .andExpect(jsonPath("$.data[0].id").value("drink-quality"))
                .andExpect(jsonPath("$.data[0].name").value("Chất lượng đồ uống"));
        mvc.perform(get("/api/categories/unknown/attributes")).andExpect(status().isNotFound());
        assertThatThrownBy(() -> queryService.attributesByCategory("  ")).isInstanceOf(BadRequestException.class);
        assertThatThrownBy(() -> queryService.attributesByCategory("unknown")).isInstanceOf(ResourceNotFoundException.class);
    }
}
