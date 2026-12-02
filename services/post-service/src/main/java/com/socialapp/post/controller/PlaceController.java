package com.socialapp.post.controller;

import com.socialapp.common.dto.ApiResponse;
import com.socialapp.common.dto.PageResponse;
import com.socialapp.common.exception.BadRequestException;
import com.socialapp.post.dto.PlaceAttributesResponse;
import com.socialapp.post.dto.PlaceResponse;
import com.socialapp.post.dto.PlaceRatingResponse;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.post.service.PostService;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import com.socialapp.post.dto.PlacePatchRequest;
import com.socialapp.post.service.PlaceQueryService;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.core.JsonProcessingException;
import lombok.RequiredArgsConstructor;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

import com.socialapp.post.dto.PlaceFilter;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;

@RestController
@RequestMapping("/api/places")
@RequiredArgsConstructor
public class PlaceController {
    private final PlaceQueryService places;
    private final PostService posts;
    private final ObjectMapper objectMapper;

    @GetMapping
    public ApiResponse<PageResponse<PlaceResponse>> listPlaces(@RequestParam MultiValueMap<String, String> params) {
        Set<String> supported = Set.of("q", "categoryId", "page", "size", "minRating", "attributeIds", "amenityIds",
                "minPriceLevel", "maxPriceLevel", "areaId");
        if (!supported.containsAll(params.keySet())) throw new BadRequestException("Unsupported Place filter");
        for (String single : new String[]{"q", "categoryId", "page", "size", "minRating",
                "minPriceLevel", "maxPriceLevel", "areaId"}) {
            if (params.getOrDefault(single, List.of()).size() > 1) {
                throw new BadRequestException("Duplicate Place parameter: " + single);
            }
        }
        var filter = new PlaceFilter(params.getFirst("categoryId"), ratingParam(params),
                listParam(params, "attributeIds"), listParam(params, "amenityIds"),
                optionalIntegerParam(params, "minPriceLevel"), optionalIntegerParam(params, "maxPriceLevel"),
                params.getFirst("areaId"));
        return ApiResponse.success(places.search(params.getFirst("q"), filter,
                integerParam(params, "page", 0), integerParam(params, "size", 20)));
    }

    private static Double ratingParam(MultiValueMap<String, String> params) {
        if (!params.containsKey("minRating")) return null;
        try {
            return Double.parseDouble(params.getFirst("minRating"));
        } catch (NumberFormatException | NullPointerException ex) {
            throw new BadRequestException("Invalid minRating");
        }
    }

    /** Accepts both repeated parameters (?ids=a&ids=b) and comma separated values (?ids=a,b). */
    private static List<String> listParam(MultiValueMap<String, String> params, String name) {
        List<String> values = new ArrayList<>();
        for (String raw : params.getOrDefault(name, List.of())) {
            if (raw == null) throw new BadRequestException("Invalid " + name);
            for (String value : raw.split(",", -1)) values.add(value.strip());
        }
        return values;
    }

    private static Integer optionalIntegerParam(MultiValueMap<String, String> params, String name) {
        if (!params.containsKey(name)) return null;
        try {
            return Integer.parseInt(params.getFirst(name));
        } catch (NumberFormatException | NullPointerException ex) {
            throw new BadRequestException("Invalid " + name);
        }
    }

    private static int integerParam(MultiValueMap<String, String> params, String name, int fallback) {
        if (!params.containsKey(name)) return fallback;
        try {
            return Integer.parseInt(params.getFirst(name));
        } catch (NumberFormatException ex) {
            throw new BadRequestException("Invalid " + name);
        }
    }

    /** PB-67: the declared areas offered as a filter; the catalog is the single source for the UI. */
    @GetMapping("/areas")
    public ApiResponse<List<com.socialapp.post.dto.AreaResponse>> listAreas() {
        return ApiResponse.success(places.areas());
    }

    @GetMapping("/{id}")
    public ApiResponse<PlaceResponse> getPlace(@PathVariable String id) {
        return ApiResponse.success(places.getPlace(id));
    }

