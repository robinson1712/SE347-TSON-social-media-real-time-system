package com.socialapp.post.event;

import com.socialapp.common.enums.TargetType;
import com.socialapp.common.event.CommentCreatedEvent;
import com.socialapp.common.event.CommentDeletedEvent;
import com.socialapp.common.event.ContentRemovedEvent;
import com.socialapp.common.event.KafkaTopics;
import com.socialapp.common.event.ReactionEvent;
import com.socialapp.post.service.PlaceLinkedPostService;
import com.socialapp.post.service.PostService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;

@Slf4j
@Component
@RequiredArgsConstructor
public class PostEventListener {

    private final PostService postService;
    private final PlaceLinkedPostService placeLinkedPosts;

    @KafkaListener(topics = KafkaTopics.COMMENT_CREATED, groupId = "${spring.kafka.consumer.group-id}")
    public void onCommentCreated(CommentCreatedEvent event) {
        if (!TargetType.POST.name().equals(event.targetType())) {
            return;
        }
        if (event.parentCommentId() == null) {
            postService.incrementCommentCount(event.targetId());
        }
    }

    @KafkaListener(topics = KafkaTopics.COMMENT_DELETED, groupId = "${spring.kafka.consumer.group-id}")
    public void onCommentDeleted(CommentDeletedEvent event) {
        if (!TargetType.POST.name().equals(event.targetType())) {
            return;
        }
        if (event.parentCommentId() == null && event.decrementCount() > 0) {
            postService.decrementCommentCount(event.targetId(), event.decrementCount());
        }
    }

    @KafkaListener(topics = KafkaTopics.REACTION, groupId = "${spring.kafka.consumer.group-id}")
    public void onReaction(ReactionEvent event) {
        if (!TargetType.POST.name().equals(event.targetType())) {
            return;
        }
        postService.applyReactionEvent(event);
    }

    @KafkaListener(topics = KafkaTopics.CONTENT_REMOVED, groupId = "${spring.kafka.consumer.group-id}")
    public void onContentRemoved(ContentRemovedEvent event) {
        if (!"POST".equals(event.targetType())) {
            return;
        }
        log.info("Removing post {} — moderation report {} ({})", event.targetId(), event.reportId(), event.reason());
        // A SHARE/REVIEW is removed softly so the Place rating falls back to the previous REVIEW.
        if (!placeLinkedPosts.removeForModerationIfTyped(event.targetId())) {
            postService.removeForModeration(event.targetId());
        }
    }
}
