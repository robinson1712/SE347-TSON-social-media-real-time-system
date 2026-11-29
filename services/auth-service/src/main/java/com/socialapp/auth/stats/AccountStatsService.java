package com.socialapp.auth.stats;

import com.socialapp.auth.entity.AccountStatus;
import com.socialapp.auth.repository.AccountRepository;
import com.socialapp.common.exception.BadRequestException;
import com.socialapp.common.exception.ForbiddenException;
import com.socialapp.common.exception.UnauthorizedException;
import com.socialapp.common.security.CurrentUserContext;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * PB-49: account totals for the Admin dashboard. Only counts are returned: no id, email, phone,
 * name or token ever leaves through this endpoint.
 */
@Service
@RequiredArgsConstructor
public class AccountStatsService {

    static final Instant EARLIEST = Instant.parse("2000-01-01T00:00:00Z");

    private final AccountRepository accounts;

    /** Current status of a set of accounts. */
    public record StatusCounts(long total, Map<String, Long> byStatus) {}

    /**
     * @param total      accounts registered in [from, to)
     * @param byStatus   current status of those accounts
     * @param cumulative current status of every account registered before {@code to}
     */
    public record AccountStats(Instant from, Instant to, long total, Map<String, Long> byStatus, StatusCounts cumulative) {}

    @Transactional(readOnly = true)
    public AccountStats stats(Instant from, Instant to, Instant now) {
        if (CurrentUserContext.getUserId() == null) throw new UnauthorizedException("Authentication required");
        if (!isAdmin()) throw new ForbiddenException("Admin access required");
        Instant start = from != null ? from : EARLIEST;
        Instant end = to != null ? to : now;
        if (!start.isBefore(end)) throw new BadRequestException("'from' must be before 'to'");

        StatusCounts inRange = counts(accounts.countByStatusCreatedBetween(start, end));
        return new AccountStats(start, end, inRange.total(), inRange.byStatus(),
                counts(accounts.countByStatusCreatedBefore(end)));
    }

    private static StatusCounts counts(List<Object[]> rows) {
        Map<String, Long> byStatus = new LinkedHashMap<>();
        for (AccountStatus status : AccountStatus.values()) byStatus.put(status.name(), 0L);
        long total = 0;
        for (Object[] row : rows) {
            long count = ((Number) row[1]).longValue();
            total += count;
            byStatus.merge(String.valueOf(row[0]), count, Long::sum);
        }
        return new StatusCounts(total, byStatus);
    }

    private static boolean isAdmin() {
        List<String> roles = CurrentUserContext.getRoles();
        return roles != null && roles.stream().anyMatch(role -> "ADMIN".equals(role) || "ROLE_ADMIN".equals(role));
    }
}
