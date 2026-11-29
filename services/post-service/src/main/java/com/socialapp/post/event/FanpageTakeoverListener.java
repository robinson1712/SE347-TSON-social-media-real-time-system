package com.socialapp.post.event;

import com.socialapp.common.event.FanpageTakeoverEvent;
import com.socialapp.common.event.KafkaTopics;
import com.socialapp.post.service.FanpageTakeoverNotifier;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;

/** PB-56: queues one notification per earlier REVIEW author of the Place a Fanpage took over. */
@Slf4j
@Component
@RequiredArgsConstructor
public class FanpageTakeoverListener {

    private final FanpageTakeoverNotifier notifier;

    @KafkaListener(topics = KafkaTopics.FANPAGE_TAKEOVER, groupId = "${spring.kafka.consumer.group-id}")
    public void onFanpageTakeover(FanpageTakeoverEvent event) {
        int queued = notifier.enqueue(event);
        if (event != null) {
            log.info("Fanpage takeover {} of place {}: {} notification(s) queued",
                    event.verificationId(), event.placeId(), queued);
        }
    }
}
