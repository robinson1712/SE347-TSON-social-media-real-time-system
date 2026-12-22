package com.socialapp.post.service;

import com.socialapp.common.enums.Privacy;
import com.socialapp.common.dto.ContentAccessResponse;
import com.socialapp.common.event.KafkaTopics;
import com.socialapp.common.event.PostCreatedEvent;
import com.socialapp.common.event.ReactionEvent;
import com.socialapp.common.event.PostTaggedEvent;
import com.socialapp.common.exception.ApiException;
import com.socialapp.common.exception.BadRequestException;
import com.socialapp.common.exception.ForbiddenException;
import com.socialapp.common.exception.ResourceNotFoundException;
import com.socialapp.common.exception.ServiceUnavailableException;
import com.socialapp.common.exception.UnauthorizedException;
import com.socialapp.common.moderation.ProfanityFilter;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.post.client.FanpageAuthorizationClient;
import com.socialapp.post.client.UserServiceClient;
import com.socialapp.post.dto.CreatePostRequest;
import com.socialapp.post.dto.ShareRequest;
import com.socialapp.post.dto.UpdatePostRequest;
import com.socialapp.post.entity.Post;
import com.socialapp.post.repository.PostRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.Pageable;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

@Slf4j
@Service
@RequiredArgsConstructor
public class PostService {

    private final PostRepository postRepository;
    private final KafkaTemplate<String, Object> kafkaTemplate;
    private final UserServiceClient userServiceClient;
    private final FanpageAuthorizationClient fanpageAuthorizationClient;

    @org.springframework.beans.factory.annotation.Autowired
    private com.socialapp.post.client.PostRelationshipClient typedRelationships;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private com.socialapp.post.client.FanpagePlaceAccessClient fanpagePlaceAccess;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private com.socialapp.post.repository.FanpagePlaceRepository fanpagePlaceRepository;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private com.socialapp.post.client.PostAuthorDisplayNameClient authorDisplayNames;

    void setAuthorDisplayNames(com.socialapp.post.client.PostAuthorDisplayNameClient authorDisplayNames) {
        this.authorDisplayNames = authorDisplayNames;
    }

    public Post createPost(CreatePostRequest request) {
        String authorId = CurrentUserContext.getUserId();
        if (authorId == null || authorId.isBlank()) {
            throw new UnauthorizedException("Authentication required");
        }
        // Groups are outside the P0 scope (group-service was removed);
        // new group-targeted posts are rejected instead of silently going public.
        if (request.groupId() != null) {
            throw new BadRequestException("Group posts are no longer supported");
        }
        if (request.pageId() != null && request.pageId().isBlank()) {
            throw new BadRequestException("Container id cannot be blank");
        }
        boolean hasContent = request.content() != null && !request.content().isBlank();
        boolean hasMedia = request.mediaUrls() != null && !request.mediaUrls().isEmpty();
        if (!hasContent && !hasMedia) {
            throw new BadRequestException("A post requires at least content or media");
        }
        rejectIfProfane(request.content());

        Privacy privacy = request.privacy() != null ? request.privacy() : Privacy.PUBLIC;
        validatePrivacyAudience(privacy, request.customAudienceUserIds());

        authorizeContainerPost(request, authorId);
        Post post = Post.builder()
                .authorId(authorId)
                .content(request.content())
                .mediaUrls(request.mediaUrls() != null ? request.mediaUrls() : Collections.emptyList())
                .privacy(privacy)
                .customAudienceUserIds(request.customAudienceUserIds() != null ? request.customAudienceUserIds() : Collections.emptyList())
                .taggedUserIds(request.taggedUserIds() != null ? request.taggedUserIds() : Collections.emptyList())
                .pageId(request.pageId())
                .build();

        Post saved = postRepository.save(post);

        PostCreatedEvent event = new PostCreatedEvent(
                saved.getId(), saved.getAuthorId(), saved.getGroupId(), saved.getPageId(),
                saved.getPrivacy().name(), Instant.now());
        kafkaTemplate.send(KafkaTopics.POST_CREATED, saved.getId(), event);

        if (request.taggedUserIds() != null) {
            request.taggedUserIds().forEach(taggedUserId -> publishTagged(saved.getId(), authorId, taggedUserId));
        }

        return saved;
    }

