package com.socialapp.post.search;

import org.junit.jupiter.api.Test;

import java.text.Normalizer;

import static org.assertj.core.api.Assertions.assertThat;

class PlaceSearchTextTest {

    @Test
    void vietnameseMarksCaseAndSpacingCollapseToOneForm() {
        assertThat(PlaceSearchText.normalize("Cà phê Sóc")).isEqualTo("ca phe soc");
        assertThat(PlaceSearchText.normalize("CÀ PHÊ SÓC")).isEqualTo("ca phe soc");
        assertThat(PlaceSearchText.normalize("  ca   phe\tsoc ")).isEqualTo("ca phe soc");
        assertThat(PlaceSearchText.normalize("Đường Lê Lợi")).isEqualTo("duong le loi");
        assertThat(PlaceSearchText.normalize("đĐ")).isEqualTo("dd");
        assertThat(PlaceSearchText.normalize("Phở Thìn – Bờ Hồ")).isEqualTo("pho thin – bo ho");
    }

    @Test
    void decomposedInputIsComposedFirst() {
        String decomposed = Normalizer.normalize("Lê Lợi", Normalizer.Form.NFD);
        assertThat(decomposed).isNotEqualTo("Lê Lợi");
        assertThat(PlaceSearchText.normalize(decomposed)).isEqualTo("le loi");
    }

    @Test
    void nullAndBlankBecomeEmpty() {
        assertThat(PlaceSearchText.normalize(null)).isEmpty();
        assertThat(PlaceSearchText.normalize("   ")).isEmpty();
    }

    @Test
    void literalCharactersAreKept() {
        assertThat(PlaceSearchText.normalize("Cafe 100%_x\\y")).isEqualTo("cafe 100%_x\\y");
    }

    @Test
    void mappingTableCoversEveryVietnameseMarkedLetterAndAgreesWithUnicodeDecomposition() {
        assertThat(PlaceSearchText.MARKED).hasSize(PlaceSearchText.PLAIN.length()).hasSize(134);
        for (int i = 0; i < PlaceSearchText.MARKED.length(); i++) {
            char marked = PlaceSearchText.MARKED.charAt(i);
            String base = Character.toString(marked).equalsIgnoreCase("đ") ? "d"
                    : Normalizer.normalize(Character.toString(marked), Normalizer.Form.NFD).substring(0, 1).toLowerCase();
            assertThat(Character.toString(PlaceSearchText.PLAIN.charAt(i))).as("mapping of %s", marked).isEqualTo(base);
        }
        assertThat(PlaceSearchText.MARKED).doesNotContain("'");
    }
}
