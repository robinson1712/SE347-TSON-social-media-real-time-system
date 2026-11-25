package com.socialapp.post.controller;

import com.socialapp.common.dto.ApiResponse;
import com.socialapp.post.dto.AttributeResponse;
import com.socialapp.post.dto.CategoryResponse;
import com.socialapp.post.service.PlaceQueryService;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/** PB-11 AC1 / PB-17 AC6: supported Place categories and their standard review attributes. */
@RestController
@RequestMapping("/api/categories")
@RequiredArgsConstructor
public class CategoryController {
    private final PlaceQueryService places;

    @GetMapping
    public ApiResponse<List<CategoryResponse>> listCategories() {
        return ApiResponse.success(places.categories());
    }

    @GetMapping("/{id}/attributes")
    public ApiResponse<List<AttributeResponse>> listCategoryAttributes(@PathVariable String id) {
        return ApiResponse.success(places.attributesByCategory(id));
    }
}
