package com.socialapp.media.controller;

import com.socialapp.common.dto.ApiResponse;
import com.socialapp.media.dto.MediaFileResponse;
import com.socialapp.media.service.MediaService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Private service network only; the public Gateway has no /internal route. */
@RestController
@RequestMapping("/internal/media")
@RequiredArgsConstructor
public class InternalMediaController {

    private final MediaService mediaService;

    @GetMapping("/{id}")
    public ResponseEntity<ApiResponse<MediaFileResponse>> getById(@PathVariable String id) {
        return ResponseEntity.ok(ApiResponse.success(mediaService.getInternal(id)));
    }

    @GetMapping("/by-url")
    public ResponseEntity<ApiResponse<MediaFileResponse>> getByUrl(@RequestParam String url) {
        return ResponseEntity.ok(ApiResponse.success(mediaService.findInternalByUrl(url)));
    }
}
