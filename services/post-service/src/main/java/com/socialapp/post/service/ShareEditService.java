package com.socialapp.post.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.socialapp.common.moderation.ProfanityFilter;
import com.socialapp.post.dto.PlaceLinkedPostPayload;
import com.socialapp.post.repository.PlaceLinkedPostRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;

/**
 * PB-53: {@code PATCH /api/shares/{id}}. Content and media share one counter of two edits;
 * one changed save spends exactly one edit, a no-op or an idempotent replay spends none.
 * The counter is the SHARE's own {@code posts.edit_count}, independent of every REVIEW
 * counter and of the REVIEW cooldown.
 */
@Service
public class ShareEditService {
    static final String OPERATION = "PATCH_SHARE";

    private final PlaceLinkedPostRepository posts;
    private final TypedEditSupport support;
    private final Clock clock;

    @org.springframework.beans.factory.annotation.Autowired
    public ShareEditService(PlaceLinkedPostRepository posts, TypedEditSupport support) {
        this(posts, support, Clock.systemUTC());
    }

    ShareEditService(PlaceLinkedPostRepository posts, TypedEditSupport support, Clock clock) {
        this.posts = posts;
        this.support = support;
        this.clock = clock;
    }

    @Transactional
    public JsonNode patch(String id, JsonNode body, String key) {
        PlaceLinkedPostPayload.sharePatchError(body).ifPresent(code -> TypedEditSupport.fail(422, code, "Invalid SHARE patch payload"));
        var edit = support.begin(OPERATION, id, body, key);
        if (edit.replay().isPresent()) return edit.replay().get();

        var row = support.lockOwnedPublished(id, "SHARE", edit.actor(), body.get("expectedVersion").longValue());

        String currentContent = (String) row.get("content");
        List<String> currentMedia = posts.mediaUrls(id);
        String nextContent = body.has("content") ? body.get("content").textValue() : currentContent;
        List<String> nextMedia = body.has("mediaIds") ? support.resolveMedia(edit.actor(), body.get("mediaIds")) : currentMedia;

        boolean contentChanged = !Objects.equals(nextContent, currentContent);
        boolean mediaChanged = !sameMedia(nextMedia, currentMedia);
        if (contentChanged || mediaChanged) {
            support.requireEditLeft(row, "SHARE_EDIT_LIMIT_REACHED");
            if (contentChanged && ProfanityFilter.containsProfanity(nextContent)) {
                TypedEditSupport.fail(422, "INVALID_POST_PAYLOAD", "Content violates community guidelines");
            }
            if ((nextContent == null || nextContent.isBlank()) && nextMedia.isEmpty()) {
                TypedEditSupport.fail(422, "INVALID_POST_PAYLOAD", "A SHARE requires content or media");
            }
            var updated = posts.applyShareEdit(id, contentChanged ? nextContent : null, mediaChanged ? nextMedia : null, clock.instant());
            row = new LinkedHashMap<>(row);
            row.put("effective_edits", updated.editCount());
            row.put("version", updated.version());
        }
        return support.remember(edit, result(id, row));
    }

    private static boolean sameMedia(List<String> next, List<String> current) {
        return next.size() == current.size() && next.stream().sorted().toList().equals(current.stream().sorted().toList());
    }

    private static Map<String, Object> result(String id, Map<String, Object> row) {
        int count = TypedEditSupport.editCount(row);
        var result = new LinkedHashMap<String, Object>();
        result.put("postId", id);
        result.put("editCount", count);
        result.put("remainingEdits", TypedEditSupport.MAX_EDITS - count);
        result.put("version", ((Number) row.get("version")).longValue());
        return result;
    }
}
