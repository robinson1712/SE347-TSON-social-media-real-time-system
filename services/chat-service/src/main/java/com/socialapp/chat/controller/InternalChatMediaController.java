package com.socialapp.chat.controller;

import com.socialapp.chat.service.ChatService;
import io.swagger.v3.oas.annotations.Hidden;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

/**
 * Private service-to-service authorization API used by media-service to gate private CHAT media.
 * Intentionally outside /api/** so the public gateway does not route external traffic here.
 */
@Hidden
@RestController
@RequestMapping("/internal/chat")
@RequiredArgsConstructor
public class InternalChatMediaController {

    private final ChatService chatService;

    @GetMapping("/media-access")
    public Map<String, Boolean> mediaAccess(
            @RequestParam String mediaId,
            @RequestParam String viewerId) {
        return Map.of("allowed", chatService.canViewMedia(mediaId, viewerId));
    }
}
