package com.socialapp.post.proposal;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.socialapp.common.event.PlaceProposalNotificationEvent;
import com.socialapp.common.event.PostCreatedEvent;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.post.repository.PlaceSummaryRepository;
import feign.FeignException;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowCallbackHandler;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.*;

@Service
public class ProposalService {
    private static final Duration REVIEW_COOLDOWN = Duration.ofDays(30);

    private final JdbcTemplate jdbc;
    private final ProposalMediaClient media;
    private final ObjectMapper mapper;
    private final PlatformTransactionManager transactionManager;
    private final Clock clock;
    private final PlaceSummaryRepository summaries;
    private volatile Boolean postgresDatabase;

    @Autowired
    public ProposalService(JdbcTemplate jdbc, ProposalMediaClient media, ObjectMapper mapper,
                           PlatformTransactionManager transactionManager, PlaceSummaryRepository summaries) {
        this(jdbc, media, mapper, transactionManager, Clock.systemUTC(), summaries);
    }

    public ProposalService(JdbcTemplate jdbc, ProposalMediaClient media, ObjectMapper mapper,
                           PlatformTransactionManager transactionManager) {
        this(jdbc, media, mapper, transactionManager, Clock.systemUTC(), null);
    }

    ProposalService(JdbcTemplate jdbc, ProposalMediaClient media, ObjectMapper mapper,
                    PlatformTransactionManager transactionManager, Clock clock) {
        this(jdbc, media, mapper, transactionManager, clock, null);
    }

    public ProposalService(JdbcTemplate jdbc, ProposalMediaClient media, ObjectMapper mapper,
                           PlatformTransactionManager transactionManager, Clock clock,
                           PlaceSummaryRepository summaries) {
        this.jdbc = jdbc;
        this.media = media;
        this.mapper = mapper;
        this.transactionManager = transactionManager;
        this.clock = clock;
        this.summaries = summaries;
    }

    public ProposalView create(ProposalRequest request, String key) {
        String actor = actor();
        validateKey(key);
        validate(request);
        String payload = fingerprint(request);
        // A committed replay never needs media-service. The write transaction checks again
        // after locking, so concurrent first submissions still create exactly one proposal.
        var previous = jdbc.queryForList("select request_hash,response_body from post_idempotency where actor_id=? and operation=? and request_key=?",
                actor, "create-proposal", key);
        if (!previous.isEmpty()) {
            var replay = cached(previous.get(0), payload);
            if (replay != null) return replay;
        }
        String coverImageUrl = checkImages(request, actor);
        return new TransactionTemplate(transactionManager).execute(status -> persist(request, key, actor, payload, coverImageUrl));
    }

    private ProposalView persist(ProposalRequest request, String key, String actor, String payload, String coverImageUrl) {
        // Serialize concurrent retries through the existing actor/operation/key primary key.
        jdbc.update("insert into post_idempotency(actor_id,operation,request_key,request_hash) values (?,?,?,?) on conflict do nothing",
                actor, "create-proposal", key, payload);
        var replay = jdbc.queryForMap("select request_hash,response_body from post_idempotency where actor_id=? and operation=? and request_key=? for update",
                actor, "create-proposal", key);
        var cached = cached(replay, payload);
        if (cached != null) return cached;
        checkCategory(request.primaryCategoryId());
        if (request.secondaryCategoryIds() != null) request.secondaryCategoryIds().forEach(this::checkCategory);
        String id = UUID.randomUUID().toString();
        jdbc.update("insert into place_proposals(id,proposer_id,name,primary_category_id,address,latitude,longitude,cover_image_url,status) values (?,?,?,?,?,?,?,?,'PENDING')",
                id, actor, request.name().trim(), request.primaryCategoryId(), request.address() == null ? null : request.address().trim(), request.latitude(), request.longitude(), coverImageUrl);
        for (String imageId : request.imageIds()) jdbc.update("insert into proposal_images(proposal_id,media_id) values (?,?)", id, imageId);
        if (request.secondaryCategoryIds() != null) for (String category : request.secondaryCategoryIds())
            jdbc.update("insert into place_proposal_secondary_categories(proposal_id,category_id) values (?,?)", id, category);
        ProposalView result = get(id);
        jdbc.update("update post_idempotency set response_status=201,response_body=cast(? as jsonb) where actor_id=? and operation=? and request_key=?",
                json(result), actor, "create-proposal", key);
        return result;
    }

