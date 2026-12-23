package com.socialapp.fanpage.controller;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.socialapp.fanpage.entity.Fanpage;
import com.socialapp.fanpage.service.FanpageService;
import com.socialapp.fanpage.verification.OfficialPlaceFanpage;
import com.socialapp.fanpage.verification.OfficialPlaceFanpageRepository;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;

class FanpageControllerOfficialTest {
    private final FanpageService service = mock(FanpageService.class);
    private final OfficialPlaceFanpageRepository officials = mock(OfficialPlaceFanpageRepository.class);
    private final FanpageController controller = new FanpageController(service, officials);

    @Test
    void marksOnlyPagesHoldingAnOfficialGrant() {
        Fanpage official = Fanpage.builder().id("p1").name("A").ownerId("u").build();
        Fanpage plain = Fanpage.builder().id("p2").name("B").ownerId("u").build();
        when(service.listPages(null, PageRequest.of(0, 20)))
                .thenReturn(new PageImpl<>(List.of(official, plain)));
        when(officials.findByFanpageIdIn(anyCollection()))
                .thenReturn(List.of(new OfficialPlaceFanpage("place-1", "p1", "v1", Instant.now())));

        controller.list(null, PageRequest.of(0, 20));

        assertTrue(official.isVerified());
        assertEquals("place-1", official.getOfficialPlaceId());
        assertFalse(plain.isVerified());
        assertEquals(null, plain.getOfficialPlaceId());
    }
}
