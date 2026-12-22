package com.socialapp.feed.service;

import com.socialapp.common.event.ReactionEvent;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.redis.core.DefaultTypedTuple;
import org.springframework.data.redis.core.SessionCallback;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ZSetOperations;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class FriendLikesTest {

    @Mock
    private StringRedisTemplate redis;
    @Mock
    private ZSetOperations<String, String> zset;

    private FriendLikes friendLikes;

    @BeforeEach
    void setUp() {
        lenient().when(redis.opsForZSet()).thenReturn(zset);
        friendLikes = new FriendLikes(redis);
    }

    @Test
    void recordStoresPositivePostReactionsAndRemovesNegativeOrDeletedOnes() {
        Instant now = Instant.parse("2026-12-19T12:00:00Z");

        friendLikes.record(new ReactionEvent("r1", "POST", "p1", "owner", "bob", "LOVE", false, now));
        verify(zset).add("feed:likes:bob", "p1", now.toEpochMilli());
        verify(redis).expire(eq("feed:likes:bob"), any(Duration.class));

        friendLikes.record(new ReactionEvent("r1", "POST", "p1", "owner", "bob", "ANGRY", false, now));
        verify(zset).remove("feed:likes:bob", "p1");

        friendLikes.record(new ReactionEvent("r2", "POST", "p2", "owner", "bob", "LIKE", true, now));
        verify(zset).remove("feed:likes:bob", "p2");

        friendLikes.record(new ReactionEvent("r3", "COMMENT", "c1", "owner", "bob", "LIKE", false, now));
        verify(zset, never()).add(eq("feed:likes:bob"), eq("c1"), any(Double.class));
    }

    @Test
    void likedByMergesAndOrdersMostRecentFirst() {
        when(redis.executePipelined(any(SessionCallback.class))).thenReturn(List.of(
                Set.of(new DefaultTypedTuple<>("p-old", 100.0), new DefaultTypedTuple<>("p-shared", 200.0)),
                Set.of(new DefaultTypedTuple<>("p-shared", 350.0), new DefaultTypedTuple<>("p-mid", 250.0))
        ));

        Set<String> result = friendLikes.likedBy(List.of("bob", "carol"));

        assertThat(result).containsExactly("p-shared", "p-mid", "p-old");
    }
}
