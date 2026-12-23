package com.socialapp.fanpage.controller;

import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.dto.PageResponse;
import com.socialapp.fanpage.dto.AddAdminRequest;
import com.socialapp.fanpage.dto.CreateFanpageRequest;
import com.socialapp.fanpage.dto.UpdateFanpageRequest;
import com.socialapp.fanpage.entity.Fanpage;
import com.socialapp.fanpage.entity.PageAdmin;
import com.socialapp.fanpage.entity.PageFollower;
import com.socialapp.fanpage.service.FanpageService;
import com.socialapp.fanpage.verification.OfficialPlaceFanpageRepository;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.data.web.PageableDefault;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/pages")
@RequiredArgsConstructor
public class FanpageController {

    private final FanpageService fanpageService;
    private final OfficialPlaceFanpageRepository officials;

    /** Exposes verified/officialPlaceId so clients can tell an Official Fanpage without extra calls. */
    private <T extends Iterable<Fanpage>> T withOfficial(T pages) {
        Map<String, Fanpage> byId = new HashMap<>();
        pages.forEach(p -> byId.put(p.getId(), p));
        if (!byId.isEmpty()) {
            officials.findByFanpageIdIn(byId.keySet()).forEach(o -> {
                Fanpage p = byId.get(o.getFanpageId());
                p.setVerified(true);
                p.setOfficialPlaceId(o.getPlaceId());
            });
        }
        return pages;
    }

    private Fanpage withOfficial(Fanpage page) {
        withOfficial(List.of(page));
        return page;
    }

    @PostMapping
    public ResponseEntity<ApiResponse<Fanpage>> create(@Valid @RequestBody CreateFanpageRequest request) {
        Fanpage page = fanpageService.createPage(request);
        return ResponseEntity.status(HttpStatus.CREATED).body(ApiResponse.success("Fanpage created", page));
    }

    private static final int MAX_PUBLIC_PAGE_SIZE = 100;

    @GetMapping("/{id}")
    public ResponseEntity<ApiResponse<Fanpage>> getById(@PathVariable String id) {
        return ResponseEntity.ok(ApiResponse.success(withOfficial(fanpageService.getPage(id))));
    }

    @PatchMapping("/{id}")
    public ResponseEntity<ApiResponse<Fanpage>> update(
            @PathVariable String id,
            @Valid @RequestBody UpdateFanpageRequest request) {
        return ResponseEntity.ok(ApiResponse.success("Fanpage updated", withOfficial(fanpageService.updatePage(id, request))));
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<ApiResponse<Void>> delete(@PathVariable String id) {
        fanpageService.deletePage(id);
        return ResponseEntity.ok(ApiResponse.success("Fanpage deleted", null));
    }

    @GetMapping
    public ResponseEntity<ApiResponse<PageResponse<Fanpage>>> list(
            @RequestParam(required = false) String name,
            @PageableDefault(size = 20) Pageable pageable) {
        return ResponseEntity.ok(ApiResponse.success(PageResponse.from(withOfficial(fanpageService.listPages(name, capPageable(pageable))))));
    }

    @PostMapping("/{id}/follow")
    public ResponseEntity<ApiResponse<PageFollower>> follow(@PathVariable String id) {
        return ResponseEntity.status(HttpStatus.CREATED).body(ApiResponse.success("Now following page", fanpageService.follow(id)));
    }

    @DeleteMapping("/{id}/follow")
    public ResponseEntity<ApiResponse<Void>> unfollow(@PathVariable String id) {
        fanpageService.unfollow(id);
        return ResponseEntity.ok(ApiResponse.success("Unfollowed page", null));
    }

    @GetMapping("/{id}/admins")
    public ResponseEntity<ApiResponse<java.util.List<PageAdmin>>> admins(@PathVariable String id) {
        return ResponseEntity.ok(ApiResponse.success(fanpageService.listAdmins(id)));
    }

    @PostMapping("/{id}/admins")
    public ResponseEntity<ApiResponse<PageAdmin>> addAdmin(@PathVariable String id, @Valid @RequestBody AddAdminRequest request) {
        return ResponseEntity.ok(ApiResponse.success("Admin added", fanpageService.addOrUpdateAdmin(id, request)));
    }

    @DeleteMapping("/{id}/admins/{userId}")
    public ResponseEntity<ApiResponse<Void>> removeAdmin(@PathVariable String id, @PathVariable String userId) {
        fanpageService.removeAdmin(id, userId);
        return ResponseEntity.ok(ApiResponse.success("Admin removed", null));
    }

    @GetMapping("/{id}/followers")
    public ResponseEntity<ApiResponse<PageResponse<PageFollower>>> followers(
            @PathVariable String id,
            @PageableDefault(size = 20) Pageable pageable) {
        return ResponseEntity.ok(ApiResponse.success(PageResponse.from(fanpageService.listFollowers(id, capPageable(pageable)))));
    }

    @GetMapping("/me/managed")
    public ResponseEntity<ApiResponse<PageResponse<Fanpage>>> myManagedPages(@PageableDefault(size = 20) Pageable pageable) {
        return ResponseEntity.ok(ApiResponse.success(PageResponse.from(withOfficial(fanpageService.myManagedPages(capPageable(pageable))))));
    }

    @GetMapping("/me/followed")
    public ResponseEntity<ApiResponse<PageResponse<Fanpage>>> myFollowedPages(@PageableDefault(size = 20) Pageable pageable) {
        return ResponseEntity.ok(ApiResponse.success(PageResponse.from(withOfficial(fanpageService.myFollowedPages(capPageable(pageable))))));
    }

    private static Pageable capPageable(Pageable pageable) {
        if (pageable == null || pageable.isUnpaged()) {
            return PageRequest.of(0, 20);
        }
        int page = Math.max(0, pageable.getPageNumber());
        int size = Math.min(MAX_PUBLIC_PAGE_SIZE, Math.max(1, pageable.getPageSize()));
        return PageRequest.of(page, size, pageable.getSort());
    }
}
