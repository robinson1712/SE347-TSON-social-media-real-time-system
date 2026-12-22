"""Safety · place links · normalize model output and preserve caller-visible destinations."""

import re
import unicodedata
from html import unescape

# Matches HTML or Markdown definitions like "<b>" and "[ref]: /path". Skips "[ref]".
_MARKUP = re.compile(r"<[^>]*>|(?m:^[ \t]*\[[^\]\n]+\]:[^\n]*$)")
# Brackets inside a name are text. Leave inner links and images for the sanitizer to unwrap first.
_LABEL_CHARACTER = r"(?:\\[\[\]*_`~]|[^\[\]\\\n]|\\(?![\[\]*_`~]))"
LINK_LABEL = rf"(?:{_LABEL_CHARACTER}|\[{_LABEL_CHARACTER}*\](?![([]))*"
# Matches "[Cafe [Corner]](/places/cafe)" and reference links. Skips a bare "[Cafe]".
MARKDOWN_LINK_PATTERN = (
    rf"(?P<image>!)?\[(?P<label>{LINK_LABEL})\]"
    r"(?:\((?P<destination>(?:[^()\n]|\([^()\n]*\))*)\)|\[[^\]\n]*\])"
)
# A bare path needs an explicit prefix. Slashes inside prose do not make it a URL.
# Matches "https://example.com" and "/places/cafe". Skips "a/b" in prose.
BARE_URL = re.compile(
    r"(?<![\w/])(?:"
    r"(?:[a-z][a-z0-9+.-]*://|(?:https?|javascript|data|vbscript|file|mailto|tel):)"
    r"(?:[^\s()<>\[\]]|\([^()\s<>]*\))+|"
    r"(?:\.{1,2}/|/+|www\.)[^\s),<>\[\]]+|"
    # "TP.HCM" in an address has the shape of a domain. Skips it, but still matches "tp.hcm.example.com" and "tp.hcm/x".
    r"(?!tp\.hcmc?(?![\w/-]|\.\w))(?:[\w-]+\.)+(?:xn--[\w-]+|[a-z]{2,63})\b[^\s),<>\[\]]*)",
    re.IGNORECASE,
)
# Matches "[Cafe](/places/cafe)" or "www.example.com". Skips "Cafe".
LINK_OR_URL = re.compile(rf"{MARKDOWN_LINK_PATTERN}|{BARE_URL.pattern}", BARE_URL.flags)
_URL_END = ".!?;*`"
# Matches each "[" or "*" in a label. Skips ordinary letters like "C".
_LABEL_MARKER = re.compile(r"([\[\]*_`~])")
_ESCAPED_LABEL_MARKER = re.compile(rf"\\{_LABEL_MARKER.pattern}")
_BACKSLASH = re.compile(rf"\\(?!{_LABEL_MARKER.pattern})")


def clean_links(text: str, allowed: set[str]) -> str:
    # Decode HTML/compatibility forms before checking so output renderers cannot interpret them differently.
    text = unicodedata.normalize("NFKC", unescape(text))
    text = _BACKSLASH.sub("/", "".join(char for char in text if unicodedata.category(char) != "Cf"))

    def keep(match: re.Match[str]) -> str:
        if match["image"]:
            return ""
        if (label := match["label"]) is not None:
            # Check the visible text too. It can contain a bare external URL.
            label = BARE_URL.sub("", _ESCAPED_LABEL_MARKER.sub(r"\1", label))
            destination = match["destination"]
            return place_reference(destination, label) if label and destination in allowed else label
        return match[0] if match[0].rstrip(_URL_END) in allowed else ""

    # Removing inner markup can expose another link. Escaping a label is idempotent.
    while True:
        updated = LINK_OR_URL.sub(keep, _MARKUP.sub("", text)).strip()
        if updated == text:
            return updated
        text = updated


def clean_label(value: str) -> str:
    return " ".join(clean_links(value, set()).split())


def place_name_pattern(names: list[str]) -> re.Pattern[str]:
    alternatives = "|".join(re.escape(name) for name in names if name)
    # For ["Cafe"], matches "Cafe near me" and skips "Cafeteria". Empty names match nothing.
    name_pattern = rf"(?<!\w)(?:{alternatives})(?!\w)" if alternatives else r"(?!)"
    return re.compile(name_pattern, re.IGNORECASE)


def linked_paths(text: str) -> set[str]:
    return {match[0].rstrip(_URL_END) for match in BARE_URL.finditer(text)}


def place_reference(link: str, name: str) -> str:
    label = _LABEL_MARKER.sub(r"\\\1", name)
    return f"[{label}]({link})"
