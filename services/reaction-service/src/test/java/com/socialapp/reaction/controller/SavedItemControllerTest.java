package com.socialapp.reaction.controller;

import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.dto.ContentAccessResponse;
import com.socialapp.common.enums.TargetType;
import com.socialapp.common.exception.GlobalExceptionHandler;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.reaction.client.CommentAccessClient;
import com.socialapp.reaction.client.PostAccessClient;
import com.socialapp.reaction.entity.SavedItem;
import com.socialapp.reaction.repository.SavedItemRepository;
import com.socialapp.reaction.service.ReactionTargetAccessService;
import com.socialapp.reaction.service.SavedItemService;
import feign.FeignException;
import feign.Request;
import feign.RetryableException;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.SliceImpl;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicInteger;

import static org.hamcrest.Matchers.hasSize;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * HTTP-level MockMvc verification of SavedItemController + SavedItemService + ReactionTargetAccessService
 * for PB-66 AC1–AC5 (including batch visibility checks, chunked pagination, and 503 outage propagation).
 */
@ExtendWith(MockitoExtension.class)
class SavedItemControllerTest {

    @Mock
    private SavedItemRepository savedItemRepository;
    @Mock
    private PostAccessClient postAccessClient;
    @Mock
    private CommentAccessClient commentAccessClient;

    private final List<SavedItem> store = new ArrayList<>();
    private final AtomicInteger seq = new AtomicInteger();
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        store.clear();
        lenient().when(savedItemRepository.findByTargetTypeAndTargetIdAndUserId(any(), anyString(), anyString()))
                .thenAnswer(inv -> {
                    TargetType type = inv.getArgument(0);
                    String targetId = inv.getArgument(1);
                    String userId = inv.getArgument(2);
                    return store.stream()
                            .filter(item -> item.getTargetType() == type
                                    && targetId.equals(item.getTargetId())
                                    && userId.equals(item.getUserId()))
                            .findFirst();
                });
        lenient().when(savedItemRepository.save(any(SavedItem.class))).thenAnswer(inv -> {
            SavedItem item = inv.getArgument(0);
            if (item.getCreatedAt() == null) {
                item.setCreatedAt(Instant.parse("2026-11-26T10:00:00Z").plusSeconds(seq.incrementAndGet()));
            }
            store.removeIf(existing -> existing.getId().equals(item.getId()));
            store.add(item);
            return item;
        });
        lenient().doAnswer(inv -> {
            TargetType type = inv.getArgument(0);
            String targetId = inv.getArgument(1);
            String userId = inv.getArgument(2);
            store.removeIf(item -> item.getTargetType() == type
                    && targetId.equals(item.getTargetId())
                    && userId.equals(item.getUserId()));
            return null;
        }).when(savedItemRepository).deleteByTargetTypeAndTargetIdAndUserId(any(), anyString(), anyString());
        lenient().when(savedItemRepository.findByUserIdOrderByCreatedAtDescIdDesc(anyString(), any(Pageable.class)))
                .thenAnswer(inv -> {
                    String userId = inv.getArgument(0);
                    Pageable chunkRequest = inv.getArgument(1);
                    List<SavedItem> sorted = store.stream()
                            .filter(item -> userId.equals(item.getUserId()))
                            .sorted(Comparator.comparing(SavedItem::getCreatedAt)
                                    .thenComparing(SavedItem::getId)
                                    .reversed())
                            .toList();
                    int start = (int) Math.min(chunkRequest.getOffset(), sorted.size());
                    int end = Math.min(start + chunkRequest.getPageSize(), sorted.size());
                    return new SliceImpl<>(sorted.subList(start, end), chunkRequest, end < sorted.size());
                });
        // Default batch stub mirrors postAccessClient.check(id, viewerId) so per-post ACL setups stay in sync.
        lenient().when(postAccessClient.getVisibleBatch(anyString(), anyString())).thenAnswer(inv -> {
            String idsCsv = inv.getArgument(0);
            String viewerId = inv.getArgument(1);
            List<PostAccessClient.VisiblePostSummary> visible = Arrays.stream(idsCsv.split(","))
                    .map(String::trim)
                    .filter(id -> !id.isEmpty())
                    .filter(id -> {
                        ContentAccessResponse access = postAccessClient.check(id, viewerId);
                        return access != null && access.exists() && access.accessible();
                    })
                    .map(PostAccessClient.VisiblePostSummary::new)
                    .toList();
            return ApiResponse.success(visible);
        });

