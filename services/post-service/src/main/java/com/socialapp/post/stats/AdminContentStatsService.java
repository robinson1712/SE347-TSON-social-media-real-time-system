package com.socialapp.post.stats;

import com.socialapp.common.exception.BadRequestException;
import com.socialapp.common.exception.ForbiddenException;
import com.socialapp.common.exception.UnauthorizedException;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.post.repository.PlaceSummaryRepository;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * PB-49: Place, proposal and post totals for the Admin dashboard, computed by the database from
 * committed rows (never from a UI page). Only aggregate counts are returned: no post, author or
 * content, so neither a FRIENDS REVIEW nor its author can be learned from the dashboard.
 *
 * <ul>
 *   <li>Places: created inside the window, per current record status and business status. A separate
 *       {@code cumulative} block holds the current status of every Place created before {@code to},
 *       so the dashboard can label it as a running total rather than mixing it with the window.</li>
 *   <li>Proposals: created inside the window, per status.</li>
 *   <li>Posts: SHARE/REVIEW counted as published only when {@code publish_status = 'PUBLISHED'} and
 *       published inside the window; waiting, discarded and removed posts are separate buckets keyed
 *       by creation time. Legacy posts (no type) are counted by creation time.</li>
 *   <li>{@code categoryId} limits Places and Place-linked posts to Places whose primary category it is;
 *       proposals are filtered by their primary category too. Legacy posts have no Place and are
 *       left out when a category is chosen.</li>
 * </ul>
 */
@Service
public class AdminContentStatsService {

    static final Instant EARLIEST = Instant.parse("2000-01-01T00:00:00Z");
    static final List<String> RECORD_STATUSES = List.of("ACTIVE", "MERGED", "ARCHIVED");
    static final List<String> BUSINESS_STATUSES = List.of("ACTIVE", "TEMPORARILY_CLOSED", "PERMANENTLY_CLOSED", "RELOCATED");
    static final List<String> PROPOSAL_STATUSES = List.of("PENDING", "APPROVED", "REJECTED");
    static final List<String> POST_TYPES = List.of("SHARE", "REVIEW");

    private final JdbcTemplate jdbc;
    private final String schema;

    public AdminContentStatsService(JdbcTemplate jdbc, @Value("${spring.flyway.default-schema:public}") String schema) {
        this.jdbc = jdbc;
        this.schema = PlaceSummaryRepository.schemaPrefix(schema);
    }

    /** Current record/business status of a set of Places. */
    public record PlaceBreakdown(long total, Map<String, Long> byRecordStatus, Map<String, Long> byBusinessStatus) {}

    /**
     * @param total            Places created in [from, to)
     * @param byRecordStatus   current record status of those Places
     * @param byBusinessStatus current business status of those Places
     * @param cumulative       current status of every Place created before {@code to}
     */
    public record PlaceStats(long total, Map<String, Long> byRecordStatus, Map<String, Long> byBusinessStatus,
                             PlaceBreakdown cumulative) {}

    public record ProposalStats(long total, Map<String, Long> byStatus) {}

    /**
     * @param published SHARE/REVIEW published in the window, per type, plus {@code LEGACY} posts created in it
     * @param pending   SHARE/REVIEW still waiting (PENDING_PLACE or PUBLISHING), created in the window
     * @param discarded created in the window and discarded (proposal rejected, cooldown, Place closed)
     * @param removed   created in the window and later deleted by the author or by moderation
     */
    public record PostStats(long publishedTotal, Map<String, Long> published, long pending, long discarded, long removed) {}

    public record ContentStats(Instant from, Instant to, String categoryId,
                               PlaceStats places, ProposalStats proposals, PostStats posts) {}

    @Transactional(readOnly = true)
    public ContentStats stats(Instant from, Instant to, String categoryId, Instant now) {
        if (CurrentUserContext.getUserId() == null) throw new UnauthorizedException("Authentication required");
        if (!isAdmin()) throw new ForbiddenException("Admin access required");
        Instant start = from != null ? from : EARLIEST;
        Instant end = to != null ? to : now;
        if (!start.isBefore(end)) throw new BadRequestException("'from' must be before 'to'");
        String category = categoryId == null || categoryId.isBlank() ? null : categoryId.strip();
        if (category != null && Boolean.FALSE.equals(jdbc.queryForObject(
                "select exists(select 1 from " + schema + "categories where id = ?)", Boolean.class, category))) {
            throw new BadRequestException("Unknown categoryId");
        }
        Timestamp s = Timestamp.from(start), e = Timestamp.from(end);
        return new ContentStats(start, end, category, places(s, e, category), proposals(s, e, category), posts(s, e, category));
    }

    private PlaceStats places(Timestamp start, Timestamp end, String category) {
        PlaceBreakdown inRange = placeBreakdown(start, end, category);
        return new PlaceStats(inRange.total(), inRange.byRecordStatus(), inRange.byBusinessStatus(),
                placeBreakdown(null, end, category));
    }

