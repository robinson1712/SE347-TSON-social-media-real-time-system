package com.socialapp.post.stats;

import com.socialapp.common.dto.ApiResponse;
import lombok.RequiredArgsConstructor;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.time.Instant;

/** PB-49: Admin-only Place/proposal/post totals ({@code 401}/{@code 403} for everyone else). */
@RestController
@RequestMapping("/api/posts/admin/stats")
@RequiredArgsConstructor
public class AdminContentStatsController {

    private final AdminContentStatsService stats;

    @GetMapping
    public ResponseEntity<ApiResponse<AdminContentStatsService.ContentStats>> get(
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) Instant from,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) Instant to,
            @RequestParam(required = false) String categoryId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore().cachePrivate())
                .body(ApiResponse.success(stats.stats(from, to, categoryId, Instant.now())));
    }
}