        ReactionTargetAccessService accessService = new ReactionTargetAccessService(postAccessClient, commentAccessClient);
        SavedItemService savedItemService = new SavedItemService(savedItemRepository, accessService);
        mockMvc = MockMvcBuilders.standaloneSetup(new SavedItemController(savedItemService))
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();
    }

    @AfterEach
    void clearUser() {
        CurrentUserContext.clearForTests();
    }

    @Test
    void ac1AndAc2_saveListAndIdempotentRepeatSaveAndUnsave() throws Exception {
        CurrentUserContext.setForTests("user-a", List.of("USER"));
        when(postAccessClient.check("post-public", "user-a"))
                .thenReturn(new ContentAccessResponse(true, true, "author-b"));

        String payload = """
                {"targetType":"POST","targetId":"post-public"}
                """;

        // Save via POST and repeat via PUT -> single stored item, isolated to user-a.
        mockMvc.perform(post("/api/saved").contentType(MediaType.APPLICATION_JSON).content(payload))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true))
                .andExpect(jsonPath("$.data.targetId").value("post-public"))
                .andExpect(jsonPath("$.data.userId").value("user-a"))
                .andExpect(jsonPath("$.data.targetOwnerId").value("author-b"));

        mockMvc.perform(put("/api/saved").contentType(MediaType.APPLICATION_JSON).content(payload))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true))
                .andExpect(jsonPath("$.data.targetId").value("post-public"));

        // Both GET /api/saved and GET /api/saved/mine return exactly 1 item for user-a.
        mockMvc.perform(get("/api/saved/mine"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content", hasSize(1)))
                .andExpect(jsonPath("$.data.totalElements").value(1))
                .andExpect(jsonPath("$.data.content[0].targetId").value("post-public"));

        mockMvc.perform(get("/api/saved"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content", hasSize(1)))
                .andExpect(jsonPath("$.data.totalElements").value(1));

        // Another user does not see user-a's saved list.
        CurrentUserContext.setForTests("user-c", List.of("USER"));
        mockMvc.perform(get("/api/saved/mine"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content", hasSize(0)))
                .andExpect(jsonPath("$.data.totalElements").value(0));

        // Unsave twice -> idempotent 200 OK both times, item disappears.
        CurrentUserContext.setForTests("user-a", List.of("USER"));
        mockMvc.perform(delete("/api/saved").param("targetType", "POST").param("targetId", "post-public"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true));
        mockMvc.perform(delete("/api/saved").param("targetType", "POST").param("targetId", "post-public"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true));

        mockMvc.perform(get("/api/saved/me").param("targetType", "POST").param("targetId", "post-public"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true))
                .andExpect(jsonPath("$.data").doesNotExist());
        mockMvc.perform(get("/api/saved/mine"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content", hasSize(0)))
                .andExpect(jsonPath("$.data.totalElements").value(0));
    }

    @Test
    void ac3_readablePostAtClosedPlaceRemainsSaveableWhileStrangerOnClosedFriendsPostIsDenied() throws Exception {
        CurrentUserContext.setForTests("user-a", List.of("USER"));
        when(postAccessClient.check("closed-public", "user-a"))
                .thenReturn(new ContentAccessResponse(true, true, "author-b", true, false));
        mockMvc.perform(post("/api/saved").contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"targetType":"POST","targetId":"closed-public"}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.targetId").value("closed-public"));

        CurrentUserContext.setForTests("stranger", List.of("USER"));
        when(postAccessClient.check("closed-friends", "stranger"))
                .thenReturn(new ContentAccessResponse(true, false, null, true, false));
        mockMvc.perform(post("/api/saved").contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"targetType":"POST","targetId":"closed-friends"}
                                """))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));
    }

    @Test
    void ac3_strangerCannotSaveOrInspectUnauthorizedDeletedBlockedOrAnonymousOnlyPosts() throws Exception {
        CurrentUserContext.setForTests("stranger", List.of("USER"));
        when(postAccessClient.check("share-friends", "stranger"))
                .thenReturn(new ContentAccessResponse(true, false, null, false, false));
        when(postAccessClient.check("review-friends-anon", "stranger"))
                .thenReturn(new ContentAccessResponse(true, false, null, false, true));
        when(postAccessClient.check("deleted-review", "stranger"))
                .thenReturn(new ContentAccessResponse(false, false, null, false, false));
        when(postAccessClient.check("closed-friends", "stranger"))
                .thenReturn(new ContentAccessResponse(true, false, null, true, false));

        mockMvc.perform(post("/api/saved").contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"targetType":"POST","targetId":"share-friends"}
                                """))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));

        mockMvc.perform(put("/api/saved").contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"targetType":"POST","targetId":"review-friends-anon"}
                                """))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));

        mockMvc.perform(post("/api/saved").contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"targetType":"POST","targetId":"deleted-review"}
                                """))
                .andExpect(status().isNotFound());

        mockMvc.perform(put("/api/saved").contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"targetType":"POST","targetId":"closed-friends"}
                                """))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));

        mockMvc.perform(get("/api/saved/me").param("targetType", "POST").param("targetId", "share-friends"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));

        mockMvc.perform(get("/api/saved/mine"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content", hasSize(0)));
    }

    @Test
    void ac4_revokingFriendshipOrDeletingPostRemovesItFromSavedListAndGetMine() throws Exception {
        CurrentUserContext.setForTests("user-a", List.of("USER"));
        when(postAccessClient.check("share-friends-b", "user-a"))
                .thenReturn(new ContentAccessResponse(true, true, "author-b"));
        when(postAccessClient.check("public-post-c", "user-a"))
                .thenReturn(new ContentAccessResponse(true, true, "author-c"));

        // While still Friends, A saves B's SHARE FRIENDS and C's PUBLIC post.
        mockMvc.perform(put("/api/saved").contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"targetType":"POST","targetId":"share-friends-b"}
                                """))
                .andExpect(status().isOk());
        mockMvc.perform(put("/api/saved").contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"targetType":"POST","targetId":"public-post-c"}
                                """))
                .andExpect(status().isOk());

        mockMvc.perform(get("/api/saved/mine"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content", hasSize(2)))
                .andExpect(jsonPath("$.data.totalElements").value(2));

        // Friendship is removed -> post-service now denies read access to share-friends-b.
        when(postAccessClient.check("share-friends-b", "user-a"))
                .thenReturn(new ContentAccessResponse(true, false, null));

        // Saved list omits share-friends-b completely (no metadata or count leak) and keeps public-post-c.
        mockMvc.perform(get("/api/saved/mine"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content", hasSize(1)))
                .andExpect(jsonPath("$.data.totalElements").value(1))
                .andExpect(jsonPath("$.data.content[0].targetId").value("public-post-c"));

        // Direct lookup via /api/saved/me is also refused with 403 PERMISSION_DENIED.
        mockMvc.perform(get("/api/saved/me").param("targetType", "POST").param("targetId", "share-friends-b"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));
    }

    @Test
    void listMine_100PlusSavedPostsPage0Size20_usesSingleBatchCallAndSingleDbChunk() throws Exception {
        CurrentUserContext.setForTests("user-heavy", List.of("USER"));
        Instant base = Instant.parse("2026-11-26T12:00:00Z");
        for (int i = 1; i <= 110; i++) {
            store.add(SavedItem.builder()
                    .id(String.format("saved-%03d", i))
                    .targetType(TargetType.POST)
                    .targetId(String.format("post-%03d", i))
                    .targetOwnerId("author-1")
                    .userId("user-heavy")
                    .createdAt(base.plusSeconds(i))
                    .build());
        }
        when(postAccessClient.getVisibleBatch(anyString(), eq("user-heavy"))).thenAnswer(inv -> {
            String idsCsv = inv.getArgument(0);
            List<PostAccessClient.VisiblePostSummary> visible = Arrays.stream(idsCsv.split(","))
                    .map(String::trim)
                    .filter(id -> !id.isEmpty())
                    .map(PostAccessClient.VisiblePostSummary::new)
                    .toList();
            return ApiResponse.success(visible);
        });
        clearInvocations(savedItemRepository, postAccessClient);

        mockMvc.perform(get("/api/saved/mine").param("page", "0").param("size", "20"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true))
                .andExpect(jsonPath("$.data.content", hasSize(20)))
                .andExpect(jsonPath("$.data.content[0].targetId").value("post-110"))
                .andExpect(jsonPath("$.data.content[19].targetId").value("post-091"))
                .andExpect(jsonPath("$.data.last").value(false))
                .andExpect(jsonPath("$.data.totalElements").value(21))
                .andExpect(jsonPath("$.data.totalPages").value(2));

        verify(savedItemRepository, times(1)).findByUserIdOrderByCreatedAtDescIdDesc(eq("user-heavy"), any(Pageable.class));
        verify(postAccessClient, times(1)).getVisibleBatch(anyString(), eq("user-heavy"));
        verify(postAccessClient, never()).check(anyString(), anyString());
    }

    @Test
    void listMine_whenPostServiceTimesOutOrReturns5xx_returnsHttp503InsteadOfEmpty200() throws Exception {
        CurrentUserContext.setForTests("user-a", List.of("USER"));
        store.add(SavedItem.builder()
                .id("saved-1")
                .targetType(TargetType.POST)
                .targetId("post-1")
                .targetOwnerId("author-b")
                .userId("user-a")
                .createdAt(Instant.parse("2026-11-26T12:00:00Z"))
                .build());
        Request req = Request.create(
                Request.HttpMethod.GET, "/internal/posts/batch", Map.of(), null, StandardCharsets.UTF_8, null);

        when(postAccessClient.getVisibleBatch(anyString(), eq("user-a")))
                .thenThrow(new RetryableException(-1, "Read timed out", Request.HttpMethod.GET, (Long) null, req));
        mockMvc.perform(get("/api/saved/mine"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.success").value(false));

        when(postAccessClient.getVisibleBatch(anyString(), eq("user-a")))
                .thenThrow(new FeignException.InternalServerError("500", req, null, Map.of()));
        mockMvc.perform(get("/api/saved"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.success").value(false));

        when(postAccessClient.getVisibleBatch(anyString(), eq("user-a")))
                .thenThrow(new FeignException.ServiceUnavailable("503", req, null, Map.of()));
        mockMvc.perform(get("/api/saved/mine"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.success").value(false));
    }

    @Test
    void unauthenticatedRequestsAreRejectedWith401() throws Exception {
        mockMvc.perform(get("/api/saved/mine"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(post("/api/saved").contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"targetType":"POST","targetId":"post-1"}
                                """))
                .andExpect(status().isUnauthorized());
    }
}