    /** Places created in [start, end), or before {@code end} when {@code start} is null. */
    private PlaceBreakdown placeBreakdown(Timestamp start, Timestamp end, String category) {
        List<Object> args = new ArrayList<>();
        String where = " where p.created_at < ?";
        args.add(end);
        if (start != null) {
            where += " and p.created_at >= ?";
            args.add(start);
        }
        where += categoryFilter("p.primary_category_id", category, args);
        Map<String, Long> byRecord = zeroes(RECORD_STATUSES);
        Map<String, Long> byBusiness = zeroes(BUSINESS_STATUSES);
        long total = 0;
        for (Map<String, Object> row : jdbc.queryForList("select p.record_status, p.business_status, count(*) as n from "
                + schema + "places p" + where + " group by p.record_status, p.business_status", args.toArray())) {
            long n = ((Number) row.get("n")).longValue();
            total += n;
            byRecord.merge((String) row.get("record_status"), n, Long::sum);
            byBusiness.merge((String) row.get("business_status"), n, Long::sum);
        }
        return new PlaceBreakdown(total, byRecord, byBusiness);
    }

    private ProposalStats proposals(Timestamp start, Timestamp end, String category) {
        List<Object> args = new ArrayList<>(List.of(start, end));
        String sql = "select r.status, count(*) as n from " + schema + "place_proposals r where r.created_at >= ? and r.created_at < ?"
                + categoryFilter("r.primary_category_id", category, args) + " group by r.status";
        Map<String, Long> byStatus = zeroes(PROPOSAL_STATUSES);
        long total = 0;
        for (Map<String, Object> row : jdbc.queryForList(sql, args.toArray())) {
            long n = ((Number) row.get("n")).longValue();
            total += n;
            byStatus.merge((String) row.get("status"), n, Long::sum);
        }
        return new ProposalStats(total, byStatus);
    }

    private PostStats posts(Timestamp start, Timestamp end, String category) {
        Map<String, Long> published = zeroes(POST_TYPES);
        List<Object> args = new ArrayList<>(List.of(start, end));
        String placeJoin = category == null ? "" : " join " + schema + "places pl on pl.id = p.place_id";
        for (Map<String, Object> row : jdbc.queryForList("select p.post_type, count(*) as n from " + schema + "posts p" + placeJoin
                + " where p.post_type is not null and p.publish_status = 'PUBLISHED' and p.published_at >= ? and p.published_at < ?"
                + categoryFilter("pl.primary_category_id", category, args) + " group by p.post_type", args.toArray())) {
            published.merge((String) row.get("post_type"), ((Number) row.get("n")).longValue(), Long::sum);
        }
        if (category == null) {
            Long legacy = jdbc.queryForObject("select count(*) from " + schema + "posts p where p.post_type is null "
                    + "and p.created_at >= ? and p.created_at < ?", Long.class, start, end);
            published.put("LEGACY", legacy == null ? 0 : legacy);
        }
        long publishedTotal = published.values().stream().mapToLong(Long::longValue).sum();
        return new PostStats(publishedTotal, published,
                typedByStatus(start, end, category, "'PENDING_PLACE','PUBLISHING'"),
                typedByStatus(start, end, category, "'DISCARDED'"),
                typedByStatus(start, end, category, "'DELETED'"));
    }

    /** Typed posts created in the window with one of {@code statuses}. A pending post has no Place yet: its proposal decides. */
    private long typedByStatus(Timestamp start, Timestamp end, String category, String statuses) {
        List<Object> args = new ArrayList<>(List.of(start, end));
        String join = category == null ? "" : " left join " + schema + "places pl on pl.id = p.place_id"
                + " left join " + schema + "place_proposals pr on pr.id = p.place_proposal_id";
        String filter = "";
        if (category != null) {
            filter = " and coalesce(pl.primary_category_id, pr.primary_category_id) = ?";
            args.add(category);
        }
        Long n = jdbc.queryForObject("select count(*) from " + schema + "posts p" + join
                + " where p.post_type is not null and p.publish_status in (" + statuses + ")"
                + " and p.created_at >= ? and p.created_at < ?" + filter, Long.class, args.toArray());
        return n == null ? 0 : n;
    }

    private static String categoryFilter(String column, String category, List<Object> args) {
        if (category == null) return "";
        args.add(category);
        return " and " + column + " = ?";
    }

    private static Map<String, Long> zeroes(List<String> keys) {
        Map<String, Long> map = new LinkedHashMap<>();
        keys.forEach(key -> map.put(key, 0L));
        return map;
    }

    private static boolean isAdmin() {
        List<String> roles = CurrentUserContext.getRoles();
        return roles != null && roles.stream().anyMatch(role -> "ADMIN".equals(role) || "ROLE_ADMIN".equals(role));
    }
}
