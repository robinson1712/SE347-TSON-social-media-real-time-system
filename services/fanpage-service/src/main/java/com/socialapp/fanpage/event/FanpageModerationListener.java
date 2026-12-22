package com.socialapp.fanpage.event;

import com.socialapp.common.event.ContentRemovedEvent;
import com.socialapp.common.event.KafkaTopics;
import com.socialapp.fanpage.service.FanpagePromotionService;
import com.socialapp.fanpage.service.FanpageService;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;

@Slf4j
@Component
public class FanpageModerationListener {

    private final FanpageService fanpageService;
    private final FanpagePromotionService promotionService;

    public FanpageModerationListener(FanpageService fanpageService) {
        this(fanpageService, null);
    }

    @Autowired
    public FanpageModerationListener(
            FanpageService fanpageService,
            @Autowired(required = false) FanpagePromotionService promotionService) {
        this.fanpageService = fanpageService;
        this.promotionService = promotionService;
    }

    @KafkaListener(topics = KafkaTopics.CONTENT_REMOVED, groupId = "${spring.kafka.consumer.group-id}")
    public void onContentRemoved(ContentRemovedEvent event) {
        if ("FANPAGE".equals(event.targetType())) {
            log.info("Removing fanpage {} — moderation report {} ({})", event.targetId(), event.reportId(), event.reason());
            fanpageService.removeForModeration(event.targetId());
            return;
        }
        if ("FANPAGE_PROMOTION".equals(event.targetType()) && promotionService != null) {
            log.info("Removing fanpage promotion {} — moderation report {} ({})",
                    event.targetId(), event.reportId(), event.reason());
            promotionService.removeForModeration(event.targetId(), event.reason());
        }
    }
}
