package com.socialapp.post.proposal;
import com.socialapp.common.dto.ApiResponse;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.json.JsonReadFeature;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import java.util.List;
@RestController
@RequestMapping("/api/place-proposals")
@RequiredArgsConstructor
public class ProposalController {
    private final ProposalService service;
    private final ObjectMapper mapper;

    @PostMapping public ResponseEntity<ApiResponse<ProposalView>> create(
            @RequestHeader(value="Idempotency-Key", required=false) String key, @RequestBody String body) {
        final ProposalRequest request;
        try {
            // Let coordinate validation return 422 for non-finite numbers on this route.
            request = mapper.readerFor(ProposalRequest.class)
                    .with(JsonReadFeature.ALLOW_NON_NUMERIC_NUMBERS.mappedFeature())
                    .with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS).readValue(body);
        } catch (JsonProcessingException ex) {
            throw new ProposalFailure(HttpStatus.BAD_REQUEST, "INVALID_REQUEST", "JSON không hợp lệ");
        }
        return ResponseEntity.status(HttpStatus.CREATED).body(ApiResponse.success(service.create(request, key)));
    }

    @PostMapping("/{id}/decision")
    public ApiResponse<ProposalView> decide(@PathVariable String id,
            @RequestHeader(value="Idempotency-Key", required=false) String key,
            @RequestBody ProposalRequest.Decision request) {
        return ApiResponse.success(service.decide(id, request, key));
    }
    @GetMapping("/mine") public ApiResponse<List<ProposalView>> minePending(
            @RequestParam(defaultValue="0") int page, @RequestParam(defaultValue="20") int size) {
        return ApiResponse.success(service.minePending(page, size));
    }
    @GetMapping("/me") public ApiResponse<List<ProposalView>> mine(
            @RequestParam(required=false) String status,
            @RequestParam(defaultValue="0") int page,
            @RequestParam(defaultValue="20") int size) {
        return ApiResponse.success(service.mine(status, page, size));
    }
    @GetMapping("/{id}") public ApiResponse<ProposalView> get(@PathVariable String id) { return ApiResponse.success(service.get(id)); }
    @GetMapping public ApiResponse<List<ProposalView>> pending(@RequestParam(defaultValue="0") int page, @RequestParam(defaultValue="20") int size) {
        return ApiResponse.success(service.pending(page,size));
    }
}