    @Transactional
    public ProposalView approve(String id, ProposalRequest.Decision request, String key) {
        return decideInternal(id, request, key);
    }

    @Transactional
    public ProposalView decide(String id, ProposalRequest.Decision request, String key) {
        return decideInternal(id, request, key);
    }

    private ProposalView decideInternal(String id, ProposalRequest.Decision request, String key) {
        String actor = actor();
        if (!admin()) throw failure(HttpStatus.FORBIDDEN, "FORBIDDEN", "Chỉ Admin được quyết định đề xuất");
        validateKey(key);
        validateDecision(request);

        String operation = "decide-proposal/" + fingerprint(id);
        String payload = fingerprint(request);
        jdbc.update("insert into post_idempotency(actor_id,operation,request_key,request_hash) values (?,?,?,?) on conflict do nothing",
                actor, operation, key, payload);
        var replay = jdbc.queryForMap("select request_hash,response_body from post_idempotency where actor_id=? and operation=? and request_key=? for update",
                actor, operation, key);
        var cachedResult = cached(replay, payload);
        if (cachedResult != null) return cachedResult;

        var locked = jdbc.query("select * from place_proposals where id=? for update",
                (rs, row) -> new ProposalRow(view(rs), rs.getString("proposer_id"), rs.getString("cover_image_url")), id)
                .stream().findFirst().orElseThrow(this::missing);
        if (!"PENDING".equals(locked.view().status())) {
            throw failure(HttpStatus.CONFLICT, "PROPOSAL_ALREADY_DECIDED", "Đề xuất đã được xử lý");
        }

        Instant now = clock.instant();
        if ("APPROVE".equals(request.decision())) {
            applyApprove(id, locked, request, actor, now);
        } else {
            applyReject(id, locked, request.reason().strip(), actor, now);
        }

        ProposalView result = get(id);
        jdbc.update("update post_idempotency set response_status=200,response_body=cast(? as jsonb) where actor_id=? and operation=? and request_key=?",
                json(result), actor, operation, key);
        return result;
    }

