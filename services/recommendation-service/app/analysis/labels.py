"""The single definition of "same label"."""

import re
import unicodedata


def normalize(label: str) -> str:
    """Unicode NFC, trimmed, inner whitespace collapsed, lower case: "Nhạc" and " nhạc " are the same aspect."""
    return re.sub(r"\s+", " ", unicodedata.normalize("NFC", label).strip()).lower()
