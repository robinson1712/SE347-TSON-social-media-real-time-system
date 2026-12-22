"""Deterministic presentation decisions from ranking and caller-visible evidence."""

import re
from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime
from typing import Literal

from app.analysis.labels import normalize
from app.recommendations.domain import Preference, Taste

Tier = Literal["strong", "match"]
Icon = Literal["quiet", "plug", "wifi", "coffee", "food", "coins", "seat", "study", "service", "music", "sparkle"]

_SENTENCE_END = re.compile(r"""(?:[!?…]+|\.+(?=["'”\u2019»)\]]*(?:\s|$)))["'”\u2019»)\]]*|[\r\n]+""")


def evidence_sentence(text: str, evidence: str, *, limit: int = 120) -> str | None:
    """Find the sentence at the first literal match of the stored excerpt."""
    start = text.find(evidence) if evidence.strip() else -1
    if start < 0:
        return None
    left, right = 0, len(text)
    for boundary in _SENTENCE_END.finditer(text):
        if boundary.end() <= start:
            left = boundary.end()
        else:
            right = boundary.end()
            break
    sentence = text[left:right].strip()
    if len(sentence) <= limit:
        return sentence or None

    # With a 120-character limit, keep whole words ending by character 119, then append “…” if needed.
    # A late match starts at the evidence word so the shortened quote still shows what supports it.
    untrimmed = text[left:right]
    offset = start - left - (len(untrimmed) - len(untrimmed.lstrip()))
    prefix = ""
    if offset + len(evidence) >= limit:
        word_start = max((word.start() for word in re.finditer(r"\S+", sentence) if word.start() <= offset), default=0)
        if word_start:
            sentence = sentence[word_start:]
            prefix = "…"
    budget = limit - len(prefix)
    if len(sentence) <= budget:
        return prefix + sentence
    end = max((word.end() for word in re.finditer(r"\S+", sentence) if word.end() < budget), default=0)
    return f"{prefix}{sentence[:end]}…" if end else None


@dataclass(frozen=True)
class Opinion:
    key: str
    evidence: str
    sentiment: float


@dataclass(frozen=True)
class CardReview:
    review_id: str
    public_author_id: str | None
    rating: int
    text: str
    published_at: datetime
    opinions: tuple[Opinion, ...]


@dataclass(frozen=True)
class Highlight:
    start: int
    end: int
    sentiment: Literal["positive", "negative"]


def review_highlights(review: CardReview) -> list[Highlight]:
    # Python indexes Unicode code points. The frontend uses the same units, including for emoji.
    highlights = set()
    for opinion in review.opinions:
        start = review.text.find(opinion.evidence)
        if start >= 0 and opinion.evidence and opinion.sentiment:
            sentiment = "positive" if opinion.sentiment > 0 else "negative"
            highlights.add(Highlight(start, start + len(opinion.evidence), sentiment))
    return sorted(highlights, key=lambda row: (row.start, row.end, row.sentiment))


@dataclass(frozen=True)
class AspectChip:
    key: str
    label: str
    icon: Icon


# Short copy for known canonical aspects. Free aspects keep their stored label when no alias matches.
_CHIP_COPY: dict[str, tuple[Icon, str, str]] = {
    "quiet-space": ("quiet", "Yên tĩnh", "Quiet"),
    "study-work-friendly": ("study", "Hợp học bài", "Good for studying"),
    "drink-quality": ("coffee", "Đồ uống ngon", "Good drinks"),
    "food-quality": ("food", "Món ăn ngon", "Good food"),
    "value-for-money": ("coins", "Đáng tiền", "Good value"),
    "comfortable-space": ("seat", "Thoải mái", "Comfortable"),
    "service-quality": ("service", "Phục vụ tốt", "Good service"),
    "ổ cắm": ("plug", "Ổ cắm", "Power outlets"),
    "nhiều ổ cắm": ("plug", "Nhiều ổ cắm", "Plenty of outlets"),
    "wifi": ("wifi", "Wifi", "Wi-Fi"),
    "wifi mạnh": ("wifi", "Wifi mạnh", "Strong Wi-Fi"),
    "nhạc": ("music", "Nhạc hay", "Good music"),
    "giá rẻ": ("coins", "Giá rẻ", "Affordable"),
}
_CHIP_ALIASES = {
    "yên tĩnh": "quiet-space",
    "không gian yên tĩnh": "quiet-space",
    "ổ điện": "ổ cắm",
    "nhiều ổ điện": "nhiều ổ cắm",
    "wi-fi": "wifi",
    "wi-fi mạnh": "wifi mạnh",
    "âm nhạc": "nhạc",
}