    private void applyApprove(String id, ProposalRow locked, ProposalRequest.Decision request, String actor, Instant now) {
        var proposal = locked.view();
        final String placeId;
        final String businessStatus;
        if (request.targetPlaceId() != null) {
            String targetPlaceId = request.targetPlaceId().strip();
            var target = jdbc.query("select id, business_status, record_status from places where id=? for update",
                    (rs, row) -> new TargetPlace(rs.getString("id"), rs.getString("business_status"), rs.getString("record_status")),
                    targetPlaceId).stream().findFirst()
                    .orElseThrow(() -> failure(HttpStatus.NOT_FOUND, "PLACE_NOT_FOUND", "Không tìm thấy địa điểm đích"));
            if (!"ACTIVE".equals(target.recordStatus())) {
                throw failure(HttpStatus.NOT_FOUND, "PLACE_NOT_FOUND", "Không tìm thấy địa điểm đích");
            }
            if ("PERMANENTLY_CLOSED".equals(target.businessStatus()) || "RELOCATED".equals(target.businessStatus())) {
                throw failure(HttpStatus.CONFLICT, "PLACE_CLOSED", "Địa điểm đích đã đóng cửa");
            }
            placeId = target.id();
            businessStatus = target.businessStatus();
            jdbc.update("update place_proposals set status='APPROVED',place_id=?,decided_at=? where id=?",
                    placeId, Timestamp.from(now), id);
        } else {
            var location = request.location();
            String address = location == null ? proposal.address() : location.address();
            Double latitude = location == null ? proposal.latitude() : location.latitude();
            Double longitude = location == null ? proposal.longitude() : location.longitude();
            if (blank(address) || address.strip().length() > 2000 || !validCoordinates(latitude, longitude)) {
                throw failure(HttpStatus.UNPROCESSABLE_ENTITY, "INVALID_LOCATION", "Cần địa chỉ và tọa độ đã xác nhận");
            }
            placeId = UUID.randomUUID().toString();
            businessStatus = "ACTIVE";
            jdbc.update("insert into places(id,name,primary_category_id,address,latitude,longitude,cover_image_url,source_proposal_id) values (?,?,?,?,?,?,?,?)",
                    placeId, proposal.name(), proposal.primaryCategoryId(), address.strip(), latitude, longitude, locked.coverImageUrl(), id);
            jdbc.update("insert into place_secondary_categories(place_id,category_id) select ?,category_id "
                    + "from place_proposal_secondary_categories where proposal_id=?", placeId, id);
            jdbc.update("update place_proposals set status='APPROVED',place_id=?,address=?,latitude=?,longitude=?,decided_at=? where id=?",
                    placeId, address.strip(), latitude, longitude, Timestamp.from(now), id);
        }

        // Process pending posts deterministically (created_at, id) so cooldown decisions are reproducible.
        var pendingPosts = lockPendingPosts(id);
        if ("TEMPORARILY_CLOSED".equals(businessStatus)
                && pendingPosts.stream().anyMatch(post -> "REVIEW".equals(post.postType()))) {
            throw failure(HttpStatus.CONFLICT, "PLACE_CLOSED", "Địa điểm đích đang tạm đóng, không nhận REVIEW mới");
        }

        boolean publishedReview = false;
        for (var post : pendingPosts) {
            if ("REVIEW".equals(post.postType())) {
                lockReview(post.authorId(), placeId);
                Optional<Instant> lastReview = lastReviewAt(post.authorId(), placeId);
                if (lastReview.isPresent()) {
                    Instant retryAt = lastReview.get().plus(REVIEW_COOLDOWN);
                    if (now.isBefore(retryAt)) {
                        int discarded = jdbc.update(
                                "update posts set publish_status='DISCARDED',discard_reason='REVIEW_COOLDOWN',"
                                        + "discard_retry_at=?,version=version+1,updated_at=? "
                                        + "where id=? and place_proposal_id=? and publish_status='PENDING_PLACE'",
                                Timestamp.from(retryAt), Timestamp.from(now), post.id(), id);
                        if (discarded == 1) {
                            enqueueNotification(
                                    deterministicEventId("PENDING_POST_DISCARDED:" + post.id()),
                                    post.authorId(), actor, "PENDING_POST_DISCARDED",
                                    "POST", post.id(), id, placeId, post.id(),
                                    "REVIEW_COOLDOWN",
                                    "Chưa đủ 30 ngày kể từ lần đánh giá trước tại địa điểm này",
                                    retryAt, now);
                        }
                        continue;
                    }
                }
                int published = jdbc.update(
                        "update posts set place_id=?,place_proposal_id=null,publish_status='PUBLISHED',"
                                + "published_at=?,version=version+1,updated_at=? "
                                + "where id=? and place_proposal_id=? and publish_status='PENDING_PLACE'",
                        placeId, Timestamp.from(now), Timestamp.from(now), post.id(), id);
                if (published == 1) {
                    publishedReview = true;
                    jdbc.update("insert into review_creation_ledger(author_id,place_id,review_post_id,created_at) values (?,?,?,?)",
                            post.authorId(), placeId, post.id(), Timestamp.from(now));
                    enqueuePostCreated(post, now);
                    enqueueNotification(
                            deterministicEventId("PENDING_POST_PUBLISHED:" + post.id()),
                            post.authorId(), actor, "PENDING_POST_PUBLISHED",
                            "POST", post.id(), id, placeId, post.id(),
                            null, null, null, now);
                }
            } else {
                int published = jdbc.update(
                        "update posts set place_id=?,place_proposal_id=null,publish_status='PUBLISHED',"
                                + "published_at=?,version=version+1,updated_at=? "
                                + "where id=? and place_proposal_id=? and publish_status='PENDING_PLACE'",
                        placeId, Timestamp.from(now), Timestamp.from(now), post.id(), id);
                if (published == 1) {
                    enqueuePostCreated(post, now);
                    enqueueNotification(
                            deterministicEventId("PENDING_POST_PUBLISHED:" + post.id()),
                            post.authorId(), actor, "PENDING_POST_PUBLISHED",
                            "POST", post.id(), id, placeId, post.id(),
                            null, null, null, now);
                }
            }
        }

        if (publishedReview) {
            if (summaries != null) {
                summaries.recalculateRatingSummary(placeId);
                summaries.recalculateAttributeSummary(placeId);
            } else if (isPostgres()) {
                var fallback = new PlaceSummaryRepository(jdbc, "");
                fallback.recalculateRatingSummary(placeId);
                fallback.recalculateAttributeSummary(placeId);
            }
        }

        enqueueNotification(
                deterministicEventId("PLACE_PROPOSAL_APPROVED:" + id),
                locked.proposerId(), actor, "PLACE_PROPOSAL_APPROVED",
                "PLACE", placeId, id, placeId, null,
                null, null, null, now);
    }

