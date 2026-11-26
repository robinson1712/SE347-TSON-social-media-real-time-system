package com.socialapp.feed.service;

import com.socialapp.common.event.PostCreatedEvent;
import com.socialapp.feed.client.FanpageClient;
import com.socialapp.feed.client.UserClient;
import com.socialapp.feed.dto.PageFollowerDto;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * Each Feign client here (UserClient, FanpageClient) is wired
 * with a Resilience4j circuit breaker + fallback (see application.yml and the
 * *FallbackFactory classes in the client package) — a downstream failure never
 * throws here, it just resolves to an empty audience, so this class doesn't
 * need its own try/catch around these calls.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class FeedFanoutService {

    private static final String FEED_KEY_PREFIX = "feed:";
    private static final int MAX_FEED_SIZE = 500;
    private static final int MEMBER_PAGE_SIZE = 1000;

    private final StringRedisTemplate redisTemplate;
    private final FanpageClient fanpageClient;
    private final UserClient userClient;

    public void fanout(PostCreatedEvent event) {
        if (event.groupId() != null) {
            // Legacy group post (groups were removed from P0): there is no
            // membership source any more, so only the author's own feed gets it,
            // matching post-service's author-only read rule for these rows.
            pushToFeed(event.authorId(), event.postId());
        } else if (event.pageId() != null) {
            fanoutToPage(event);
        } else {
            fanoutPersonal(event);
        }
    }

    private void fanoutToPage(PostCreatedEvent event) {
        List<String> followerIds = fetchPageFollowerIds(event.pageId());
        for (String followerId : followerIds) {
            pushToFeed(followerId, event.postId());
        }
        pushToFeed(event.authorId(), event.postId());
    }

    /**
     * PUBLIC reaches Friends and Followers; FRIENDS reaches Friends only — a
     * Follow alone never grants Friend audience. PRIVATE/CUSTOM stay with the
     * author. Read-time filtering in FeedQueryService still re-checks the
     * relation, so an Unfollow or Unfriend later hides these entries again.
     */
    private void fanoutPersonal(PostCreatedEvent event) {
        pushToFeed(event.authorId(), event.postId());

        boolean isPublic = "PUBLIC".equals(event.privacy());
        if (!isPublic && !"FRIENDS".equals(event.privacy())) {
            return;
        }
        Set<String> audience = new LinkedHashSet<>(fetchFriendIds(event.authorId()));
        if (isPublic) {
            audience.addAll(fetchFollowerIds(event.authorId()));
        }
        audience.remove(event.authorId());
        for (String userId : audience) {
            pushToFeed(userId, event.postId());
        }
    }

    private void pushToFeed(String userId, String postId) {
        if (userId == null || postId == null) {
            return;
        }
        String key = FEED_KEY_PREFIX + userId;
        double score = Instant.now().toEpochMilli();
        redisTemplate.opsForZSet().add(key, postId, score);
        redisTemplate.opsForZSet().removeRange(key, 0, -(MAX_FEED_SIZE + 1));
    }

    private List<String> fetchPageFollowerIds(String pageId) {
        var response = fanpageClient.getFollowers(pageId, MEMBER_PAGE_SIZE);
        if (response == null || response.data() == null || response.data().content() == null) {
            return Collections.emptyList();
        }
        return response.data().content().stream().map(PageFollowerDto::userId).toList();
    }

    private List<String> fetchFriendIds(String userId) {
        List<String> friendIds = userClient.getFriendIds(userId);
        return friendIds == null ? Collections.emptyList() : friendIds;
    }

    private List<String> fetchFollowerIds(String userId) {
        List<String> followerIds = userClient.getFollowerIds(userId);
        return followerIds == null ? Collections.emptyList() : followerIds;
    }
}