    @GetMapping("/{id}/posts")
    public ResponseEntity<ApiResponse<PageResponse<Map<String, Object>>>> getPlacePosts(@PathVariable String id,
            @RequestParam(defaultValue = "0") int page, @RequestParam(defaultValue = "20") int size,
            @RequestParam(required = false) String postType,
            @RequestParam(required = false) String actingFanpageId,
            @RequestHeader(name = "X-Fanpage-Id", required = false) String fanpageHeader) {
        if (page < 0 || size < 1 || size > 100) throw new BadRequestException("Invalid Place pagination");
        if (postType != null && !Set.of("REVIEW", "SHARE").contains(postType)) {
            throw new BadRequestException("Invalid Place post type");
        }
        String fanpage = actingFanpage(actingFanpageId, fanpageHeader);
        PlaceResponse place = places.getPlace(id);
        boolean interactive = "ACTIVE".equals(place.businessStatus())
                || "TEMPORARILY_CLOSED".equals(place.businessStatus());
        var paging = PageRequest.of(page, size, Sort.by(Sort.Order.desc("publishedAt"), Sort.Order.desc("id")));
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore().cachePrivate())
                .body(ApiResponse.success(PageResponse.from(posts.getPublishedPlacePostProjections(
                        id, CurrentUserContext.getUserId(), postType, interactive, paging, fanpage))));
    }

    /** The Fanpage context comes from the query or the header; both must agree when both are sent. */
    private static String actingFanpage(String query, String header) {
        String fromQuery = query == null || query.isBlank() ? null : query.trim();
        String fromHeader = header == null || header.isBlank() ? null : header.trim();
        if (fromQuery != null && fromHeader != null && !fromQuery.equals(fromHeader)) {
            throw new BadRequestException("Conflicting actingFanpageId and X-Fanpage-Id");
        }
        return fromQuery != null ? fromQuery : fromHeader;
    }

    @GetMapping("/{id}/rating")
    public ApiResponse<PlaceRatingResponse> getPlaceRating(@PathVariable String id) {
        return ApiResponse.success(places.rating(id));
    }

    @GetMapping("/{id}/attributes")
    public ApiResponse<PlaceAttributesResponse> getPlaceAttributes(
            @PathVariable String id,
            @RequestParam(required = false) String expanded) {
        boolean expandAll = false;
        if (expanded != null) {
            if ("true".equals(expanded)) {
                expandAll = true;
            } else if (!"false".equals(expanded)) {
                throw new BadRequestException("Invalid expanded parameter");
            }
        }
        return ApiResponse.success(places.attributes(id, expandAll));
    }

    @PatchMapping("/{id}")
    public ApiResponse<PlaceResponse> updatePlace(@PathVariable String id, @RequestBody JsonNode body) {
        places.requireAdmin();
        if (body == null || !body.isObject() || body.isEmpty()) throw new BadRequestException("Invalid Place patch");
        Set<String> allowed = Set.of("name", "primaryCategoryId", "secondaryCategoryIds", "businessStatus", "location",
                "priceLevel", "areaId");
        body.fieldNames().forEachRemaining(key -> {
            if (!allowed.contains(key)) throw new BadRequestException("Unsupported Place field: " + key);
            if (body.get(key).isNull()) throw new BadRequestException("Place fields cannot be null");
        });
        for (String field : Set.of("name", "primaryCategoryId", "businessStatus", "areaId")) {
            if (body.has(field) && !body.get(field).isTextual()) {
                throw new BadRequestException("Invalid Place field: " + field);
            }
        }
        if (body.has("priceLevel") && !(body.get("priceLevel").isIntegralNumber() && body.get("priceLevel").canConvertToInt())) {
            throw new BadRequestException("Invalid Place field: priceLevel");
        }
        if (body.has("secondaryCategoryIds")) {
            JsonNode categories = body.get("secondaryCategoryIds");
            if (!categories.isArray()) throw new BadRequestException("Invalid secondary categories");
            for (JsonNode category : categories) {
                if (!category.isTextual()) throw new BadRequestException("Invalid secondary category ID");
            }
        }
        if (body.has("location")) {
            JsonNode location = body.get("location");
            if (!location.isObject() || location.size() != 3 || !location.has("address")
                    || !location.has("latitude") || !location.has("longitude")
                    || !location.get("address").isTextual() || !location.get("latitude").isNumber()
                    || !location.get("longitude").isNumber()) {
                throw new BadRequestException("Location requires address, latitude and longitude");
            }
        }
        final PlacePatchRequest patch;
        try {
            patch = objectMapper.treeToValue(body, PlacePatchRequest.class);
        } catch (JsonProcessingException ex) {
            throw new BadRequestException("Invalid Place patch");
        }
        return ApiResponse.success(places.updatePlace(id, patch));
    }

    @DeleteMapping("/{id}")
    public ApiResponse<PlaceResponse> deletePlace(@PathVariable String id) {
        return ApiResponse.success(places.deletePlace(id));
    }
}
