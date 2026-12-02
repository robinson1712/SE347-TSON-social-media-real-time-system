package com.socialapp.post.search;

import com.socialapp.common.exception.BadRequestException;
import com.socialapp.post.dto.PlaceFilter;
import com.socialapp.post.repository.PlaceReadRepository;
import com.socialapp.post.service.PlaceQueryService;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** PB-67 validation rules that do not need a database. The SQL behaviour lives in PlacePriceAreaFilterPostgresTest. */
class PlacePriceAreaFilterUnitTest {

    private final PlaceReadRepository repository = mock(PlaceReadRepository.class);
    private final PlaceQueryService service = new PlaceQueryService(repository);

    @Test
    void filterWithoutPriceOrAreaKeepsThePriorP0Shape() {
        var filter = new PlaceFilter("cafe", 4.0, List.of(), List.of());
        assertThat(filter.minPriceLevel()).isNull();
        assertThat(filter.maxPriceLevel()).isNull();
        assertThat(filter.areaId()).isNull();
        assertThat(PlaceFilter.category("cafe").areaId()).isNull();
    }

    @Test
    void priceBandOutsideOneToFourIsRejected() {
        for (PlaceFilter filter : List.of(
                priceBand(0, null), priceBand(null, 0), priceBand(5, null), priceBand(null, 5), priceBand(-1, 4))) {
            assertThatThrownBy(() -> service.search(null, filter, 0, 20)).isInstanceOf(BadRequestException.class);
        }
        verify(repository, never()).searchVisible(any(), any(), any());
    }

    @Test
    void invertedPriceBandIsRejected() {
        assertThatThrownBy(() -> service.search(null, priceBand(3, 2), 0, 20))
                .isInstanceOf(BadRequestException.class)
                .hasMessageContaining("minPriceLevel must not exceed maxPriceLevel");
    }

    @Test
    void validPriceBandIsPassedToTheRepositoryUnchanged() {
        when(repository.searchVisible(any(), any(), any())).thenReturn(org.springframework.data.domain.Page.empty());
        service.search(null, priceBand(1, 2), 0, 20);
        verify(repository).searchVisible(any(), eq(priceBand(1, 2)), any());
    }

    @Test
    void unknownAreaIsRejectedBeforeSearching() {
        when(repository.areaExists("moon-base")).thenReturn(false);
        var filter = new PlaceFilter(null, null, List.of(), List.of(), null, null, "moon-base");
        assertThatThrownBy(() -> service.search(null, filter, 0, 20))
                .isInstanceOf(BadRequestException.class)
                .hasMessageContaining("Unknown area ID");
        verify(repository, never()).searchVisible(any(), any(), any());
    }

    @Test
    void blankOrOverlongAreaIsRejectedWithoutAFetch() {
        var blank = new PlaceFilter(null, null, List.of(), List.of(), null, null, " ");
        assertThatThrownBy(() -> service.search(null, blank, 0, 20)).isInstanceOf(BadRequestException.class);
        var long65 = new PlaceFilter(null, null, List.of(), List.of(), null, null, "a".repeat(65));
        assertThatThrownBy(() -> service.search(null, long65, 0, 20)).isInstanceOf(BadRequestException.class);
        verify(repository, never()).areaExists(anyString());
    }

    private static PlaceFilter priceBand(Integer min, Integer max) {
        return new PlaceFilter(null, null, List.of(), List.of(), min, max, null);
    }
}
