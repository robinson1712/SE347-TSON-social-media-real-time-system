package com.socialapp.feed.consumer;

import com.socialapp.common.event.FollowEvent;
import com.socialapp.common.event.KafkaTopics;
import com.socialapp.feed.service.FeedFanoutService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;

/** Fills a new follower's feed with the followee's recent posts they may read, and evicts on unfollow. */
@Slf4j
@Component
@RequiredArgsConstructor
public class FollowConsumer {

    private final FeedFanoutService feedFanoutService;

    @KafkaListener(topics = KafkaTopics.FOLLOW, groupId = "${spring.kafka.consumer.group-id}")
    public void onFollow(FollowEvent event) {
        try {
            feedFanoutService.backfillFollow(event);
        } catch (Exception e) {
            log.warn("Failed to back-fill feed of {} after following {}: {}",
                    event.followerId(), event.followeeId(), e.getMessage());
        }
    }

    @KafkaListener(topics = KafkaTopics.UNFOLLOW, groupId = "${spring.kafka.consumer.group-id}")
    public void onUnfollow(FollowEvent event) {
        try {
            feedFanoutService.evictUnfollow(event);
        } catch (Exception e) {
            log.warn("Failed to evict posts from feed of {} after unfollowing {}: {}",
                    event.followerId(), event.followeeId(), e.getMessage());
        }
    }
}
