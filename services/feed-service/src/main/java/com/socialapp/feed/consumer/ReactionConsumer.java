package com.socialapp.feed.consumer;

import com.socialapp.common.event.KafkaTopics;
import com.socialapp.common.event.ReactionEvent;
import com.socialapp.feed.service.FriendLikes;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;

/** Keeps the list of posts each user likes, which their friends' feeds read. */
@Slf4j
@Component
@RequiredArgsConstructor
public class ReactionConsumer {

    private final FriendLikes friendLikes;

    @KafkaListener(topics = {KafkaTopics.REACTION, KafkaTopics.REACTION_CHANGED}, groupId = "${spring.kafka.consumer.group-id}")
    public void onReaction(ReactionEvent event) {
        try {
            friendLikes.record(event);
        } catch (Exception e) {
            log.warn("Failed to record a reaction on {} {}: {}", event.targetType(), event.targetId(), e.getMessage());
        }
    }
}
