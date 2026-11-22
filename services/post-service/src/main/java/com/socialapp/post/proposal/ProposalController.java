package com.socialapp.post.proposal;
import com.socialapp.common.dto.ApiResponse;
import lombok.RequiredArgsConstructor;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import java.util.List;
@RestController
@RequestMapping("/api/place-proposals")
@RequiredArgsConstructor
public class ProposalController {
    private final ProposalService service;
    @PostMapping public ResponseEntity<ApiResponse<ProposalView>> create(
            @RequestHeader(value="Idempotency-Key", required=false) String key, @RequestBody ProposalRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED).body(ApiResponse.success(service.create(request, key)));
    }
    @GetMapping("/{id}") public ApiResponse<ProposalView> get(@PathVariable String id) { return ApiResponse.success(service.get(id)); }
    @GetMapping public ApiResponse<List<ProposalView>> pending(@RequestParam(defaultValue="0") int page, @RequestParam(defaultValue="20") int size) {
        return ApiResponse.success(service.pending(page,size));
    }
}