    private void applyReject(String id, ProposalRow locked, String reason, String actor, Instant now) {
        jdbc.update("update place_proposals set status='REJECTED',rejection_reason=?,decided_at=? where id=?",
                reason, Timestamp.from(now), id);
        var pendingPosts = lockPendingPosts(id);
        for (var post : pendingPosts) {
            int discarded = jdbc.update(
                    "update posts set publish_status='DISCARDED',discard_reason='PROPOSAL_REJECTED',"
                            + "discard_retry_at=null,version=version+1,updated_at=? "
                            + "where id=? and place_proposal_id=? and publish_status='PENDING_PLACE'",
                    Timestamp.from(now), post.id(), id);
            if (discarded == 1) {
                enqueueNotification(
                        deterministicEventId("PENDING_POST_DISCARDED:" + post.id()),
                        post.authorId(), actor, "PENDING_POST_DISCARDED",
                        "POST", post.id(), id, null, post.id(),
                        "PROPOSAL_REJECTED", reason, null, now);
            }
        }
        enqueueNotification(
                deterministicEventId("PLACE_PROPOSAL_REJECTED:" + id),
                locked.proposerId(), actor, "PLACE_PROPOSAL_REJECTED",
                "PLACE_PROPOSAL", id, id, null, null,
                "PROPOSAL_REJECTED", reason, null, now);
    }

    private List<PendingPost> lockPendingPosts(String proposalId) {
        return jdbc.query(
                "select id, author_id, post_type, privacy from posts "
                        + "where place_proposal_id=? and publish_status='PENDING_PLACE' "
                        + "order by created_at asc, id asc for update",
                (rs, row) -> new PendingPost(rs.getString("id"), rs.getString("author_id"),
                        rs.getString("post_type"), rs.getString("privacy")),
                proposalId);
    }

    private Optional<Instant> lastReviewAt(String authorId, String placeId) {
        return jdbc.query(
                "select max(ts) from ("
                        + "select created_at as ts from review_creation_ledger where author_id=? and place_id=? "
                        + "union all "
                        + "select p.published_at as ts from posts p "
                        + "where p.author_id=? and p.place_id=? and p.post_type='REVIEW' "
                        + "and p.publish_status='PUBLISHED' and p.published_at is not null "
                        + "and not exists (select 1 from review_creation_ledger l where l.review_post_id=p.id)"
                        + ") cooldown_sources",
                (rs, row) -> rs.getTimestamp(1) == null ? null : rs.getTimestamp(1).toInstant(),
                authorId, placeId, authorId, placeId)
                .stream().filter(Objects::nonNull).findFirst();
    }

