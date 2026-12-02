package com.socialapp.post.dto;

import java.util.List;

/**
 * PB-26: the P0 Place filters, combined with AND. Each group reads its own source:
 * <ul>
 *   <li>{@code categoryId}: primary or secondary category of the Place;</li>
 *   <li>{@code minRating}: aggregated Place rating R in {@code place_rating_summary}, never a single REVIEW score;</li>
 *   <li>{@code attributeIds}: attributes classified as advantages (Ưu) in {@code place_attribute_summary}, the
 *       same statistic as the Place page, and only when the attribute belongs to one of the Place's categories;</li>
 *   <li>{@code amenityIds}: amenities declared for the Place ({@code place_declared_amenities}), never inferred
 *       from attribute scores or REVIEW content.</li>
 * </ul>
 *   <li>{@code minPriceLevel}/{@code maxPriceLevel} (PB-67): inclusive price band 1–4 on {@code places.price_level};
 *       a Place without a declared price level never matches a price band;</li>
 *   <li>{@code areaId} (PB-67): a declared area on {@code places.area_id}; never inferred from GPS.</li>
 * </ul>
 * All groups combine with AND.
 */
public record PlaceFilter(String categoryId, Double minRating, List<String> attributeIds, List<String> amenityIds,
                          Integer minPriceLevel, Integer maxPriceLevel, String areaId) {
    public PlaceFilter {
        attributeIds = attributeIds == null ? List.of() : List.copyOf(attributeIds);
        amenityIds = amenityIds == null ? List.of() : List.copyOf(amenityIds);
    }

    /** The P0 filter set (PB-26): no price band or area. */
    public PlaceFilter(String categoryId, Double minRating, List<String> attributeIds, List<String> amenityIds) {
        this(categoryId, minRating, attributeIds, amenityIds, null, null, null);
    }

    public static PlaceFilter category(String categoryId) {
        return new PlaceFilter(categoryId, null, List.of(), List.of());
    }
}
