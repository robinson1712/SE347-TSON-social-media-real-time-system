package com.socialapp.post.repository;

import com.socialapp.post.dto.AttributeResponse;
import com.socialapp.post.dto.CategoryResponse;
import com.socialapp.post.dto.PlaceAttributesResponse;
import com.socialapp.post.dto.PlaceResponse;
import com.socialapp.post.dto.PlaceRatingResponse;
import com.socialapp.post.search.PlaceSearchText;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import com.socialapp.post.dto.PlacePatchRequest;
import com.socialapp.common.exception.BadRequestException;
import com.socialapp.common.exception.ConflictException;
import com.socialapp.common.exception.ResourceNotFoundException;
import org.springframework.stereotype.Repository;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.ArrayList;
import com.socialapp.post.dto.PlaceFilter;

import java.util.Arrays;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.Set;

@Repository
public class PlaceReadRepository {
    private static final String NORMALIZED_NAME = PlaceSearchText.sql("p.name");
    private static final String NORMALIZED_ADDRESS = PlaceSearchText.sql("p.address");
    private final JdbcTemplate jdbc;
    private final String byId;
    private final String projection;
    private final String visiblePlaces;
    private final String secondaryCategories;
    private final String categoriesTable;
    private final String attributesTable;
    private final String categoryAttributesTable;
    private final String placesTable;
    private final String ratingSummaryTable;
    private final String attributeSummaryTable;
    private final String amenitiesTable;
    private final String amenityDefinitionsTable;
    private final String areasTable;
    private final PlaceSummaryRepository summaries;
    private final NamedParameterJdbcTemplate namedJdbc;

    public PlaceReadRepository(JdbcTemplate jdbc, @Value("${spring.flyway.default-schema}") String schema) {
        this.jdbc = jdbc;
        this.namedJdbc = new NamedParameterJdbcTemplate(jdbc);
        String quotedSchema = "\"" + schema.replace("\"", "\"\"") + "\"";
        categoriesTable = quotedSchema + ".categories";
        attributesTable = quotedSchema + ".attribute_definitions";
        categoryAttributesTable = quotedSchema + ".category_attributes";
        placesTable = quotedSchema + ".places";
        secondaryCategories = quotedSchema + ".place_secondary_categories";
        ratingSummaryTable = quotedSchema + ".place_rating_summary";
        attributeSummaryTable = quotedSchema + ".place_attribute_summary";
        amenitiesTable = quotedSchema + ".place_declared_amenities";
        amenityDefinitionsTable = quotedSchema + ".amenity_definitions";
        areasTable = quotedSchema + ".place_areas";
        projection = """
                select p.id, p.name, p.primary_category_id, p.business_status, p.record_status,
                       p.address, p.latitude, p.longitude, p.price_level, p.area_id, p.cover_image_url,
                       array(select category_id from %s
                             where place_id = p.id order by category_id) as secondary_ids
                """.formatted(secondaryCategories);
        visiblePlaces = " from " + placesTable + " p where p.record_status = 'ACTIVE'";
        byId = projection + visiblePlaces + " and p.id = ?";
        summaries = new PlaceSummaryRepository(jdbc, schema);
    }

    public List<CategoryResponse> categories() {
        return jdbc.query("select id, name from " + categoriesTable + " order by id",
                (rs, row) -> new CategoryResponse(rs.getString("id"), rs.getString("name")));
    }

    public List<com.socialapp.post.dto.AreaResponse> areas() {
        return jdbc.query("select id, name from " + areasTable + " order by id",
                (rs, row) -> new com.socialapp.post.dto.AreaResponse(rs.getString("id"), rs.getString("name")));
    }

