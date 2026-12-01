package com.socialapp.moderation.stats;

import com.socialapp.common.exception.BadRequestException;
import com.socialapp.common.exception.ForbiddenException;
import com.socialapp.common.exception.UnauthorizedException;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.moderation.entity.ReportReason;
import com.socialapp.moderation.entity.ReportStatus;
import com.socialapp.moderation.entity.ReportTargetType;
import com.socialapp.moderation.repository.ReportRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * PB-49: report totals for the Admin dashboard. Only counts leave this service: no report id,
 * reporter, target id or note, so the dashboard cannot reveal who reported whom.
 */
@Service
@RequiredArgsConstructor
public class ReportStatsService {

    /** Default and maximum window when the caller gives no or an open range. */
    static final Instant EARLIEST = Instant.parse("2000-01-01T00:00:00Z");

    private final ReportRepository reports;

    public record ReportStats(Instant from, Instant to, long total,
                              Map<String, Long> byStatus, Map<String, Long> byReason, Map<String, Long> byTargetType) {}

    @Transactional(readOnly = true)
    public ReportStats stats(Instant from, Instant to, Instant now) {
        requireAdmin();
        Instant start = from != null ? from : EARLIEST;
        Instant end = to != null ? to : now;
        if (!start.isBefore(end)) {
            throw new BadRequestException("'from' must be before 'to'");
        }
        Map<String, Long> byStatus = zeroes(ReportStatus.values());
        Map<String, Long> byReason = zeroes(ReportReason.values());
        Map<String, Long> byTarget = zeroes(ReportTargetType.values());
        long total = 0;
        List<Object[]> rows = reports.countGroupedCreatedBetween(start, end);
        for (Object[] row : rows) {
            long count = ((Number) row[3]).longValue();
            total += count;
            byStatus.merge(String.valueOf(row[0]), count, Long::sum);
            byReason.merge(String.valueOf(row[1]), count, Long::sum);
            byTarget.merge(String.valueOf(row[2]), count, Long::sum);
        }
        return new ReportStats(start, end, total, byStatus, byReason, byTarget);
    }

    private static Map<String, Long> zeroes(Enum<?>[] values) {
        Map<String, Long> map = new LinkedHashMap<>();
        for (Enum<?> value : values) map.put(value.name(), 0L);
        return map;
    }

    private static void requireAdmin() {
        if (CurrentUserContext.getUserId() == null) throw new UnauthorizedException("Authentication required");
        if (!isAdmin()) throw new ForbiddenException("Admin access required");
    }

    private static boolean isAdmin() {
        List<String> roles = CurrentUserContext.getRoles();
        return roles != null && roles.stream().anyMatch(role -> "ADMIN".equals(role) || "ROLE_ADMIN".equals(role));
    }
}
