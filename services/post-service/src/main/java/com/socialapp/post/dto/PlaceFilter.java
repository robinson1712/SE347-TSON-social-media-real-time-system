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
 * Price and area filters are P1 (PB-67) and deliberately absent.
 */
public record PlaceFilter(String categoryId, Double minRating, List<String> attributeIds, List<String> amenityIds) {
    public PlaceFilter {
        attributeIds = attributeIds == null ? List.of() : List.copyOf(attributeIds);
        amenityIds = amenityIds == null ? List.of() : List.copyOf(amenityIds);
    }

    public static PlaceFilter category(String categoryId) {
        return new PlaceFilter(categoryId, null, List.of(), List.of());
    }
}