    private void lockReview(String authorId, String placeId) {
        if (isPostgres()) {
            jdbc.query("select pg_advisory_xact_lock(hashtextextended(?, 0))",
                    rs -> {}, "review:" + authorId + ":" + placeId);
        }
    }

    private boolean isPostgres() {
        Boolean cached = postgresDatabase;
        if (cached != null) return cached;
        boolean detected = Boolean.TRUE.equals(jdbc.execute((Connection conn) ->
                conn.getMetaData().getDatabaseProductName().toLowerCase(Locale.ROOT).contains("postgresql")));
        postgresDatabase = detected;
        return detected;
    }

    private void enqueuePostCreated(PendingPost post, Instant now) {
        UUID eventId = deterministicEventId("POST_CREATED:" + post.id());
        var event = new PostCreatedEvent(post.id(), post.authorId(), null, null, post.privacy(), now);
        jdbc.update("insert into post_outbox(event_id,event_type,aggregate_id,payload) values (?,?,?,cast(? as jsonb)) on conflict do nothing",
                eventId, "POST_CREATED", post.id(), json(event));
    }

    private void enqueueNotification(UUID eventId, String recipientId, String actorId, String notificationType,
                                     String targetType, String targetId, String proposalId, String placeId,
                                     String postId, String reasonCode, String reason, Instant retryAt, Instant now) {
        var event = new PlaceProposalNotificationEvent(
                eventId.toString(), recipientId, actorId, notificationType,
                targetType, targetId, proposalId, placeId, postId,
                reasonCode, reason, retryAt, now);
        jdbc.update("insert into post_outbox(event_id,event_type,aggregate_id,payload) values (?,?,?,cast(? as jsonb)) on conflict do nothing",
                eventId, "PLACE_PROPOSAL_NOTIFICATION", targetId, json(event));
    }

    private UUID deterministicEventId(String key) {
        return UUID.nameUUIDFromBytes(key.getBytes(StandardCharsets.UTF_8));
    }

    private void validateDecision(ProposalRequest.Decision request) {
        if (request == null || blank(request.decision())) {
            throw failure(HttpStatus.UNPROCESSABLE_ENTITY, "VALIDATION_ERROR", "Cần quyết định APPROVE hoặc REJECT");
        }
        if ("APPROVE".equals(request.decision())) {
            if (request.reason() != null) {
                throw failure(HttpStatus.UNPROCESSABLE_ENTITY, "VALIDATION_ERROR", "Không gửi lý do từ chối khi phê duyệt");
            }
            if (request.targetPlaceId() != null) {
                if (request.targetPlaceId().isBlank()) {
                    throw failure(HttpStatus.UNPROCESSABLE_ENTITY, "INVALID_PLACE_REFERENCE", "targetPlaceId không hợp lệ");
                }
                if (request.location() != null) {
                    throw failure(HttpStatus.UNPROCESSABLE_ENTITY, "VALIDATION_ERROR", "Không gửi location khi liên kết vào địa điểm đã tồn tại");
                }
            } else if (request.location() != null) {
                var loc = request.location();
                if (blank(loc.address()) || loc.address().strip().length() > 2000 || !validCoordinates(loc.latitude(), loc.longitude())) {
                    throw failure(HttpStatus.UNPROCESSABLE_ENTITY, "INVALID_LOCATION", "Cần địa chỉ và tọa độ đã xác nhận");
                }
            }
            return;
        }
        if ("REJECT".equals(request.decision())) {
            if (blank(request.reason()) || request.reason().strip().length() > 2000) {
                throw failure(HttpStatus.UNPROCESSABLE_ENTITY, "VALIDATION_ERROR", "Cần lý do từ chối đề xuất");
            }
            if (request.location() != null || request.targetPlaceId() != null) {
                throw failure(HttpStatus.UNPROCESSABLE_ENTITY, "VALIDATION_ERROR", "Không gửi vị trí hoặc địa điểm đích khi từ chối");
            }
            return;
        }
        throw failure(HttpStatus.UNPROCESSABLE_ENTITY, "VALIDATION_ERROR", "Quyết định chỉ chấp nhận APPROVE hoặc REJECT");
    }

