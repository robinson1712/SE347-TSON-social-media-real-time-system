package com.socialapp.user.controller;

import com.socialapp.user.entity.UserProfile;
import com.socialapp.user.repository.UserProfileRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Private service network only; returns public display names without PII. */
@RestController
@RequestMapping("/internal/users")
@RequiredArgsConstructor
public class InternalUserProfileController {

    private static final int MAX_IDS = 100;

    private final UserProfileRepository userProfileRepository;

    @GetMapping("/display-names")
    public Map<String, String> displayNames(@RequestParam("ids") String ids) {
        if (ids == null || ids.isBlank()) {
            return Map.of();
        }
        List<String> requested = Arrays.stream(ids.split(","))
                .map(String::trim)
                .filter(id -> !id.isEmpty())
                .distinct()
                .limit(MAX_IDS)
                .toList();
        if (requested.isEmpty()) {
            return Map.of();
        }
        Map<String, String> names = new LinkedHashMap<>();
        for (UserProfile profile : userProfileRepository.findByIdIn(requested)) {
            String fullName = profile.getFullName();
            if (fullName != null && !fullName.isBlank()) {
                names.put(profile.getId(), fullName.trim());
            }
        }
        return names;
    }
}
