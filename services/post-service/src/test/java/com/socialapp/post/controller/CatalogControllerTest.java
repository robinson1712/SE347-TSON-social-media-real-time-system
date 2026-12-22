package com.socialapp.post.controller;

import com.socialapp.post.service.FanpagePlaceService;
import com.socialapp.post.service.PlaceQueryService;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;
import java.util.Map;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class CatalogControllerTest {
    private final PlaceQueryService places = mock(PlaceQueryService.class);
    private final FanpagePlaceService fanpagePlaces = mock(FanpagePlaceService.class);
    private final MockMvc mvc = MockMvcBuilders.standaloneSetup(new CatalogController(places, fanpagePlaces)).build();

    @Test
    void areasAndAmenitiesAreReadableAtTopLevel() throws Exception {
        when(places.areas()).thenReturn(List.of());
        when(fanpagePlaces.amenityDefinitions()).thenReturn(List.of(Map.of("id", "wifi", "name", "Wi-Fi")));

        mvc.perform(get("/api/areas")).andExpect(status().isOk()).andExpect(jsonPath("$.success").value(true));
        mvc.perform(get("/api/amenities")).andExpect(status().isOk()).andExpect(jsonPath("$.data[0].id").value("wifi"));
    }
}