    private void validateKey(String key) {
        if (key == null || key.isBlank() || key.length() > 128) {
            throw failure(HttpStatus.BAD_REQUEST, "INVALID_REQUEST", "Idempotency-Key phải dài 1–128 ký tự");
        }
    }

    private ProposalView cached(Map<String, Object> row, String payload) {
        if (!payload.equals(row.get("request_hash")))
            throw failure(HttpStatus.CONFLICT, "IDEMPOTENCY_CONFLICT", "Khóa đã dùng cho dữ liệu khác");
        Object rawBody = row.get("response_body");
        if (rawBody == null) return null;
        try {
            String raw = rawBody instanceof byte[] bytes
                    ? new String(bytes, StandardCharsets.UTF_8)
                    : rawBody.toString();
            var tree = mapper.readTree(raw);
            if (tree.isTextual()) {
                return mapper.readValue(tree.textValue(), ProposalView.class);
            }
            return mapper.treeToValue(tree, ProposalView.class);
        } catch (JsonProcessingException ex) { throw new IllegalStateException(ex); }
    }

    private String checkImages(ProposalRequest request, String actor) {
        String coverImageUrl = null;
        for (int i = 0; i < request.imageIds().size(); i++) {
            String imageId = request.imageIds().get(i);
            ProposalMediaClient.Media image;
            try {
                var response = media.get(imageId);
                image = response != null && response.success() ? response.data() : null;
            } catch (FeignException.NotFound ex) {
                throw failure(HttpStatus.UNPROCESSABLE_ENTITY, "INVALID_MEDIA", "Ảnh không tồn tại");
            } catch (RuntimeException ex) {
                for (Throwable cause = ex; cause != null; cause = cause.getCause()) {
                    if (cause instanceof FeignException f && f.status() == 404)
                        throw failure(HttpStatus.UNPROCESSABLE_ENTITY, "INVALID_MEDIA", "Ảnh không tồn tại");
                }
                throw failure(HttpStatus.SERVICE_UNAVAILABLE, "MEDIA_UNAVAILABLE", "Chưa xác minh được ảnh, vui lòng thử lại");
            }
            if (image == null || !imageId.equals(image.id()) || !Set.of("image/jpeg", "image/png", "image/gif", "image/webp").contains(Objects.toString(image.contentType(), "")))
                throw failure(HttpStatus.UNPROCESSABLE_ENTITY, "INVALID_MEDIA", "Đề xuất chỉ nhận ảnh đã tải lên hợp lệ");
            if (!actor.equals(image.ownerId()))
                throw failure(HttpStatus.FORBIDDEN, "FORBIDDEN", "Bạn không có quyền sử dụng ảnh này");
            if (i == 0) {
                coverImageUrl = normalizeCoverImageUrl(image.url());
            }
        }
        return coverImageUrl;
    }

    private static String normalizeCoverImageUrl(String raw) {
        if (raw == null) return null;
        String trimmed = raw.trim();
        if (trimmed.isEmpty() || trimmed.length() > 2048) return null;
        if (trimmed.startsWith("/api/media/") || trimmed.startsWith("https://") || trimmed.startsWith("http://")) {
            return trimmed;
        }
        return null;
    }

