package com.socialapp.feed.consumer;

import com.socialapp.common.event.FriendRequestEvent;
import com.socialapp.common.event.KafkaTopics;
import com.socialapp.feed.service.FeedFanoutService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;

/** Fills the feeds of two new friends with each other's recent posts. */
@Slf4j
@Component
@RequiredArgsConstructor
public class FriendshipConsumer {

    private final FeedFanoutService feedFanoutService;

    @KafkaListener(topics = KafkaTopics.FRIEND_REQUEST, groupId = "${spring.kafka.consumer.group-id}")
    public void onFriendRequest(FriendRequestEvent event) {
        try {
            feedFanoutService.backfillFriendship(event);
        } catch (Exception e) {
            log.warn("Failed to back-fill feeds of new friends {} and {}: {}",
                    event.requesterId(), event.targetUserId(), e.getMessage());
        }
    }
}
