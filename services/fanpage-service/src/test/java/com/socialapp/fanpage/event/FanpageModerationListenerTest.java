package com.socialapp.fanpage.event;

import com.socialapp.common.event.ContentRemovedEvent;
import com.socialapp.fanpage.service.FanpagePromotionService;
import com.socialapp.fanpage.service.FanpageService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.time.Instant;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

/**
 * Unit tests for FanpageModerationListener — the @KafkaListener method is
 * invoked directly; no real Kafka broker is involved.
 */
@ExtendWith(MockitoExtension.class)
class FanpageModerationListenerTest {

    @Mock
    private FanpageService fanpageService;

    @Mock
    private FanpagePromotionService promotionService;

    private FanpageModerationListener listener;

    @BeforeEach
    void setUp() {
        listener = new FanpageModerationListener(fanpageService, promotionService);
    }

    @Test
    void onContentRemoved_forFanpageTarget_delegatesToFanpageService() {
        ContentRemovedEvent event = new ContentRemovedEvent("FANPAGE", "page-1", "report-1", "SPAM", Instant.now());

        listener.onContentRemoved(event);

        verify(fanpageService).removeForModeration("page-1");
        verify(promotionService, never()).removeForModeration(any(), any());
    }

    @Test
    void onContentRemoved_forFanpagePromotionTarget_delegatesToPromotionService() {
        ContentRemovedEvent event = new ContentRemovedEvent(
                "FANPAGE_PROMOTION", "promo-1", "report-2", "MISINFORMATION", Instant.now());

        listener.onContentRemoved(event);

        verify(promotionService).removeForModeration("promo-1", "MISINFORMATION");
        verify(fanpageService, never()).removeForModeration(any());
    }

    @Test
    void onContentRemoved_forNonFanpageTarget_isIgnored() {
        ContentRemovedEvent event = new ContentRemovedEvent("POST", "post-1", "report-1", "SPAM", Instant.now());

        listener.onContentRemoved(event);

        verify(fanpageService, never()).removeForModeration(any());
        verify(promotionService, never()).removeForModeration(any(), any());
    }
}
