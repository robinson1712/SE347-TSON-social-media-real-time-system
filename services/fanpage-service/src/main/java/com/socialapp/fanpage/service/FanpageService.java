package com.socialapp.fanpage.service;

import com.socialapp.common.event.KafkaTopics;
import com.socialapp.common.event.PageEvent;
import com.socialapp.common.exception.BadRequestException;
import com.socialapp.common.exception.CodedApiException;
import com.socialapp.common.exception.ConflictException;
import com.socialapp.common.exception.ForbiddenException;
import com.socialapp.common.exception.ResourceNotFoundException;
import com.socialapp.common.exception.UnauthorizedException;
import com.socialapp.common.moderation.ProfanityFilter;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.fanpage.dto.AddAdminRequest;
import com.socialapp.fanpage.dto.CreateFanpageRequest;
import com.socialapp.fanpage.dto.UpdateFanpageRequest;
import com.socialapp.fanpage.entity.AdminRole;
import com.socialapp.fanpage.entity.Fanpage;
import com.socialapp.fanpage.entity.PageAdmin;
import com.socialapp.fanpage.entity.PageFollower;
import com.socialapp.fanpage.repository.FanpageRepository;
import com.socialapp.fanpage.repository.PageAdminRepository;
import com.socialapp.fanpage.repository.PageFollowerRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.Pageable;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
public class FanpageService {

    private final FanpageRepository fanpageRepository;
    private final PageFollowerRepository pageFollowerRepository;
    private final PageAdminRepository pageAdminRepository;
    private final KafkaTemplate<String, Object> kafkaTemplate;

    @Transactional
    public Fanpage createPage(CreateFanpageRequest request) {
        String userId = requireUserId();
        rejectIfProfane(request.name());
        rejectIfProfane(request.description());

        Fanpage page = Fanpage.builder()
                .name(request.name())
                .category(request.category())
                .description(request.description())
                .ownerId(userId)
                .followerCount(0)
                .build();
        page = fanpageRepository.save(page);

        PageAdmin owner = PageAdmin.builder()
                .pageId(page.getId())
                .userId(userId)
                .role(AdminRole.OWNER)
                .addedAt(Instant.now())
                .build();
        pageAdminRepository.save(owner);

        publish(page.getId(), userId, "CREATED");
        return page;
    }