    @Transactional(readOnly = true)
    public ProposalView get(String id) {
        String actor = actor();
        var rows = jdbc.query("select * from place_proposals where id=?", (rs, n) -> {
            if (!admin() && !actor.equals(rs.getString("proposer_id"))) throw missing();
            return view(rs);
        }, id);
        if (rows.isEmpty()) throw missing();
        return details(rows).get(0);
    }

    @Transactional(readOnly = true)
    public List<ProposalView> pending(int page, int size) {
        actor();
        if (!admin()) throw failure(HttpStatus.FORBIDDEN, "FORBIDDEN", "Chỉ Admin được xem hàng chờ");
        if (page < 0 || size < 1 || size > 100) throw failure(HttpStatus.BAD_REQUEST, "INVALID_REQUEST", "Phân trang không hợp lệ");
        return details(jdbc.query("select * from place_proposals where status='PENDING' order by created_at,id limit ? offset ?",
                (rs, n) -> view(rs), size, (long)page * size));
    }

    /** The caller's proposals filtered by optional status (PENDING/APPROVED/REJECTED), newest first. */
    @Transactional(readOnly = true)
    public List<ProposalView> mine(String status, int page, int size) {
        String actor = actor();
        if (page < 0 || size < 1 || size > 100) {
            throw failure(HttpStatus.BAD_REQUEST, "INVALID_REQUEST", "Phân trang không hợp lệ");
        }
        String normalizedStatus = null;
        if (status != null && !status.isBlank()) {
            normalizedStatus = status.trim().toUpperCase(Locale.ROOT);
            if (!Set.of("PENDING", "APPROVED", "REJECTED").contains(normalizedStatus)) {
                throw failure(HttpStatus.BAD_REQUEST, "INVALID_REQUEST", "Trạng thái đề xuất không hợp lệ");
            }
        }
        List<ProposalView> rows = normalizedStatus == null
                ? jdbc.query("select * from place_proposals where proposer_id=? order by created_at desc, id desc limit ? offset ?",
                        (rs, n) -> view(rs), actor, size, (long) page * size)
                : jdbc.query("select * from place_proposals where proposer_id=? and status=? order by created_at desc, id desc limit ? offset ?",
                        (rs, n) -> view(rs), actor, normalizedStatus, size, (long) page * size);
        return details(rows);
    }

    /** The caller's own PENDING proposals, newest first — the targets a SHARE/REVIEW may wait on. */
    @Transactional(readOnly = true)
    public List<ProposalView> minePending(int page, int size) {
        String actor = actor();
        if (page < 0 || size < 1 || size > 100) throw failure(HttpStatus.BAD_REQUEST, "INVALID_REQUEST", "Phân trang không hợp lệ");
        return details(jdbc.query("select * from place_proposals where proposer_id=? and status='PENDING' "
                        + "order by created_at desc,id limit ? offset ?",
                (rs, n) -> view(rs), actor, size, (long)page * size));
    }

