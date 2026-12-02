package com.socialapp.post.service;

import com.socialapp.common.exception.ResourceNotFoundException;
import com.socialapp.common.exception.BadRequestException;
import com.socialapp.common.exception.ForbiddenException;
import com.socialapp.common.exception.UnauthorizedException;
import com.socialapp.post.dto.AttributeResponse;
import com.socialapp.post.dto.CategoryResponse;
import com.socialapp.common.dto.PageResponse;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.post.dto.PlaceAttributesResponse;
import com.socialapp.post.dto.PlaceResponse;
import com.socialapp.post.dto.PlaceRatingResponse;
import com.socialapp.post.dto.PlacePatchRequest;
import com.socialapp.post.repository.PlaceReadRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import com.socialapp.post.dto.PlaceFilter;

import java.util.HashSet;
import java.util.List;
import java.util.Set;

@Service
@RequiredArgsConstructor
public class PlaceQueryService {
    static final int MAX_FILTER_IDS = 20;
    private final PlaceReadRepository places;

    public List<CategoryResponse> categories() {
        return places.categories();
    }

    public List<com.socialapp.post.dto.AreaResponse> areas() {
        return places.areas();
    }

    public List<AttributeResponse> attributesByCategory(String categoryId) {
        if (categoryId == null || categoryId.isBlank() || categoryId.length() > 255) {
            throw new BadRequestException("Invalid category ID");
        }
        if (!places.categoryExists(categoryId)) {
            throw new ResourceNotFoundException("Category not found");
        }
        return places.attributesByCategory(categoryId);
    }

    public PlaceResponse getPlace(String id) {
        var place = isAdmin() ? places.findById(id) : places.findVisibleById(id);
        return place.orElseThrow(() -> new ResourceNotFoundException("Place not found"));
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public PlaceRatingResponse rating(String id) {
        getPlace(id);
        return places.rating(id);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public PlaceAttributesResponse attributes(String id, boolean expanded) {
        getPlace(id);
        return places.attributes(id, expanded);
    }

    private boolean isAdmin() {
        List<String> roles = CurrentUserContext.getRoles();
        return CurrentUserContext.isAuthenticated() && roles != null && roles.contains("ADMIN");
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public PageResponse<PlaceResponse> search(String query, PlaceFilter filter, int page, int size) {
        if (page < 0 || size < 1 || size > 100 || (query != null && query.codePointCount(0, query.length()) > 200)) {
            throw new BadRequestException("Invalid Place search parameters");
        }
        if (filter == null) filter = PlaceFilter.category(null);
        String categoryId = filter.categoryId();
        if (categoryId != null && (categoryId.isBlank() || categoryId.length() > 255)) {
            throw new BadRequestException("Invalid category ID");
        }
        Double minRating = filter.minRating();
        if (minRating != null && (!Double.isFinite(minRating) || minRating < 1 || minRating > 5)) {
            throw new BadRequestException("minRating must be between 1 and 5");
        }
        validateIds("attributeIds", filter.attributeIds(), 255);
        validateIds("amenityIds", filter.amenityIds(), 64);
        if (!places.unknownAttributes(filter.attributeIds()).isEmpty()) {
            throw new BadRequestException("Unknown attribute ID");
        }
        if (!places.unknownAmenities(filter.amenityIds()).isEmpty()) {
            throw new BadRequestException("Unknown amenity ID");
        }
        validatePriceBand(filter.minPriceLevel(), filter.maxPriceLevel());
        String areaId = filter.areaId();
        if (areaId != null && (areaId.isBlank() || areaId.length() > 64)) {
            throw new BadRequestException("Invalid area ID");
        }
        if (areaId != null && !places.areaExists(areaId)) {
            throw new BadRequestException("Unknown area ID");
        }
        return PageResponse.from(places.searchVisible(query == null ? null : query.strip(), filter,
                PageRequest.of(page, size)));
    }

    /** PB-67: price levels run from 1 (cheapest) to 4; a band must not be inverted. */
    static void validatePriceBand(Integer minPriceLevel, Integer maxPriceLevel) {
        if (minPriceLevel != null) validatePriceLevel("minPriceLevel", minPriceLevel);
        if (maxPriceLevel != null) validatePriceLevel("maxPriceLevel", maxPriceLevel);
        if (minPriceLevel != null && maxPriceLevel != null && minPriceLevel > maxPriceLevel) {
            throw new BadRequestException("minPriceLevel must not exceed maxPriceLevel");
        }
    }

    static void validatePriceLevel(String name, int level) {
        if (level < 1 || level > 4) throw new BadRequestException(name + " must be between 1 and 4");
    }

    private static void validateIds(String name, List<String> ids, int maxLength) {
        if (ids.size() > MAX_FILTER_IDS || new HashSet<>(ids).size() != ids.size()
                || ids.stream().anyMatch(id -> id == null || id.isBlank() || id.length() > maxLength)) {
            throw new BadRequestException("Invalid " + name);
        }
    }

    public void requireAdmin() {
        if (!CurrentUserContext.isAuthenticated()) throw new UnauthorizedException("Authentication required");
        if (!isAdmin()) throw new ForbiddenException("Admin role required");
    }

    @Transactional
    public PlaceResponse deletePlace(String id) {
        requireAdmin();
        return places.archive(id);
    }

    @Transactional
    public PlaceResponse updatePlace(String id, PlacePatchRequest patch) {
        requireAdmin();
        if (patch == null || (patch.name() == null && patch.primaryCategoryId() == null
                && patch.secondaryCategoryIds() == null && patch.businessStatus() == null && patch.location() == null
                && patch.priceLevel() == null && patch.areaId() == null)) {
            throw new BadRequestException("At least one Place field is required");
        }
        if (patch.name() != null && (patch.name().isBlank() || patch.name().strip().length() > 255)) {
            throw new BadRequestException("Invalid Place name");
        }
        if (patch.primaryCategoryId() != null && (patch.primaryCategoryId().isBlank() || patch.primaryCategoryId().length() > 255)) {
            throw new BadRequestException("Invalid primary category");
        }
        if (patch.secondaryCategoryIds() != null && (patch.secondaryCategoryIds().size() > 50
                || patch.secondaryCategoryIds().stream().anyMatch(value -> value == null || value.isBlank() || value.length() > 255))) {
            throw new BadRequestException("Invalid secondary categories");
        }
        if (patch.businessStatus() != null && !Set.of("ACTIVE", "TEMPORARILY_CLOSED", "PERMANENTLY_CLOSED").contains(patch.businessStatus())) {
            throw new BadRequestException("Invalid business status");
        }
        if (patch.location() != null) {
            var location = patch.location();
            if (location.address() == null || location.address().isBlank() || location.address().strip().length() > 2000) {
                throw new BadRequestException("Invalid address");
            }
            boolean validCoordinates = location.latitude() != null && location.longitude() != null
                    && Double.isFinite(location.latitude()) && Double.isFinite(location.longitude())
                    && location.latitude() >= -90 && location.latitude() <= 90
                    && location.longitude() >= -180 && location.longitude() <= 180;
            if (!validCoordinates) throw new BadRequestException("Invalid coordinates");
        }
        if (patch.priceLevel() != null) validatePriceLevel("priceLevel", patch.priceLevel());
        if (patch.areaId() != null) {
            if (patch.areaId().isBlank() || patch.areaId().length() > 64) throw new BadRequestException("Invalid area ID");
            if (!places.areaExists(patch.areaId())) throw new BadRequestException("Unknown area ID");
        }
        return places.update(id, patch);
    }
}
