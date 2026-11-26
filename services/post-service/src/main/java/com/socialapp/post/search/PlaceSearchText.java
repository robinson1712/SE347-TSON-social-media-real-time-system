package com.socialapp.post.search;

import java.text.Normalizer;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * One normalisation rule for Place search, applied identically to the keyword
 * (in Java) and to {@code places.name}/{@code places.address} (in SQL):
 * Unicode NFC, Vietnamese tone marks and vowel hats removed, {@code đ/Đ} to
 * {@code d}, lower case, runs of whitespace collapsed to one space.
 * "Cà phê Sóc", "CA PHE SOC" and "ca  phe soc" therefore compare equal.
 *
 * <p>The SQL side uses only built-in functions ({@code normalize},
 * {@code translate}, {@code lower}, {@code regexp_replace}), so no database
 * extension or migration is needed.
 */
public final class PlaceSearchText {

    /** Every precomposed Vietnamese vowel with a mark (lower then upper case) and đ/Đ. */
    static final String MARKED = "\u00e0\u00e1\u1ea1\u1ea3\u00e3\u00e2\u1ea7\u1ea5\u1ead\u1ea9\u1eab\u0103\u1eb1\u1eaf\u1eb7\u1eb3\u1eb5\u00e8\u00e9\u1eb9\u1ebb\u1ebd\u00ea\u1ec1\u1ebf\u1ec7\u1ec3\u1ec5\u00ec\u00ed\u1ecb\u1ec9\u0129\u00f2\u00f3\u1ecd\u1ecf\u00f5\u00f4\u1ed3\u1ed1\u1ed9\u1ed5\u1ed7\u01a1\u1edd\u1edb\u1ee3\u1edf\u1ee1\u00f9\u00fa\u1ee5\u1ee7\u0169\u01b0\u1eeb\u1ee9\u1ef1\u1eed\u1eef\u1ef3\u00fd\u1ef5\u1ef7\u1ef9\u0111\u00c0\u00c1\u1ea0\u1ea2\u00c3\u00c2\u1ea6\u1ea4\u1eac\u1ea8\u1eaa\u0102\u1eb0\u1eae\u1eb6\u1eb2\u1eb4\u00c8\u00c9\u1eb8\u1eba\u1ebc\u00ca\u1ec0\u1ebe\u1ec6\u1ec2\u1ec4\u00cc\u00cd\u1eca\u1ec8\u0128\u00d2\u00d3\u1ecc\u1ece\u00d5\u00d4\u1ed2\u1ed0\u1ed8\u1ed4\u1ed6\u01a0\u1edc\u1eda\u1ee2\u1ede\u1ee0\u00d9\u00da\u1ee4\u1ee6\u0168\u01af\u1eea\u1ee8\u1ef0\u1eec\u1eee\u1ef2\u00dd\u1ef4\u1ef6\u1ef8\u0110";
    /** Base letter for the character at the same index in {@link #MARKED}. */
    static final String PLAIN = "aaaaaaaaaaaaaaaaaeeeeeeeeeeeiiiiiooooooooooooooooouuuuuuuuuuuyyyyydaaaaaaaaaaaaaaaaaeeeeeeeeeeeiiiiiooooooooooooooooouuuuuuuuuuuyyyyyd";

    private static final Pattern WHITESPACE = Pattern.compile("\\s+");

    private PlaceSearchText() {
    }

    /** Java side of the rule; returns "" for null or blank input. */
    public static String normalize(String text) {
        if (text == null) {
            return "";
        }
        String composed = Normalizer.normalize(text, Normalizer.Form.NFC);
        StringBuilder out = new StringBuilder(composed.length());
        for (int i = 0; i < composed.length(); i++) {
            char c = composed.charAt(i);
            int index = MARKED.indexOf(c);
            out.append(index >= 0 ? PLAIN.charAt(index) : c);
        }
        return WHITESPACE.matcher(out.toString().toLowerCase(Locale.ROOT)).replaceAll(" ").strip();
    }

    /** SQL side of the rule for a trusted column expression (never user input). */
    public static String sql(String column) {
        return "btrim(regexp_replace(lower(translate(normalize(coalesce(" + column + ", ''), NFC), '"
                + MARKED + "', '" + PLAIN + "')), '\\s+', ' ', 'g'))";
    }
}