def _known_aspect_key(key: str, label: str) -> str:
    normalized = normalize(label)
    return key if key in _CHIP_COPY else _CHIP_ALIASES.get(normalized, normalized)


def known_aspect_copy(key: str, label: str) -> str | None:
    copy = _CHIP_COPY.get(_known_aspect_key(key, label))
    return copy[1] if copy else None


def _chip(key: str, label: str, evidence: str, locale: str) -> AspectChip:
    known = _known_aspect_key(key, label)
    excerpt = normalize(evidence)
    if known == "ổ cắm" and ("nhiều ổ cắm" in excerpt or "nhiều ổ điện" in excerpt):
        known = "nhiều ổ cắm"
    if known == "wifi" and ("wifi mạnh" in excerpt or "wi-fi mạnh" in excerpt):
        known = "wifi mạnh"
    icon, vi, en = _CHIP_COPY.get(known, ("sparkle", label[:1].upper() + label[1:], label[:1].upper() + label[1:]))
    return AspectChip(key, en if locale == "en" else vi, icon)


def aspect_chips(
    reviews: list[CardReview], labels: dict[str, str], taste: Taste, boosts: dict[str, Preference], locale: str
) -> list[AspectChip]:
    by_key = defaultdict(list)
    for review in reviews:
        for opinion in review.opinions:
            by_key[opinion.key].append(opinion)

    def weight(preference: Preference | None) -> float:
        return preference.interest * preference.confidence if preference else 0.0

    # Match intent and weighted interest first, then prefer corroborated praise over isolated mentions.
    eligible = []
    for key, opinions in by_key.items():
        total = sum(opinion.sentiment for opinion in opinions)
        if key in labels and total > 0:
            priority = (weight(boosts.get(key)) + weight(taste.aspects.get(key)), len(opinions), total / len(opinions))
            chip = _chip(key, labels[key], max(opinions, key=lambda opinion: opinion.sentiment).evidence, locale)
            eligible.append((priority, key, chip))
    ordered = sorted(eligible, key=lambda row: (row[0], row[1]), reverse=True)
    unique = {}
    for _, _, chip in ordered:
        unique.setdefault(chip.label, chip)
    return list(unique.values())[:3]


def tier(semantic: float, aspect: float, *, cold_start: bool) -> Tier | None:
    # Both baseline taste signals must be strong: cosine 0.70 and aspect 0.60 pass, 0.64 and 0.60 do not.
    if cold_start:
        return None
    if semantic >= 0.65 and aspect >= 0.50:
        return "strong"
    return "match" if semantic >= 0.5 or aspect >= 0.25 else None


@dataclass(frozen=True)
class QuoteEvidence:
    review_id: str
    aspect_key: str
    text: str
    sentiment: float
    published_at: datetime


def choose_quote(quotes: list[QuoteEvidence], taste: Taste, boosts: dict[str, Preference]) -> str | None:
    def priority(quote: QuoteEvidence) -> tuple:
        preference = taste.aspects.get(quote.aspect_key)
        interest = 0.0 if preference is None else preference.interest * preference.confidence
        return (quote.aspect_key in boosts, interest, quote.sentiment, quote.published_at, quote.review_id, quote.text)

    # Pick one short, positive excerpt. The adapter supplies only current, caller-visible PUBLIC review evidence.
    quote = max((row for row in quotes if row.sentiment > 0 and 0 < len(row.text) <= 160), key=priority, default=None)
    return None if quote is None else quote.text