    public Fanpage getPage(String id) {
        return fanpageRepository.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("Fanpage not found: " + id));
    }

    /** OWNER or ADMIN may update basic Fanpage metadata (name, description, category, avatar, cover). */
    @Transactional
    public Fanpage updatePage(String pageId, UpdateFanpageRequest request) {
        String currentUserId = requireUserId();
        Fanpage page = getPage(pageId);
        requireAdminOrOwner(pageId, currentUserId);
        if (request == null) {
            throw new BadRequestException("Update payload is required");
        }
        if (request.name() != null) {
            String trimmedName = request.name().trim();
            if (trimmedName.isEmpty()) {
                throw new BadRequestException("Fanpage name must not be blank");
            }
            rejectIfProfane(trimmedName);
            page.setName(trimmedName);
        }
        if (request.description() != null) {
            String trimmedDesc = request.description().trim();
            if (!trimmedDesc.isEmpty()) {
                rejectIfProfane(trimmedDesc);
                page.setDescription(trimmedDesc);
            } else {
                page.setDescription(null);
            }
        }
        if (request.category() != null) {
            String trimmedCat = request.category().trim();
            if (!trimmedCat.isEmpty()) {
                rejectIfProfane(trimmedCat);
                page.setCategory(trimmedCat);
            } else {
                page.setCategory(null);
            }
        }
        if (request.avatarUrl() != null) {
            page.setAvatarUrl(normalizeSafeMediaUrl(request.avatarUrl(), "avatarUrl"));
        }
        if (request.coverUrl() != null) {
            page.setCoverUrl(normalizeSafeMediaUrl(request.coverUrl(), "coverUrl"));
        }
        Fanpage saved = fanpageRepository.save(page);
        publish(pageId, currentUserId, "UPDATED");
        return saved;
    }

    /** OWNER-only Fanpage deletion. */
    @Transactional
    public void deletePage(String pageId) {
        String currentUserId = requireUserId();
        Fanpage page = getPage(pageId);
        requireOwner(pageId, currentUserId);
        pageFollowerRepository.deleteByPageId(pageId);
        pageAdminRepository.deleteByPageId(pageId);
        fanpageRepository.delete(page);
        publish(pageId, currentUserId, "DELETED");
    }

    private void requireOwner(String pageId, String userId) {
        PageAdmin admin = pageAdminRepository.findByPageIdAndUserId(pageId, userId)
                .orElseThrow(() -> new ForbiddenException("Only the page owner may perform this action"));
        if (admin.getRole() != AdminRole.OWNER) {
            throw new ForbiddenException("Only the page owner may perform this action");
        }
    }

    private String normalizeSafeMediaUrl(String raw, String field) {
        String trimmed = raw.trim();
        if (trimmed.isEmpty()) {
            return null;
        }
        String lower = trimmed.toLowerCase(java.util.Locale.ROOT);
        if (!trimmed.startsWith("/api/media/") && !lower.startsWith("https://") && !lower.startsWith("http://")) {
            throw new BadRequestException(field + " must be a valid http(s) or /api/media/ URL");
        }
        return trimmed;
    }

    /** Internal authorization query used by post-service before accepting a page post. */
    public boolean canCreatePost(String pageId, String authorId) {
        if (!fanpageRepository.existsById(pageId) || authorId == null || authorId.isBlank()) {
            return false;
        }
        return pageAdminRepository.findByPageIdAndUserId(pageId, authorId)
                .map(admin -> admin.getRole() == AdminRole.OWNER
                        || admin.getRole() == AdminRole.ADMIN
                        || admin.getRole() == AdminRole.EDITOR)
                .orElse(false);
    }

    public Page<Fanpage> listPages(String name, Pageable pageable) {
        if (name != null && !name.isBlank()) {
            return fanpageRepository.findByNameContainingIgnoreCase(name, pageable);
        }
        return fanpageRepository.findAll(pageable);
    }

    @Transactional
    public PageFollower follow(String pageId) {
        String userId = requireUserId();
        Fanpage page = getPage(pageId);

        if (pageFollowerRepository.existsByPageIdAndUserId(pageId, userId)) {
            throw new ConflictException("Already following this page");
        }

        PageFollower follower = PageFollower.builder()
                .pageId(pageId)
                .userId(userId)
                .createdAt(Instant.now())
                .build();
        pageFollowerRepository.save(follower);

        page.setFollowerCount(page.getFollowerCount() + 1);
        fanpageRepository.save(page);

        publish(pageId, userId, "FOLLOWED");
        return follower;
    }

    @Transactional
    public void unfollow(String pageId) {
        String userId = requireUserId();
        PageFollower follower = pageFollowerRepository.findByPageIdAndUserId(pageId, userId)
                .orElseThrow(() -> new ResourceNotFoundException("Not following this page"));
        pageFollowerRepository.delete(follower);

        Fanpage page = getPage(pageId);
        page.setFollowerCount(Math.max(0, page.getFollowerCount() - 1));
        fanpageRepository.save(page);
    }

    /**
     * PB-32 AC2. OWNER is never granted, changed or removed through this API: ownership moves
     * only through a platform-admin decision. The OWNER manages ADMIN and EDITOR rows; an ADMIN
     * manages EDITOR rows only (and may step itself down to EDITOR).
     */
    /** Everyone who manages the page (owner, admins, editors), oldest first; visible to those managers only. */
    @Transactional(readOnly = true)
    public java.util.List<PageAdmin> listAdmins(String pageId) {
        String currentUserId = requireUserId();
        getPage(pageId);
        List<String> roles = CurrentUserContext.getRoles();
        // Platform ADMIN opens this list to transfer ownership of pages it does not manage itself.
        if (roles == null || !roles.contains("ADMIN")) {
            pageAdminRepository.findByPageIdAndUserId(pageId, currentUserId)
                    .orElseThrow(() -> CodedApiException.permissionDenied("Only Fanpage managers may see its admins"));
        }
        return pageAdminRepository.findByPageIdOrderByAddedAtAsc(pageId);
    }

    @Transactional
    public PageAdmin addOrUpdateAdmin(String pageId, AddAdminRequest request) {
        String currentUserId = requireUserId();
        AdminRole actorRole = requireAdminOrOwner(pageId, currentUserId);
        getPage(pageId);

        if (request.role() == AdminRole.OWNER) {
            throw CodedApiException.permissionDenied("Fanpage ownership can only be transferred by a platform admin");
        }
        var existing = pageAdminRepository.findByPageIdAndUserId(pageId, request.userId());
        if (existing.isPresent() && existing.get().getRole() == AdminRole.OWNER) {
            throw CodedApiException.permissionDenied("The Fanpage owner's role cannot be changed here");
        }
        if (actorRole == AdminRole.ADMIN) {
            boolean selfStepDown = currentUserId.equals(request.userId()) && request.role() == AdminRole.EDITOR;
            boolean managesEditor = request.role() == AdminRole.EDITOR
                    && existing.map(row -> row.getRole() == AdminRole.EDITOR).orElse(true);
            if (!selfStepDown && !managesEditor) {
                throw CodedApiException.permissionDenied("Only the Fanpage owner can grant or change the ADMIN role");
            }
        }

        PageAdmin admin = existing.orElseGet(() -> PageAdmin.builder()
                .pageId(pageId)
                .userId(request.userId())
                .addedAt(Instant.now())
                .build());
        admin.setRole(request.role());
        return pageAdminRepository.save(admin);
    }

    /**
     * PB-32 AC2. The OWNER is never removed here. The OWNER removes ADMIN/EDITOR rows, an ADMIN
     * removes EDITOR rows, and any non-owner manager may leave the Fanpage.
     */
    @Transactional
    public void removeAdmin(String pageId, String userId) {
        String currentUserId = requireUserId();
        boolean leaving = currentUserId.equals(userId);
        // Someone leaving must be a member; anyone else must be OWNER/ADMIN before learning who is a member.
        AdminRole actorRole = leaving ? null : requireAdminOrOwner(pageId, currentUserId);
        PageAdmin admin = pageAdminRepository.findByPageIdAndUserId(pageId, userId)
                .orElseThrow(() -> leaving
                        ? new ForbiddenException("Only page admins or the owner may perform this action")
                        : new ResourceNotFoundException("User is not an admin of this page"));
        if (admin.getRole() == AdminRole.OWNER) {
            throw CodedApiException.permissionDenied("The Fanpage owner can only be changed by a platform admin");
        }
        if (actorRole == AdminRole.ADMIN && admin.getRole() != AdminRole.EDITOR) {
            throw CodedApiException.permissionDenied("Only the Fanpage owner can remove an ADMIN");
        }

        pageAdminRepository.delete(admin);
    }

    /**
     * Who follows a Fanpage is visible to the people managing it and to platform admins only;
     * other services read it through {@link #followersForService}.
     */
    public Page<PageFollower> listFollowers(String pageId, Pageable pageable) {
        String userId = requireUserId();
        List<String> roles = CurrentUserContext.getRoles();
        boolean platformAdmin = roles != null && roles.contains("ADMIN");
        if (!platformAdmin && pageAdminRepository.findByPageIdAndUserId(pageId, userId).isEmpty()) {
            throw new ForbiddenException("Only managers of this page may see its followers");
        }
        return pageFollowerRepository.findByPageId(pageId, pageable);
    }

    /** Service-to-service only (feed fan-out); no caller identity is involved. */
    public Page<PageFollower> followersForService(String pageId, Pageable pageable) {
        return pageFollowerRepository.findByPageId(pageId, pageable);
    }

    public Page<Fanpage> myManagedPages(Pageable pageable) {
        String userId = requireUserId();
        Page<PageAdmin> adminRows = pageAdminRepository.findByUserId(userId, pageable);

        List<String> pageIds = adminRows.getContent().stream()
                .map(PageAdmin::getPageId)
                .toList();
        Map<String, Fanpage> pagesById = fanpageRepository.findAllById(pageIds).stream()
                .collect(Collectors.toMap(Fanpage::getId, p -> p));
        List<Fanpage> pages = pageIds.stream()
                .map(pagesById::get)
                .filter(Objects::nonNull)
                .toList();

        return new PageImpl<>(pages, pageable, adminRows.getTotalElements());
    }

    public Page<Fanpage> myFollowedPages(Pageable pageable) {
        String userId = requireUserId();
        Page<PageFollower> followerRows = pageFollowerRepository.findByUserId(userId, pageable);

        List<String> pageIds = followerRows.getContent().stream()
                .map(PageFollower::getPageId)
                .toList();
        Map<String, Fanpage> pagesById = fanpageRepository.findAllById(pageIds).stream()
                .collect(Collectors.toMap(Fanpage::getId, p -> p));
        List<Fanpage> pages = pageIds.stream()
                .map(pagesById::get)
                .filter(Objects::nonNull)
                .toList();

        return new PageImpl<>(pages, pageable, followerRows.getTotalElements());
    }

    private AdminRole requireAdminOrOwner(String pageId, String userId) {
        PageAdmin admin = pageAdminRepository.findByPageIdAndUserId(pageId, userId)
                .orElseThrow(() -> new ForbiddenException("Only page admins or the owner may perform this action"));
        if (admin.getRole() != AdminRole.OWNER && admin.getRole() != AdminRole.ADMIN) {
            throw new ForbiddenException("Only page admins or the owner may perform this action");
        }
        return admin.getRole();
    }

    private void publish(String pageId, String actorId, String type) {
        kafkaTemplate.send(KafkaTopics.PAGE, new PageEvent(pageId, actorId, type, Instant.now()));
    }

    private String requireUserId() {
        String userId = CurrentUserContext.getUserId();
        if (userId == null) {
            throw new UnauthorizedException("Authentication required");
        }
        return userId;
    }

    /** Driven by moderation-service's ContentRemovedEvent — idempotent, a no-op if already gone. */
    @Transactional
    public void removeForModeration(String pageId) {
        fanpageRepository.findById(pageId).ifPresent(page -> {
            pageFollowerRepository.deleteByPageId(pageId);
            pageAdminRepository.deleteByPageId(pageId);
            fanpageRepository.delete(page);
        });
    }

    private void rejectIfProfane(String content) {
        if (ProfanityFilter.containsProfanity(content)) {
            throw new BadRequestException("Content violates community guidelines");
        }
    }
}