    private ProposalView view(ResultSet rs) throws SQLException {
        String id = rs.getString("id");
        return new ProposalView(id, rs.getString("status"), rs.getString("name"), rs.getString("primary_category_id"),
                List.of(), List.of(),
                rs.getString("address"), (Double)rs.getObject("latitude"), (Double)rs.getObject("longitude"),
                rs.getTimestamp("created_at").toInstant(), rs.getString("place_id"), rs.getString("rejection_reason"));
    }
    private List<ProposalView> details(List<ProposalView> rows) {
        if (rows.isEmpty()) return rows;
        var ids = rows.stream().map(ProposalView::id).toList();
        var categories = children("place_proposal_secondary_categories", "category_id", ids);
        var images = children("proposal_images", "media_id", ids);
        return rows.stream().map(row -> new ProposalView(row.id(), row.status(), row.name(), row.primaryCategoryId(),
                categories.getOrDefault(row.id(), List.of()), images.getOrDefault(row.id(), List.of()),
                row.address(), row.latitude(), row.longitude(), row.createdAt(), row.placeId(), row.rejectionReason())).toList();
    }
    private Map<String, List<String>> children(String table, String column, List<String> ids) {
        var result = new HashMap<String, List<String>>();
        new NamedParameterJdbcTemplate(jdbc).query("select proposal_id," + column + " from " + table
                + " where proposal_id in (:ids) order by proposal_id," + column, Map.of("ids", ids),
                (RowCallbackHandler) rs -> result.computeIfAbsent(rs.getString(1), key -> new ArrayList<>()).add(rs.getString(2)));
        return result;
    }
    private void validate(ProposalRequest r) {
        if (r == null || blank(r.name()) || r.name().trim().length() > 255 || blank(r.primaryCategoryId()) || r.imageIds() == null || r.imageIds().isEmpty() || r.imageIds().size() > 20 || !uniqueIds(r.imageIds())
                || r.secondaryCategoryIds() != null && !uniqueIds(r.secondaryCategoryIds()))
            throw failure(HttpStatus.UNPROCESSABLE_ENTITY, "INVALID_PROPOSAL", "Cần tên, lĩnh vực và 1–20 ảnh hợp lệ không trùng");
        if (r.secondaryCategoryIds() != null && r.secondaryCategoryIds().contains(r.primaryCategoryId()))
            throw failure(HttpStatus.UNPROCESSABLE_ENTITY, "INVALID_CATEGORY", "Lĩnh vực phụ không được trùng lĩnh vực chính");
        boolean lat = r.latitude() != null, lon = r.longitude() != null;
        if (lat != lon || lat && !validCoordinates(r.latitude(), r.longitude())
                || blank(r.address()) && !lat || r.address() != null && r.address().isBlank())
            throw failure(HttpStatus.UNPROCESSABLE_ENTITY, "INVALID_LOCATION", "Cần địa chỉ hoặc cặp tọa độ hợp lệ");
    }
    private boolean validCoordinates(Double latitude, Double longitude) {
        return latitude != null && longitude != null && Double.isFinite(latitude) && Double.isFinite(longitude)
                && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180;
    }
    private boolean uniqueIds(List<String> ids) { return ids.stream().noneMatch(this::blank) && new HashSet<>(ids).size() == ids.size(); }
    private boolean blank(String s) { return s == null || s.isBlank(); }
    private void checkCategory(String id) {
        if (jdbc.queryForObject("select count(*) from categories where id=?", Integer.class, id) == 0)
            throw failure(HttpStatus.UNPROCESSABLE_ENTITY, "INVALID_CATEGORY", "Lĩnh vực không tồn tại");
    }
    private String actor() {
        String id = CurrentUserContext.getUserId();
        if (blank(id)) throw failure(HttpStatus.UNAUTHORIZED, "UNAUTHENTICATED", "Yêu cầu đăng nhập");
        return id;
    }
    private boolean admin() { return CurrentUserContext.getRoles() != null && CurrentUserContext.getRoles().contains("ADMIN"); }
    private ProposalFailure missing() { return failure(HttpStatus.NOT_FOUND, "PROPOSAL_NOT_FOUND", "Không tìm thấy đề xuất"); }
    private ProposalFailure failure(HttpStatus status, String code, String message) { return new ProposalFailure(status, code, message); }
    private String fingerprint(Object request) {
        try {
            return java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256")
                    .digest(json(request).getBytes(StandardCharsets.UTF_8)));
        } catch (java.security.NoSuchAlgorithmException ex) { throw new IllegalStateException(ex); }
    }
    private String json(Object value) {
        try { return mapper.writeValueAsString(value); }
        catch (JsonProcessingException ex) { throw new IllegalStateException(ex); }
    }

    private record ProposalRow(ProposalView view, String proposerId, String coverImageUrl) {}
    private record TargetPlace(String id, String businessStatus, String recordStatus) {}
    private record PendingPost(String id, String authorId, String postType, String privacy) {}
}