    public boolean areaExists(String areaId) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
                "select exists(select 1 from " + areasTable + " where id = ?)", Boolean.class, areaId));
    }

    public boolean categoryExists(String categoryId) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
                "select exists(select 1 from " + categoriesTable + " where id = ?)", Boolean.class, categoryId));
    }

    public List<AttributeResponse> attributesByCategory(String categoryId) {
        return jdbc.query("select a.id, a.name from " + categoryAttributesTable + " ca join " + attributesTable
                        + " a on a.id = ca.attribute_id where ca.category_id = ? order by a.id",
                (rs, row) -> new AttributeResponse(rs.getString("id"), rs.getString("name")), categoryId);
    }

    public Set<String> unknownAttributes(Collection<String> ids) {
        return unknownIds(attributesTable, ids);
    }

    public Set<String> unknownAmenities(Collection<String> ids) {
        return unknownIds(amenityDefinitionsTable, ids);
    }

    private Set<String> unknownIds(String table, Collection<String> ids) {
        if (ids.isEmpty()) return Set.of();
        var known = namedJdbc.queryForList("select id from " + table + " where id in (:ids)",
                new MapSqlParameterSource("ids", ids), String.class);
        var unknown = new java.util.TreeSet<>(ids);
        known.forEach(unknown::remove);
        return unknown;
    }

    public Optional<PlaceResponse> findVisibleById(String id) {
        return jdbc.query(byId, PLACE_MAPPER, id).stream().findFirst();
    }

    public Optional<PlaceResponse> findById(String id) {
        return jdbc.query(projection + " from " + placesTable + " p where p.id = ?", PLACE_MAPPER, id)
                .stream().findFirst();
    }

    /** PB-21: weighted R over the latest published REVIEW of each author, with its summary version. */
    public PlaceRatingResponse rating(String id) {
        var rating = summaries.compute(id);
        return new PlaceRatingResponse(id, rating.value(), rating.reviewCount(), summaries.summaryVersion(id));
    }

    private static final int DEFAULT_MAX_ADVANTAGES = 5;
    private static final int DEFAULT_MAX_DISADVANTAGES = 2;

    /**
     * PB-23 / PB-24: returns classified advantages (>50% positive: score 4-5) and disadvantages
     * (>50% negative: score 1-2) from persisted place_attribute_summary. Exact 50% or unclassified
     * attributes are omitted (no neutral group). Default view truncates to 5 advantages + 2 disadvantages.
     */
    public PlaceAttributesResponse attributes(String id, boolean expanded) {
        var aggregates = summaries.readAttributeSummary(id);
        var advantageEntries = new ArrayList<PlaceSummaryRepository.AttributeAggregate>();
        var disadvantageEntries = new ArrayList<PlaceSummaryRepository.AttributeAggregate>();
        for (var aggregate : aggregates) {
            if (aggregate.respondents() <= 0) {
                continue;
            }
            if (aggregate.positiveCount() * 2 > aggregate.respondents()) {
                advantageEntries.add(aggregate);
            } else if (aggregate.negativeCount() * 2 > aggregate.respondents()) {
                disadvantageEntries.add(aggregate);
            }
        }
        advantageEntries.sort((a, b) -> {
            int byCount = Integer.compare(b.positiveCount(), a.positiveCount());
            if (byCount != 0) return byCount;
            int byRatio = Long.compare((long) b.positiveCount() * a.respondents(),
                    (long) a.positiveCount() * b.respondents());
            if (byRatio != 0) return byRatio;
            int byScore = Double.compare(b.averageScore(), a.averageScore());
            if (byScore != 0) return byScore;
            return a.attributeId().compareTo(b.attributeId());
        });
        disadvantageEntries.sort((a, b) -> {
            int byCount = Integer.compare(b.negativeCount(), a.negativeCount());
            if (byCount != 0) return byCount;
            int byRatio = Long.compare((long) b.negativeCount() * a.respondents(),
                    (long) a.negativeCount() * b.respondents());
            if (byRatio != 0) return byRatio;
            int byScore = Double.compare(a.averageScore(), b.averageScore());
            if (byScore != 0) return byScore;
            return a.attributeId().compareTo(b.attributeId());
        });

        List<PlaceAttributesResponse.AttributeResult> allAdvantages = advantageEntries.stream()
                .map(entry -> PlaceAttributesResponse.AttributeResult.advantage(
                        entry.attributeId(),
                        entry.name(),
                        round4(entry.averageScore()),
                        entry.respondents(),
                        ratio4(entry.positiveCount(), entry.respondents())))
                .toList();
        List<PlaceAttributesResponse.AttributeResult> allDisadvantages = disadvantageEntries.stream()
                .map(entry -> PlaceAttributesResponse.AttributeResult.disadvantage(
                        entry.attributeId(),
                        entry.name(),
                        round4(entry.averageScore()),
                        entry.respondents(),
                        ratio4(entry.negativeCount(), entry.respondents())))
                .toList();

        if (expanded) {
            return new PlaceAttributesResponse(id, allAdvantages, allDisadvantages, false);
        }
        boolean hasMore = allAdvantages.size() > DEFAULT_MAX_ADVANTAGES
                || allDisadvantages.size() > DEFAULT_MAX_DISADVANTAGES;
        List<PlaceAttributesResponse.AttributeResult> shownAdvantages = allAdvantages.size() > DEFAULT_MAX_ADVANTAGES
                ? List.copyOf(allAdvantages.subList(0, DEFAULT_MAX_ADVANTAGES))
                : allAdvantages;
        List<PlaceAttributesResponse.AttributeResult> shownDisadvantages = allDisadvantages.size() > DEFAULT_MAX_DISADVANTAGES
                ? List.copyOf(allDisadvantages.subList(0, DEFAULT_MAX_DISADVANTAGES))
                : allDisadvantages;
        return new PlaceAttributesResponse(id, shownAdvantages, shownDisadvantages, hasMore);
    }

    private static double round4(double value) {
        return BigDecimal.valueOf(value).setScale(4, RoundingMode.HALF_UP).doubleValue();
    }

    private static double ratio4(int count, int respondents) {
        return BigDecimal.valueOf(count)
                .divide(BigDecimal.valueOf(respondents), 4, RoundingMode.HALF_UP)
                .doubleValue();
    }

    /**
     * PB-25: keyword matches only the branch's own name or address after
     * {@link PlaceSearchText} normalisation (accents, đ, case, spaces). Review
     * content, Fanpage/brand data and external providers are never consulted.
     * Only ACTIVE records (approved Places) are returned; proposals live in
     * another table. Order is deterministic so pages never repeat an ID: name
     * matches first, then normalised name, then ID.
     */
    public Page<PlaceResponse> searchVisible(String query, PlaceFilter filter, PageRequest page) {
        String categoryId = filter.categoryId();
        var parameters = new MapSqlParameterSource().addValue("limit", page.getPageSize())
                .addValue("offset", page.getOffset());
        var where = new StringBuilder(visiblePlaces);
        String keyword = PlaceSearchText.normalize(query);
        String order = " order by " + NORMALIZED_NAME + ", p.id";
        if (!keyword.isEmpty()) {
            // strpos treats %, _ and backslashes literally, unlike LIKE.
            where.append(" and (strpos(").append(NORMALIZED_NAME).append(", :q) > 0 or strpos(")
                    .append(NORMALIZED_ADDRESS).append(", :q) > 0)");
            order = " order by case when strpos(" + NORMALIZED_NAME + ", :q) > 0 then 0 else 1 end, "
                    + NORMALIZED_NAME + ", p.id";
            parameters.addValue("q", keyword);
        }
        if (categoryId != null) {
            where.append(" and (p.primary_category_id = :categoryId or exists (select 1 from ")
                    .append(secondaryCategories)
                    .append(" pc where pc.place_id = p.id and pc.category_id = :categoryId))");
            parameters.addValue("categoryId", categoryId);
        }
        if (filter.minRating() != null) {
            // PB-26 AC1: the aggregated Place R, never an individual REVIEW score.
            where.append(" and exists (select 1 from ").append(ratingSummaryTable)
                    .append(" rs where rs.place_id = p.id and rs.rating is not null and rs.rating >= :minRating)");
            parameters.addValue("minRating", BigDecimal.valueOf(filter.minRating()));
        }
        if (filter.minPriceLevel() != null || filter.maxPriceLevel() != null) {
            // PB-67 AC1: only a Place whose price is declared can match a band; a missing price is never "free".
            where.append(" and p.price_level is not null");
            if (filter.minPriceLevel() != null) {
                where.append(" and p.price_level >= :minPriceLevel");
                parameters.addValue("minPriceLevel", filter.minPriceLevel());
            }
            if (filter.maxPriceLevel() != null) {
                where.append(" and p.price_level <= :maxPriceLevel");
                parameters.addValue("maxPriceLevel", filter.maxPriceLevel());
            }
        }
        if (filter.areaId() != null) {
            // PB-67 AC2: the declared area of the Place only; the user's GPS position is never consulted.
            where.append(" and p.area_id = :areaId");
            parameters.addValue("areaId", filter.areaId());
        }
        if (!filter.amenityIds().isEmpty()) {
            // PB-26 AC2/AC7: declared amenities only; attribute scores and REVIEW text are never consulted.
            where.append(" and (select count(*) from ").append(amenitiesTable)
                    .append(" da where da.place_id = p.id and da.amenity_id in (:amenityIds)) = :amenityCount");
            parameters.addValue("amenityIds", filter.amenityIds()).addValue("amenityCount", filter.amenityIds().size());
        }
        if (!filter.attributeIds().isEmpty()) {
            // PB-26 AC3/AC8: an attribute matches when it is an advantage (Ưu, >50% scores 4-5) in the persisted
            // place_attribute_summary, i.e. the same statistic as GET /api/places/{id}/attributes, and the attribute
            // belongs to one of the Place's own categories. No answer means no match.
            where.append(" and (select count(*) from ").append(attributeSummaryTable)
                    .append(" s where s.place_id = p.id and s.attribute_id in (:attributeIds)")
                    .append(" and s.respondents > 0 and s.positive_count * 2 > s.respondents")
                    .append(" and exists (select 1 from ").append(categoryAttributesTable)
                    .append(" ca where ca.attribute_id = s.attribute_id and (ca.category_id = p.primary_category_id")
                    .append(" or ca.category_id in (select sc.category_id from ").append(secondaryCategories)
                    .append(" sc where sc.place_id = p.id)))) = :attributeCount");
            parameters.addValue("attributeIds", filter.attributeIds())
                    .addValue("attributeCount", filter.attributeIds().size());
        }
        long total = namedJdbc.queryForObject("select count(*)" + where, parameters, Long.class);
        var content = namedJdbc.query(projection + where + order + " limit :limit offset :offset",
                parameters, PLACE_MAPPER);
        return new PageImpl<>(content, page, total);
    }

    public PlaceResponse update(String id, PlacePatchRequest patch) {
        // The service transaction holds this lock across primary and secondary category changes.
        var current = jdbc.query("select p.primary_category_id, p.business_status" + visiblePlaces + " and p.id = ? for update",
                (rs, row) -> new String[]{rs.getString(1), rs.getString(2)}, id).stream().findFirst()
                .orElseThrow(() -> new ResourceNotFoundException("Place not found"));
        if ("RELOCATED".equals(current[1])) {
            throw new ConflictException("Relocated Place cannot be modified", "PLACE_STATE_CONFLICT");
        }
        String currentPrimary = current[0];
        var categories = patch.secondaryCategoryIds();
        var categoryIds = new java.util.LinkedHashSet<String>();
        if (patch.primaryCategoryId() != null) categoryIds.add(patch.primaryCategoryId());
        String effectivePrimary = patch.primaryCategoryId() == null ? currentPrimary : patch.primaryCategoryId();
        var effectiveSecondary = categories;
        if (effectiveSecondary == null) {
            effectiveSecondary = jdbc.query("select category_id from " + secondaryCategories + " where place_id = ?",
                    (rs, row) -> rs.getString(1), id);
        }
        if (new java.util.HashSet<>(effectiveSecondary).size() != effectiveSecondary.size()
                || effectiveSecondary.contains(effectivePrimary)) {
            throw new BadRequestException("Secondary category IDs must be unique and must differ from the primary category");
        }
        categoryIds.addAll(effectiveSecondary);
        if (!categoryIds.isEmpty()) {
            Integer found = namedJdbc.queryForObject("select count(*) from " + categoriesTable + " where id in (:ids)",
                    new MapSqlParameterSource("ids", categoryIds), Integer.class);
            if (found == null || found != categoryIds.size()) throw new BadRequestException("Unknown category ID");
        }
        var changes = new java.util.ArrayList<String>();
        var values = new java.util.ArrayList<Object>();
        if (patch.name() != null) { changes.add("name = ?"); values.add(patch.name().strip()); }
        if (patch.primaryCategoryId() != null) { changes.add("primary_category_id = ?"); values.add(patch.primaryCategoryId()); }
        if (patch.businessStatus() != null) { changes.add("business_status = ?"); values.add(patch.businessStatus()); }
        if (patch.location() != null) {
            changes.add("address = ?"); values.add(patch.location().address().strip());
            changes.add("latitude = ?"); values.add(patch.location().latitude());
            changes.add("longitude = ?"); values.add(patch.location().longitude());
        }
        if (patch.priceLevel() != null) { changes.add("price_level = ?"); values.add(patch.priceLevel()); }
        if (patch.areaId() != null) { changes.add("area_id = ?"); values.add(patch.areaId()); }
        changes.add("updated_at = current_timestamp");
        values.add(id);
        jdbc.update("update " + placesTable + " set " + String.join(", ", changes) + " where id = ?", values.toArray());
        if (categories != null) {
            jdbc.update("delete from " + secondaryCategories + " where place_id = ?", id);
            for (String category : categories) jdbc.update("insert into " + secondaryCategories + "(place_id, category_id) values (?, ?)", id, category);
        }
        return findVisibleById(id).orElseThrow(() -> new ResourceNotFoundException("Place not found"));
    }

    public PlaceResponse archive(String id) {
        int updated = jdbc.update("update " + placesTable
                + " set record_status = 'ARCHIVED', updated_at = current_timestamp where id = ? and record_status = 'ACTIVE'", id);
        if (updated == 0) {
            throw new ResourceNotFoundException("Place not found");
        }
        return findById(id).orElseThrow(() -> new ResourceNotFoundException("Place not found"));
    }

    private static final RowMapper<PlaceResponse> PLACE_MAPPER = (rs, row) -> {
            var categories = rs.getArray("secondary_ids");
            try {
                var latitude = rs.getObject("latitude", Double.class);
                var longitude = rs.getObject("longitude", Double.class);
                boolean hasPin = latitude != null && longitude != null;
                return new PlaceResponse(rs.getString("id"), rs.getString("name"),
                        rs.getString("primary_category_id"), List.copyOf(Arrays.asList((String[]) categories.getArray())),
                        rs.getString("business_status"), rs.getString("record_status"),
                        new PlaceResponse.Location(rs.getString("address"), hasPin ? latitude : null, hasPin ? longitude : null),
                        rs.getObject("price_level", Integer.class), rs.getString("area_id"),
                        rs.getString("cover_image_url"));
            } finally {
                categories.free();
            }
    };
}
