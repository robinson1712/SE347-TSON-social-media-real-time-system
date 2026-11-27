package com.socialapp.chat.controller;

import com.socialapp.chat.dto.SendChatRequest;
import com.socialapp.chat.service.ChatRequestService;
import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.exception.BadRequestException;
import com.socialapp.common.exception.UnauthorizedException;
import com.socialapp.common.security.CurrentUserContext;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/** PB-34: chat requests. The acting user always comes from the gateway, never from the body. */
@RestController
@RequestMapping("/api/chat/requests")
public class ChatRequestController {

    private final ChatRequestService chatRequests;

    public ChatRequestController(ChatRequestService chatRequests) {
        this.chatRequests = chatRequests;
    }

    /** 201 when a new request was stored, 200 when the same PENDING request already existed. */
    @PostMapping
    public ResponseEntity<ApiResponse<ChatRequestService.View>> send(@RequestBody SendChatRequest body) {
        if (body == null) {
            throw new BadRequestException("recipientId is required");
        }
        var result = chatRequests.send(currentUser(), body.recipientId(), body.fanpageId());
        return ResponseEntity.status(result.created() ? HttpStatus.CREATED : HttpStatus.OK)
                .body(ApiResponse.success(result.request()));
    }

    /** PENDING requests addressed to the caller ({@code box=incoming}) or sent by the caller ({@code box=outgoing}). */
    @GetMapping
    public ApiResponse<List<ChatRequestService.View>> list(@RequestParam(defaultValue = "incoming") String box) {
        String userId = currentUser();
        return switch (box) {
            case "incoming" -> ApiResponse.success(chatRequests.incoming(userId));
            case "outgoing" -> ApiResponse.success(chatRequests.outgoing(userId));
            default -> throw new BadRequestException("box must be incoming or outgoing");
        };
    }

    @GetMapping("/{id}")
    public ApiResponse<ChatRequestService.View> get(@PathVariable String id) {
        return ApiResponse.success(chatRequests.get(id, currentUser()));
    }

    @PostMapping("/{id}/accept")
    public ApiResponse<ChatRequestService.View> accept(@PathVariable String id) {
        return ApiResponse.success("Chat request accepted", chatRequests.accept(id, currentUser()));
    }

    private static String currentUser() {
        String userId = CurrentUserContext.getUserId();
        if (userId == null || userId.isBlank()) {
            throw new UnauthorizedException("Authentication required");
        }
        return userId;
    }

    @PostMapping("/{id}/reject")
    public ApiResponse<ChatRequestService.View> reject(@PathVariable String id) {
        return ApiResponse.success("Chat request rejected", chatRequests.reject(id, currentUser()));
    }
}
