package com.socialapp.post.repository;

import com.socialapp.post.dto.AttributeResponse;
import com.socialapp.post.dto.CategoryResponse;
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
import com.socialapp.common.exception.ResourceNotFoundException;
import org.springframework.stereotype.Repository;

import java.util.Arrays;
import java.util.List;
import java.util.Optional;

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
    private final String rating;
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
        projection = """
                select p.id, p.name, p.primary_category_id, p.business_status, p.record_status,
                       p.address, p.latitude, p.longitude,
                       array(select category_id from %s
                             where place_id = p.id order by category_id) as secondary_ids
                """.formatted(secondaryCategories);
        visiblePlaces = " from " + placesTable + " p where p.record_status = 'ACTIVE'";
        byId = projection + visiblePlaces + " and p.id = ?";
        rating = """
                select avg(author_score) as rating, count(*) as review_count from (
                    select distinct on (p.author_id) r.author_score
                    from %s.posts p join %s.review_data r on r.post_id = p.id
                    where p.place_id = ? and p.post_type = 'REVIEW' and p.publish_status = 'PUBLISHED'
                    order by p.author_id, p.published_at desc, p.id desc
                ) latest
                """.formatted(quotedSchema, quotedSchema);
    }

    public List<CategoryResponse> categories() {
        return jdbc.query("select id, name from " + categoriesTable + " order by id",
                (rs, row) -> new CategoryResponse(rs.getString("id"), rs.getString("name")));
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

    public Optional<PlaceResponse> findVisibleById(String id) {
        return jdbc.query(byId, PLACE_MAPPER, id).stream().findFirst();
    }

    public Optional<PlaceResponse> findById(String id) {
        return jdbc.query(projection + " from " + placesTable + " p where p.id = ?", PLACE_MAPPER, id)
                .stream().findFirst();
    }

    public PlaceRatingResponse rating(String id) {
        // PB-21 adds community votes and versioned summaries. Until then, P = A and w = 1.
        return jdbc.queryForObject(rating, (rs, row) -> {
            var score = rs.getBigDecimal("rating");
            return new PlaceRatingResponse(id, score == null ? null : score.doubleValue(), rs.getInt("review_count"), 1);
        }, id);
    }

    /**
     * PB-25: keyword matches only the branch's own name or address after
     * {@link PlaceSearchText} normalisation (accents, đ, case, spaces). Review
     * content, Fanpage/brand data and external providers are never consulted.
     * Only ACTIVE records (approved Places) are returned; proposals live in
     * another table. Order is deterministic so pages never repeat an ID: name
     * matches first, then normalised name, then ID.
     */
    public Page<PlaceResponse> searchVisible(String query, String categoryId, PageRequest page) {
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
        long total = namedJdbc.queryForObject("select count(*)" + where, parameters, Long.class);
        var content = namedJdbc.query(projection + where + order + " limit :limit offset :offset",
                parameters, PLACE_MAPPER);
        return new PageImpl<>(content, page, total);
    }

    public PlaceResponse update(String id, PlacePatchRequest patch) {
        // The service transaction holds this lock across primary and secondary category changes.
        String currentPrimary = jdbc.query("select p.primary_category_id" + visiblePlaces + " and p.id = ? for update",
                (rs, row) -> rs.getString(1), id).stream().findFirst()
                .orElseThrow(() -> new ResourceNotFoundException("Place not found"));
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
                        new PlaceResponse.Location(rs.getString("address"), hasPin ? latitude : null, hasPin ? longitude : null));
            } finally {
                categories.free();
            }
    };
}
