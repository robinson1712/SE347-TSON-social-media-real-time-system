package com.socialapp.post.place;

import com.fasterxml.jackson.databind.JsonNode;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

import static com.socialapp.post.place.PlaceRequestException.invalid;

final class PlaceRequests {
    private PlaceRequests() {}

    static void fields(JsonNode node, String... allowed) {
        if (node == null || !node.isObject()) {
            throw invalid("VALIDATION_ERROR", "Expected a JSON object");
        }
        Set<String> names = Set.of(allowed);
        node.fieldNames().forEachRemaining(name -> {
            if (!names.contains(name)) throw invalid("VALIDATION_ERROR", "Unexpected field: " + name);
        });
    }

    static String text(JsonNode object, String name, boolean required) {
        JsonNode value = object.get(name);
        if (value == null && !required) return null;
        if (value == null || !value.isTextual() || value.textValue().isBlank()) {
            throw invalid("VALIDATION_ERROR", name + " must be a non-empty string");
        }
        return value.textValue().strip();
    }

    static List<String> ids(JsonNode object, String name, int min, int max) {
        JsonNode node = object.get(name);
        if (node == null && min == 0) return List.of();
        if (node == null || !node.isArray() || node.size() < min || node.size() > max) {
            throw invalid("VALIDATION_ERROR", name + " must contain " + min + " to " + max + " IDs");
        }
        List<String> ids = new ArrayList<>();
        for (JsonNode item : node) {
            if (!item.isTextual() || item.textValue().isBlank() || item.textValue().length() > 255) {
                throw invalid("VALIDATION_ERROR", name + " contains an invalid ID");
            }
            ids.add(item.textValue());
        }
        if (new HashSet<>(ids).size() != ids.size()) {
            throw invalid("VALIDATION_ERROR", name + " contains duplicate IDs");
        }
        return List.copyOf(ids);
    }

    static Location location(JsonNode body, boolean verified) {
        String address = text(body, "address", verified);
        JsonNode lat = body.get("latitude");
        JsonNode lng = body.get("longitude");
        if (!verified && lat == null && lng == null && address != null) {
            return new Location(address, null, null);
        }
        return new Location(address, coordinate(lat, 90), coordinate(lng, 180));
    }

    private static double coordinate(JsonNode value, int max) {
        if (value == null || !value.isNumber()) {
            throw invalid("INVALID_LOCATION", "Latitude and longitude must be supplied together as numbers");
        }
        double number = value.doubleValue();
        if (!Double.isFinite(number) || number < -max || number > max) {
            throw invalid("INVALID_LOCATION", "Latitude or longitude is outside its valid range");
        }
        return number;
    }

    record Location(String address, Double latitude, Double longitude) {}
}
