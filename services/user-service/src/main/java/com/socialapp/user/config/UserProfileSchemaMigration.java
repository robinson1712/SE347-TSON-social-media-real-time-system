package com.socialapp.user.config;

import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

import javax.sql.DataSource;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.Statement;
import java.util.List;
import java.util.regex.Pattern;

/**
 * Hibernate ddl-auto=update does not widen existing PostgreSQL varchar(255) columns when
 * @Column(length = 1024) is raised later. Run an idempotent widening pass on startup so
 * existing databases accept long avatar_url / cover_url values without SQLState 22001.
 */
@Slf4j
@Component
public class UserProfileSchemaMigration {

    private static final int TARGET_LENGTH = 1024;
    private static final List<String> URL_COLUMNS = List.of("avatar_url", "cover_url");
    private static final Pattern SAFE_IDENTIFIER = Pattern.compile("^[A-Za-z_][A-Za-z0-9_]*$");

    private final DataSource dataSource;
    private final String configuredDefaultSchema;

    public UserProfileSchemaMigration(
            DataSource dataSource,
            @Value("${spring.jpa.properties.hibernate.default_schema:}") String configuredDefaultSchema) {
        this.dataSource = dataSource;
        this.configuredDefaultSchema = configuredDefaultSchema == null ? "" : configuredDefaultSchema.trim();
    }

    @EventListener(ApplicationReadyEvent.class)
    public void widenMediaUrlColumnsIfNeeded() {
        try (Connection connection = dataSource.getConnection()) {
            String product = connection.getMetaData().getDatabaseProductName();
            if (product == null || !product.toLowerCase().contains("postgresql")) {
                return;
            }
            String schema = resolveSchema(connection);
            if (schema == null) {
                return;
            }
            String qualifiedTable = quoteIdentifier(schema) + ".user_profiles";
            for (String column : URL_COLUMNS) {
                Integer currentLength = readColumnLength(connection, schema, column);
                if (currentLength != null && currentLength < TARGET_LENGTH) {
                    try (Statement stmt = connection.createStatement()) {
                        stmt.execute("ALTER TABLE " + qualifiedTable + " ALTER COLUMN " + column + " TYPE varchar(" + TARGET_LENGTH + ")");
                    }
                    log.info("Widened {}.{} from varchar({}) to varchar({})", qualifiedTable, column, currentLength, TARGET_LENGTH);
                }
            }
        } catch (Exception ex) {
            log.warn("Skipped user_profiles URL column widening check: {}", ex.getMessage());
        }
    }

    private String resolveSchema(Connection connection) throws Exception {
        String candidate = configuredDefaultSchema;
        if (candidate.isEmpty()) {
            try (Statement stmt = connection.createStatement();
                 ResultSet rs = stmt.executeQuery("SELECT current_schema()")) {
                candidate = rs.next() && rs.getString(1) != null ? rs.getString(1).trim() : "";
            }
        }
        if (candidate.isEmpty() || !SAFE_IDENTIFIER.matcher(candidate).matches()) {
            log.warn("Skipping user_profiles URL column widening for invalid schema identifier: {}", candidate);
            return null;
        }
        return candidate;
    }

    private Integer readColumnLength(Connection connection, String schema, String column) throws Exception {
        String sql = "SELECT character_maximum_length FROM information_schema.columns "
                + "WHERE table_schema = ? AND table_name = 'user_profiles' AND column_name = ?";
        try (PreparedStatement ps = connection.prepareStatement(sql)) {
            ps.setString(1, schema);
            ps.setString(2, column);
            try (ResultSet rs = ps.executeQuery()) {
                if (!rs.next()) {
                    return null;
                }
                int len = rs.getInt(1);
                return rs.wasNull() ? null : len;
            }
        }
    }

    private static String quoteIdentifier(String identifier) {
        return "\"" + identifier.replace("\"", "\"\"") + "\"";
    }
}