    private void authorizeContainerPost(CreatePostRequest request, String authorId) {
        if (request.pageId() != null && !request.pageId().isBlank()) {
            boolean allowed;
            try {
                allowed = fanpageAuthorizationClient.canManagePosts(request.pageId(), authorId);
            } catch (ApiException ex) {
                throw ex;
            } catch (RuntimeException ex) {
                log.warn("fanpage-service authorization unavailable for page={} author={}: {}",
                        request.pageId(), authorId, ex.toString());
                throw new ServiceUnavailableException("Fanpage authorization is temporarily unavailable, please retry");
            }
            if (!allowed) {
                throw new ForbiddenException("Only a current page manager may create a page post");
            }
        }
    }

    /**
     * Raw, unenforced fetch — used internally (update/delete/pin ownership checks,
     * sharePost's source lookup) and by the {@code GET /api/posts/{id}} endpoint,
     * which is also called service-to-service via Feign (e.g. comment-service
     * resolving a post's owner). Those internal calls carry no viewer identity
     * (X-User-Id is only set by api-gateway, not propagated across Feign calls),
     * so enforcing privacy here would incorrectly block them. Visibility is
     * instead enforced on the human-browsing list endpoints below
     * (getPostsByAuthor/ByPage) and in sharePost, which are never
     * Feign-called by another service.
     */
    public Post getPost(String id) {
        return postRepository.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("Post not found: " + id));
    }

    /** Public single-item reads hide inaccessible posts as not found. */
    public Post getVisiblePost(String id, String viewerId) {
        Post post = getPost(id);
        if (!canView(post, blankToNull(viewerId))) {
            throw new ResourceNotFoundException("Post not found");
        }
        return post;
    }

    /** Public batch reads return only items the current viewer may read. */
    public List<Post> getVisiblePostsByIds(List<String> ids, String viewerId) {
        String viewer = blankToNull(viewerId);
        return postRepository.findByIdIn(ids).stream()
                .filter(post -> canView(post, viewer))
                .toList();
    }

    public Page<Post> getPublishedPostsAtPlace(String placeId, String viewerId, String postType, Pageable pageable) {
        return visiblePage(scan -> postType == null
                ? postRepository.findByPlaceIdAndPublishStatus(placeId, "PUBLISHED", scan)
                : postRepository.findByPlaceIdAndPublishStatusAndPostType(placeId, "PUBLISHED", postType, scan),
                pageable, blankToNull(viewerId));
    }

    /**
     * Place feed projection (PB-02 / PB-63 AC6):
     * - PUBLIC posts and authorized FRIENDS posts (author or ACCEPTED friend, not blocked) return FULL projection.
     * - REVIEW FRIENDS viewed by Guest/Stranger/Follow-only (not blocked, not Friend) returns ANONYMOUS_READ_ONLY
     *   with author=null, authorDisplay="Người dùng ẩn danh", no authorId/mediaUrls, and all interaction permissions false.
     * - SHARE FRIENDS outside author/Friend and any content from a blocked author are omitted.
     */
    public Page<Map<String, Object>> getPublishedPlacePostProjections(
            String placeId, String viewerId, String postType, boolean placeInteractive, Pageable pageable) {
        return getPublishedPlacePostProjections(placeId, viewerId, postType, placeInteractive, pageable, null);
    }

    /**
     * PB-31 AC3: with {@code actingFanpageId} the list is read in the Fanpage's context, never
     * the manager's personal one. Only the Official Fanpage of this Place sees the author of a
     * FRIENDS REVIEW; any other Fanpage reads like a Stranger (anonymous REVIEW, no FRIENDS SHARE).
     * The Fanpage is a reader only: every interaction permission is false.
     */
    public Page<Map<String, Object>> getPublishedPlacePostProjections(String placeId, String viewerId, String postType,
            boolean placeInteractive, Pageable pageable, String actingFanpageId) {
        boolean fanpageContext = actingFanpageId != null && !actingFanpageId.isBlank();
        boolean officialFanpage = false;
        if (fanpageContext) {
            String user = blankToNull(viewerId);
            if (user == null) throw new UnauthorizedException("Authentication required");
            com.socialapp.post.client.FanpagePlaceAccessClient.PlaceAccess access;
            try {
                access = fanpagePlaceAccess == null ? null : fanpagePlaceAccess.get(actingFanpageId, placeId, user);
            } catch (RuntimeException failure) {
                access = null;
            }
            if (access == null || !access.manager()) throw new ForbiddenException("You do not manage this Fanpage");
            officialFanpage = access.officialForPlace();
            placeInteractive = false;
        }
        // PB40-02: what a viewer may read depends on Block and friendship, so it cannot be filtered in SQL.
        // Like visiblePage(), project up to VISIBLE_SCAN_LIMIT candidates in the requested order, then page
        // and count only the projections actually returned: totalElements never includes a Blocked post or
        // a FRIENDS SHARE the viewer cannot read (an anonymous FRIENDS REVIEW is still returned and counted).
        Pageable scan = org.springframework.data.domain.PageRequest.of(0, VISIBLE_SCAN_LIMIT, pageable.getSort());
        Page<Post> page = postType == null
                ? postRepository.findByPlaceIdAndPublishStatus(placeId, "PUBLISHED", scan)
                : postRepository.findByPlaceIdAndPublishStatusAndPostType(placeId, "PUBLISHED", postType, scan);
        String viewer = blankToNull(viewerId);
        Map<String, Optional<com.socialapp.post.client.PostRelationshipClient.Relationship>> relCache = new HashMap<>();
        List<Map<String, Object>> projected = new ArrayList<>();
        for (Post post : page.getContent()) {
            if (postRepository.isUnpublished(post.getId())) {
                continue;
            }
            boolean owner = !fanpageContext && viewer != null && post.getAuthorId().equals(viewer);
            if (!owner && post.getGroupId() != null && !post.getGroupId().isBlank()) {
                continue;
            }
            boolean blocked = false;
            boolean friends = owner;
            if (!owner && viewer != null) {
                if (typedRelationships != null) {
                    var relationship = resolveRelationshipCached(post.getAuthorId(), viewer, relCache);
                    if (relationship == null || relationship.blocked()) {
                        blocked = true;
                    } else {
                        friends = relationship.friends();
                    }
                } else {
                    friends = userServiceClient != null
                            && userServiceClient.getFriendIds(post.getAuthorId()).contains(viewer);
                }
            }
            if (!owner && blocked) {
                continue;
            }
            if (fanpageContext) {
                // A Fanpage has no personal friendships; only the branch's Official Fanpage sees REVIEW authors.
                friends = officialFanpage && "REVIEW".equals(post.getPostType());
            }
            boolean fullVisible = owner || switch (post.getPrivacy()) {
                case PUBLIC -> true;
                case PRIVATE -> false;
                case FRIENDS -> friends;
                case CUSTOM -> !fanpageContext && viewer != null && post.getCustomAudienceUserIds().contains(viewer);
            };
            if (fullVisible) {
                boolean interactive = viewer != null && placeInteractive;
                // PB-21: a personal account that reads a REVIEW in full may rate it, except its author.
                boolean canRate = interactive && !owner && "REVIEW".equals(post.getPostType());
                projected.add(toFullPlaceProjection(post, interactive, canRate));
            } else if (post.getPrivacy() == Privacy.FRIENDS && "REVIEW".equals(post.getPostType())) {
                projected.add(toAnonymousReviewProjection(post));
            }
        }
        List<Map<String, Object>> content = projected;
        if (pageable.isPaged()) {
            int from = (int) Math.min(pageable.getOffset(), projected.size());
            int to = Math.min(from + pageable.getPageSize(), projected.size());
            content = new ArrayList<>(projected.subList(from, to));
        }
        attachOfficialReplies(content);
        attachAuthorDisplayNames(content);
        return new PageImpl<>(content, pageable, projected.size());
    }

    private void attachAuthorDisplayNames(List<Map<String, Object>> projected) {
        if (authorDisplayNames == null || projected.isEmpty()) {
            return;
        }
        List<String> authorIds = projected.stream()
                .filter(item -> "FULL".equals(item.get("accessMode")))
                .map(item -> item.get("authorId"))
                .filter(id -> id instanceof String s && !s.isBlank())
                .map(id -> ((String) id).trim())
                .distinct()
                .toList();
        if (authorIds.isEmpty()) {
            return;
        }
        Map<String, String> fetched;
        try {
            fetched = authorDisplayNames.getDisplayNames(String.join(",", authorIds));
        } catch (RuntimeException ex) {
            return;
        }
        if (fetched == null || fetched.isEmpty()) {
            return;
        }
        for (Map<String, Object> item : projected) {
            if (!"FULL".equals(item.get("accessMode"))) {
                continue;
            }
            Object rawAuthorId = item.get("authorId");
            if (!(rawAuthorId instanceof String authorId) || authorId.isBlank()) {
                continue;
            }
            String displayName = fetched.get(authorId.trim());
            if (displayName != null && !displayName.isBlank()) {
                Map<String, Object> author = new LinkedHashMap<>();
                author.put("id", authorId);
                author.put("displayName", displayName.trim());
                item.put("author", author);
            }
        }
    }

    /**
     * PB-32 AC4: every reader of a REVIEW at the Place, including an outsider reading a FRIENDS
     * REVIEW anonymously, sees the Official Fanpage reply. It names the Fanpage only, never the
     * manager's account, and adds no interaction permission.
     */
    private void attachOfficialReplies(List<Map<String, Object>> projected) {
        if (fanpagePlaceRepository == null || projected.isEmpty()) {
            return;
        }
        List<String> reviewIds = projected.stream()
                .filter(item -> "REVIEW".equals(item.get("postType")))
                .map(item -> (String) item.get("postId"))
                .toList();
        if (reviewIds.isEmpty()) {
            return;
        }
        Map<String, Map<String, Object>> replies = fanpagePlaceRepository.repliesFor(reviewIds);
        for (Map<String, Object> item : projected) {
            Map<String, Object> reply = replies.get((String) item.get("postId"));
            if (reply != null) {
                Map<String, Object> view = new LinkedHashMap<>(FanpagePlaceService.replyView(reply));
                view.remove("reviewId");
                view.remove("placeId");
                item.put("officialReply", view);
                item.put("fanpageReplies", List.of(FanpagePlaceService.webReplyView(reply)));
            }
        }
    }

    private Map<String, Object> toFullPlaceProjection(Post post, boolean interactive, boolean canRate) {
        Map<String, Object> item = new LinkedHashMap<>();
        item.put("id", post.getId());
        item.put("postId", post.getId());
        if (post.getPostType() != null) {
            item.put("postType", post.getPostType());
        }
        item.put("visibility", post.getPrivacy().name());
        if (post.getPlaceId() != null) {
            item.put("placeId", post.getPlaceId());
        }
        item.put("publishStatus", "PUBLISHED");
        if (post.getPublishedAt() != null) {
            item.put("publishedAt", post.getPublishedAt().toString());
        }
        item.put("accessMode", "FULL");
        item.put("author", Map.of("id", post.getAuthorId()));
        item.put("authorId", post.getAuthorId());
        if (post.getContent() != null) {
            item.put("content", post.getContent());
        }
        item.put("mediaUrls", post.getMediaUrls() != null ? post.getMediaUrls() : Collections.emptyList());
        item.put("permissions", Map.of(
                "canViewAuthor", true,
                "canReact", interactive,
                "canComment", interactive,
                "canRate", canRate));
        return item;
    }

    private Map<String, Object> toAnonymousReviewProjection(Post post) {
        Map<String, Object> item = new LinkedHashMap<>();
        item.put("postId", post.getId());
        item.put("postType", "REVIEW");
        item.put("visibility", "FRIENDS");
        item.put("placeId", post.getPlaceId());
        item.put("accessMode", "ANONYMOUS_READ_ONLY");
        item.put("author", null);
        item.put("authorDisplay", "Người dùng ẩn danh");
        if (post.getContent() != null) {
            item.put("content", post.getContent());
        }
        item.put("publishStatus", "PUBLISHED");
        item.put("permissions", Map.of(
                "canViewAuthor", false,
                "canReact", false,
                "canComment", false,
                "canRate", false));
        return item;
    }


    /**
     * Private Feign endpoint used by comment-service and reaction-service. Reading and
     * interacting are reported separately (PB-50): history at a closed Place stays readable
     * while callers refuse new writes with 409 PLACE_CLOSED. The Place status is read on
     * every call, i.e. at the moment the caller is about to write.
     *
     * <p>PB-64: a published FRIENDS REVIEW at a Place that an outsider (Guest, Stranger,
     * Follow-only; never a blocked user) may only read anonymously there is reported as
     * {@code anonymousReadOnly} with the owner withheld, so comment and reaction services can
     * show its history without the author and refuse every new interaction. Whoever cannot
     * read the post at all does not learn its owner either.
     */
    public ContentAccessResponse commentAccess(String id, String viewerId) {
        String viewer = blankToNull(viewerId);
        Post post = postRepository.findById(id).orElse(null);
        if (post == null) {
            return new ContentAccessResponse(false, false, null);
        }
        boolean closed = postRepository.isInteractionClosed(id);
        if (canView(post, viewer)) {
            return new ContentAccessResponse(true, true, post.getAuthorId(), closed, false);
        }
        return new ContentAccessResponse(true, false, null, closed, readsAnonymouslyAtPlace(post, viewer));
    }

    /** Same rule as the Place feed: an unblocked outsider sees a published FRIENDS REVIEW anonymously. */
    private boolean readsAnonymouslyAtPlace(Post post, String viewer) {
        if (post.getPrivacy() != Privacy.FRIENDS || !"REVIEW".equals(post.getPostType())
                || post.getPlaceId() == null || postRepository.isUnpublished(post.getId())) {
            return false;
        }
        if (viewer == null) return true;
        if (post.getAuthorId().equals(viewer) || typedRelationships == null) return false;
        var relationship = resolveRelationship(post.getAuthorId(), viewer);
        return relationship != null && !relationship.blocked();
    }

    /**
     * PB-52: may this viewer (null or blank = Guest) read a media file right now? Media follows the Post:
     * it is granted only when the viewer may read some published Post of the owner that carries this URL
     * in full (PUBLIC, own Post, Friend of a FRIENDS Post, no Block). The anonymous projection of a FRIENDS
     * REVIEW carries no media, so outsiders never get its files. Checked on every request, so a Block, an
     * unfriend or a visibility change takes effect on the next read of an old URL.
     */
    public boolean canReadMedia(String mediaUrl, String ownerId, String viewerId) {
        if (mediaUrl == null || ownerId == null) return false;
        if (postRepository.existsVisiblePlaceCoverImage(mediaUrl)) return true;
        String viewer = blankToNull(viewerId);
        return postRepository.findOwnedMediaPosts(mediaUrl, ownerId).stream().anyMatch(post -> canView(post, viewer));
    }

    private String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value;
    }

    public Post updatePost(String id, UpdatePostRequest request) {
        Post post = getPost(id);
        String currentUserId = CurrentUserContext.getUserId();
        if (!post.getAuthorId().equals(currentUserId)) {
            throw new ForbiddenException("Only the author can update this post");
        }
        if (postRepository.isPlaceLinked(id)) {
            throw new PostPayloadFailure(409, "USE_TYPED_PATCH", "Place-linked Posts must be updated through their typed PATCH endpoint");
        }
        if (request.content() != null) {
            rejectIfProfane(request.content());
            post.setContent(request.content());
        }
        if (request.mediaUrls() != null) {
            post.setMediaUrls(request.mediaUrls());
        }
        if (request.privacy() != null) {
            post.setPrivacy(request.privacy());
        }
        if (request.customAudienceUserIds() != null) {
            post.setCustomAudienceUserIds(request.customAudienceUserIds());
        }
        validatePrivacyAudience(post.getPrivacy(), post.getCustomAudienceUserIds());

        Set<String> newlyTagged = Collections.emptySet();
        if (request.taggedUserIds() != null) {
            newlyTagged = new HashSet<>(request.taggedUserIds());
            newlyTagged.removeAll(post.getTaggedUserIds());
            post.setTaggedUserIds(request.taggedUserIds());
        }

        post.setUpdatedAt(Instant.now());
        Post saved = postRepository.save(post);

        newlyTagged.forEach(taggedUserId -> publishTagged(saved.getId(), saved.getAuthorId(), taggedUserId));

        return saved;
    }

    public void deletePost(String id) {
        Post post = getPost(id);
        String currentUserId = CurrentUserContext.getUserId();
        if (!post.getAuthorId().equals(currentUserId)) {
            throw new ForbiddenException("Only the author can delete this post");
        }
        postRepository.delete(post);
    }

    public Page<Post> getPostsByAuthor(String authorId, Pageable pageable) {
        String viewer = blankToNull(CurrentUserContext.getUserId());
        if (viewer != null && !authorId.equals(viewer) && typedRelationships != null) {
            var relationship = resolveRelationship(authorId, viewer);
            if (relationship != null && relationship.blocked()) {
                return Page.empty(pageable);
            }
        }
        return visiblePage(scan -> postRepository.findByAuthorId(authorId, scan), pageable, viewer);
    }

    public Post pinPost(String id) {
        return setPinned(id, true);
    }

    public Post unpinPost(String id) {
        return setPinned(id, false);
    }

    private Post setPinned(String id, boolean pinned) {
        Post post = getPost(id);
        String currentUserId = CurrentUserContext.getUserId();
        if (!post.getAuthorId().equals(currentUserId)) {
            throw new ForbiddenException("Only the author can pin this post");
        }
        if (postRepository.isPlaceLinked(id)) throw new PostPayloadFailure(409, "USE_TYPED_PATCH", "Pinning is only supported for legacy Posts");
        post.setPinned(pinned);
        post.setUpdatedAt(Instant.now());
        return postRepository.save(post);
    }

    public Page<Post> getPostsByPage(String pageId, Pageable pageable) {
        return visiblePage(scan -> postRepository.findByPageIdOrderByCreatedAtDesc(pageId, scan), pageable,
                blankToNull(CurrentUserContext.getUserId()));
    }

    public List<Post> getPostsByIds(List<String> ids) {
        return postRepository.findByIdIn(ids).stream().filter(post -> !postRepository.isUnpublished(post.getId())).toList();
    }

    /**
     * Global content search — deliberately PUBLIC-only, and still filtered for the
     * searcher: posts of anyone in a Block with them are left out of both the
     * results and the total.
     */
    public Page<Post> searchPublicPosts(String query, Pageable pageable) {
        if (query == null || query.isBlank()) {
            throw new BadRequestException("Search query must not be blank");
        }
        // PUBLIC post privacy does not make legacy group content public (see canView).
        // Viewer-aware so a Block hides the blocker's posts from search as everywhere else.
        return visiblePage(scan -> postRepository.findByContentContainingIgnoreCaseAndPrivacy(
                query, Privacy.PUBLIC, scan), pageable, blankToNull(CurrentUserContext.getUserId()));
    }

    /** Share/repost — creates a new post that references the original; original.shareCount is incremented. */
    public Post sharePost(String id, ShareRequest request) {
        Post original = getPost(id);
        String currentUserId = CurrentUserContext.getUserId();
        if (!canView(original, currentUserId)) {
            throw new ForbiddenException("You do not have permission to share this post");
        }
        if (postRepository.isInteractionClosed(id)) {
            throw new PostPayloadFailure(409, "PLACE_CLOSED", "Place does not allow new interactions");
        }
        if (request.content() != null) {
            rejectIfProfane(request.content());
        }
        Privacy privacy = request.privacy() != null ? request.privacy() : Privacy.PUBLIC;
        // Sharing doesn't collect a custom audience list (ShareRequest has no such
        // field) — CUSTOM would always fail the non-empty-audience check below,
        // which is an intentional simplification: use a regular post for that.
        validatePrivacyAudience(privacy, Collections.emptyList());

        Post share = Post.builder()
                .authorId(currentUserId)
                .content(request.content())
                .privacy(privacy)
                .sharedPostId(id)
                .build();
        Post saved = postRepository.save(share);

        original.setShareCount(original.getShareCount() + 1);
        postRepository.save(original);

        PostCreatedEvent event = new PostCreatedEvent(
                saved.getId(), saved.getAuthorId(), saved.getGroupId(), saved.getPageId(),
                saved.getPrivacy().name(), Instant.now());
        kafkaTemplate.send(KafkaTopics.POST_CREATED, saved.getId(), event);

        return saved;
    }

    public void incrementCommentCount(String postId) {
        postRepository.findById(postId).ifPresent(post -> {
            post.setCommentCount(post.getCommentCount() + 1);
            postRepository.save(post);
        });
    }

    public void decrementCommentCount(String postId, int delta) {
        if (delta <= 0) {
            return;
        }
        postRepository.findById(postId).ifPresent(post -> {
            post.setCommentCount(Math.max(0, post.getCommentCount() - delta));
            postRepository.save(post);
        });
    }

    /** Newest PUBLIC reviews by other people. The feed reads them back through the viewer-checked batch. */
    public List<String> getRecentPublicReviewIds(String viewerId, int limit) {
        return postRepository.findRecentPublicReviewIds(viewerId, Math.max(1, Math.min(limit, 50)));
    }

    /** Newest posts of an author visible to {@code viewerId} (used for feed backfill on follow/friend). */
    public List<Post> getRecentVisibleByAuthor(String authorId, String viewerId, int limit) {
        int size = Math.max(1, Math.min(limit, 50));
        String viewer = blankToNull(viewerId);
        Set<Privacy> privacies = viewer == null
                ? Set.of(Privacy.PUBLIC)
                : (authorId.equals(viewer)
                        ? Set.of(Privacy.PUBLIC, Privacy.FRIENDS, Privacy.PRIVATE, Privacy.CUSTOM)
                        : Set.of(Privacy.PUBLIC, Privacy.FRIENDS, Privacy.CUSTOM));
        Pageable page = org.springframework.data.domain.PageRequest.of(
                0, Math.min(VISIBLE_SCAN_LIMIT, Math.max(size * 4, 40)),
                org.springframework.data.domain.Sort.by(org.springframework.data.domain.Sort.Direction.DESC, "createdAt")
                        .and(org.springframework.data.domain.Sort.by(org.springframework.data.domain.Sort.Direction.DESC, "id")));
        Map<String, Optional<com.socialapp.post.client.PostRelationshipClient.Relationship>> cache = new HashMap<>();
        List<Post> visible = new ArrayList<>();
        for (Post post : postRepository.findByAuthorIdAndPrivacyIn(authorId, privacies, page).getContent()) {
            if (canViewCached(post, viewer, cache)) {
                visible.add(post);
                if (visible.size() == size) {
                    break;
                }
            }
        }
        return visible;
    }

    /** Enriches visible posts with {@code publishedAt} and {@code review.authorScore} for feed-service ranking. */
    public List<com.socialapp.post.dto.InternalFeedPostView> toInternalFeedViews(List<Post> posts) {
        if (posts == null || posts.isEmpty()) {
            return List.of();
        }
        List<String> reviewIds = posts.stream()
                .filter(post -> "REVIEW".equalsIgnoreCase(post.getPostType()) && post.getId() != null)
                .map(Post::getId)
                .toList();
        Map<String, Integer> scoresByPostId = new HashMap<>();
        if (!reviewIds.isEmpty()) {
            List<Object[]> rows = postRepository.findReviewAuthorScores(reviewIds);
            if (rows != null) {
                for (Object[] row : rows) {
                    if (row != null && row.length >= 2 && row[0] != null && row[1] instanceof Number score) {
                        scoresByPostId.put(String.valueOf(row[0]), score.intValue());
                    }
                }
            }
        }
        return posts.stream()
                .map(post -> com.socialapp.post.dto.InternalFeedPostView.from(post, scoresByPostId.get(post.getId())))
                .toList();
    }

    /**
     * Keeps {@code posts.reaction_count} equal to the reactions stored in
     * reaction-service. Events carrying {@code targetReactionCount} are applied as
     * an absolute value, so a redelivered event, a retried remove or a LIKE to
     * LOVE switch can never add or subtract twice.
     */
    public void applyReactionEvent(ReactionEvent event) {
        if (event == null || event.targetId() == null) {
            return;
        }
        if (event.targetReactionCount() != null) {
            postRepository.setReactionCount(event.targetId(), (int) Math.max(0L, Math.min(Integer.MAX_VALUE, event.targetReactionCount())));
            return;
        }
        if (ReactionEvent.TYPE_CHANGED.equals(event.change())) {
            return;
        }
        applyReactionDelta(event.targetId(), event.removed());
    }

    /** Fallback for legacy events that only say added/removed. */
    public void applyReactionDelta(String postId, boolean removed) {
        postRepository.findById(postId).ifPresent(post -> {
            int newCount = removed ? post.getReactionCount() - 1 : post.getReactionCount() + 1;
            post.setReactionCount(Math.max(newCount, 0));
            postRepository.save(post);
        });
    }

    /** Driven by moderation-service's ContentRemovedEvent — idempotent, a no-op if already gone. */
    public void removeForModeration(String postId) {
        postRepository.findById(postId).ifPresent(postRepository::delete);
    }

    private void rejectIfProfane(String content) {
        if (ProfanityFilter.containsProfanity(content)) {
            throw new BadRequestException("Content violates community guidelines");
        }
    }

    private void validatePrivacyAudience(Privacy privacy, List<String> customAudienceUserIds) {
        if (privacy == Privacy.CUSTOM && (customAudienceUserIds == null || customAudienceUserIds.isEmpty())) {
            throw new BadRequestException("CUSTOM privacy requires at least one user in customAudienceUserIds");
        }
    }

    private void publishTagged(String postId, String authorId, String taggedUserId) {
        PostTaggedEvent event = new PostTaggedEvent(postId, authorId, taggedUserId, Instant.now());
        kafkaTemplate.send(KafkaTopics.POST_TAGGED, taggedUserId, event);
    }

    /** Author always sees their own post regardless of privacy. */
    private boolean canView(Post post, String viewerId) {
        if (postRepository.isUnpublished(post.getId())) return false;
        com.socialapp.post.client.PostRelationshipClient.Relationship relationship = null;
        if (viewerId != null && !post.getAuthorId().equals(viewerId) && typedRelationships != null) {
            boolean placeLinked = postRepository.isPlaceLinked(post.getId());
            relationship = resolveRelationship(post.getAuthorId(), viewerId);
            if (relationship == null ? placeLinked : relationship.blocked()) return false;
        }
        return canViewWithRelationship(post, viewerId, relationship);
    }

    private boolean canViewWithRelationship(
            Post post, String viewerId, com.socialapp.post.client.PostRelationshipClient.Relationship relationship) {
        if (postRepository.isUnpublished(post.getId())) return false;
        boolean owner = viewerId != null && post.getAuthorId().equals(viewerId);
        if (!owner && relationship != null && relationship.blocked()) {
            return false;
        }
        boolean privacyAllows = owner
                || switch (post.getPrivacy()) {
                    case PUBLIC -> true;
                    case PRIVATE -> false;
                    case FRIENDS -> viewerId != null && (relationship != null
                            ? relationship.friends()
                            : userServiceClient != null && userServiceClient.getFriendIds(post.getAuthorId()).contains(viewerId));
                    case CUSTOM -> viewerId != null && post.getCustomAudienceUserIds().contains(viewerId);
                };
        if (!privacyAllows) {
            return false;
        }
        // Legacy group posts: group-service (and with it group membership/visibility)
        // was removed from P0, so membership can no longer be verified.
        // Fail closed — only the author keeps read access; the row is preserved.
        return post.getGroupId() == null || post.getGroupId().isBlank() || owner;
    }

    private com.socialapp.post.client.PostRelationshipClient.Relationship resolveRelationship(String authorId, String viewerId) {
        try {
            return typedRelationships.get(authorId, viewerId);
        } catch (RuntimeException failure) {
            // Fail closed when relationship verification fails so errors never widen access.
            return new com.socialapp.post.client.PostRelationshipClient.Relationship(true, false);
        }
    }

    /** Upper bound of candidate rows scanned to build one viewer-specific page. */
    static final int VISIBLE_SCAN_LIMIT = 500;

    /**
     * One page of what {@code viewerId} may see. Candidates are filtered before paging, so the page
     * size and totalElements count only visible posts: a total taken from the unfiltered query would
     * reveal how many posts a Block or FRIENDS/PRIVATE privacy hides. At most
     * {@link #VISIBLE_SCAN_LIMIT} candidates are scanned, so beyond that the total is an undercount,
     * never an overcount. Relationships are looked up once per author.
     */
    private Page<Post> visiblePage(java.util.function.Function<Pageable, Page<Post>> query,
                                   Pageable pageable, String viewerId) {
        Page<Post> scanned = query.apply(
                org.springframework.data.domain.PageRequest.of(0, VISIBLE_SCAN_LIMIT, pageable.getSort()));
        Map<String, Optional<com.socialapp.post.client.PostRelationshipClient.Relationship>> cache = new HashMap<>();
        List<Post> visible = scanned.getContent().stream()
                .filter(post -> canViewCached(post, viewerId, cache))
                .toList();
        if (pageable.isUnpaged()) {
            return new PageImpl<>(visible, pageable, visible.size());
        }
        int from = (int) Math.min(pageable.getOffset(), visible.size());
        int to = Math.min(from + pageable.getPageSize(), visible.size());
        return new PageImpl<>(visible.subList(from, to), pageable, visible.size());
    }

    private boolean canViewCached(Post post, String viewerId,
            Map<String, Optional<com.socialapp.post.client.PostRelationshipClient.Relationship>> cache) {
        if (postRepository.isUnpublished(post.getId())) return false;
        com.socialapp.post.client.PostRelationshipClient.Relationship relationship = null;
        if (viewerId != null && !post.getAuthorId().equals(viewerId) && typedRelationships != null) {
            boolean placeLinked = postRepository.isPlaceLinked(post.getId());
            relationship = resolveRelationshipCached(post.getAuthorId(), viewerId, cache);
            if (relationship == null ? placeLinked : relationship.blocked()) return false;
        }
        return canViewWithRelationship(post, viewerId, relationship);
    }

    private com.socialapp.post.client.PostRelationshipClient.Relationship resolveRelationshipCached(
            String authorId,
            String viewerId,
            Map<String, Optional<com.socialapp.post.client.PostRelationshipClient.Relationship>> cache) {
        return cache.computeIfAbsent(authorId, id -> Optional.ofNullable(resolveRelationship(id, viewerId)))
                .orElse(null);
    }
}
