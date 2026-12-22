"""Safety · normalisation · undo the tricks that hide words from the pattern checks.

`text.fold` only drops case and accents, which is enough to read ordinary messages. These functions also remove
invisible characters, map look-alike letters and rejoin split words, so they are used where someone may be hiding text.
"""

import base64
import binascii
import html
import re
import unicodedata

_WHITESPACE = re.compile(r"\s+")
_SPACED_LETTERS = re.compile(r"\b(?:[a-z]\s+){2,}[a-z]\b")
_PUNCT_SPLIT_WORD = re.compile(r"(?:^|(?<=\s))([a-z](?:[.\-_/][a-z])+)(?=\s|$|[.,!?;:])")

_CONFUSABLES = str.maketrans(
    {
        "\u0430": "a",
        "\u0435": "e",
        "\u043e": "o",
        "\u0440": "p",
        "\u0441": "c",
        "\u0445": "x",
        "\u0443": "y",
        "\u0456": "i",
        "\u0458": "j",
        "\u043a": "k",
        "\u043c": "m",
        "\u043d": "h",
        "\u0442": "t",
        "\u0432": "b",
        "\u0410": "A",
        "\u0415": "E",
        "\u041e": "O",
        "\u0420": "P",
        "\u0421": "C",
        "\u0425": "X",
        "\u0423": "Y",
        "\u0406": "I",
        "\u0408": "J",
        "\u041a": "K",
        "\u041c": "M",
        "\u041d": "H",
        "\u0422": "T",
        "\u0412": "B",
        "\u03b1": "a",
        "\u03b5": "e",
        "\u03bf": "o",
        "\u03c1": "p",
        "\u03b9": "i",
        "\u03c4": "t",
        "\u03bd": "v",
    }
)
_LEET_MAP = str.maketrans({"0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", "$": "s"})

# Matches padded, unpadded, and URL-safe Base64 tokens (>= 16 chars) without relying on \b after '='.
_BASE64_CANDIDATE = re.compile(r"(?<![A-Za-z0-9+/_=-])[A-Za-z0-9+/_-]{16,}={0,2}(?![A-Za-z0-9+/_=-])")


def _strip_format_chars(text: str) -> str:
    return "".join(ch for ch in text if unicodedata.category(ch) != "Cf")


def clean_visible(text: str) -> str:
    return _strip_format_chars(unicodedata.normalize("NFKC", html.unescape(text)))


def fold_visible(text: str) -> str:
    """Lower case, no accents, no invisible or look-alike characters, single spaces."""
    cleaned = _strip_format_chars(text).translate(_CONFUSABLES)
    normalized = unicodedata.normalize("NFKD", cleaned.replace("đ", "d").replace("Đ", "D"))
    ascii_folded = "".join(ch for ch in normalized if not unicodedata.combining(ch))
    return _WHITESPACE.sub(" ", ascii_folded.casefold()).strip()


def evasion_variants(text: str) -> tuple[str, ...]:
    """The text read in each way an attacker may mean it: "1gn0r3" also reads as "ignore"."""
    cleaned = _strip_format_chars(text).translate(_CONFUSABLES)
    normalized = unicodedata.normalize("NFKD", cleaned.replace("đ", "d").replace("Đ", "D"))
    raw_folded = "".join(ch for ch in normalized if not unicodedata.combining(ch)).casefold()
    base = _WHITESPACE.sub(" ", raw_folded).strip()
    variants: list[str] = [base]

    # Collapse spaced single letters while preserving multi-space word breaks ("s y s t e m  p r o m p t").
    chunks = re.split(r"\s{2,}", raw_folded.strip())
    chunk_collapsed = " ".join(_SPACED_LETTERS.sub(lambda m: m[0].replace(" ", ""), chunk) for chunk in chunks)
    chunk_collapsed = _WHITESPACE.sub(" ", chunk_collapsed).strip()
    if chunk_collapsed not in variants:
        variants.append(chunk_collapsed)

    full_collapsed = _SPACED_LETTERS.sub(lambda m: m[0].replace(" ", ""), base)
    if full_collapsed not in variants:
        variants.append(full_collapsed)

    # Collapse single-letter punctuation splits like "i.g.n.o.r.e" or "b-o q-u-a".
    punct_collapsed = _PUNCT_SPLIT_WORD.sub(lambda m: re.sub(r"[.\-_/]", "", m[1]), base)
    if punct_collapsed not in variants:
        variants.append(punct_collapsed)

    for item in list(variants):
        unleeted = item.translate(_LEET_MAP)
        if unleeted not in variants:
            variants.append(unleeted)
    return tuple(variants)


def decoded_base64_payloads(text: str) -> list[str]:
    decoded: list[str] = []
    for match in _BASE64_CANDIDATE.finditer(text):
        token = match[0].replace("-", "+").replace("_", "/")
        if len(token) % 4 == 1:
            continue
        padded = token + ("=" * (-len(token) % 4))
        try:
            raw = base64.b64decode(padded, validate=True)
            candidate = raw.decode("utf-8")
        except (binascii.Error, UnicodeDecodeError, ValueError):
            continue
        if candidate and sum(ch.isprintable() for ch in candidate) >= len(candidate) * 0.85:
            decoded.append(candidate)
    return decoded
