"""Turns the LLM's raw JSON into trusted ``ExtractedAspect`` values. The model is never trusted blindly:

* malformed JSON or a missing ``aspects`` array rejects the whole reply;
* an item whose ``evidence`` is not an exact substring of the review is dropped (hallucination);
* sentiment is clamped to [-1, 1]; a non-numeric one drops the item;
* an ``attributeId`` outside the review category's catalog is ignored and the item becomes a free aspect named by
  its label (Invariant 8.3-7: only real catalog ids may be treated as official).
"""

import json
from dataclasses import dataclass
from typing import Any

from app.ai.base import AiProviderError, AttributeOption

MAX_ASPECTS = 10
MAX_LABEL_LENGTH = 60
MAX_EVIDENCE_LENGTH = 500


@dataclass(frozen=True)
class ExtractedAspect:
    """One validated opinion. ``attribute_id`` is set only for an official attribute of the review's category."""

    label: str
    attribute_id: str | None
    sentiment: float
    evidence: str


def parse(raw_json: str, review_content: str, category_attributes: list[AttributeOption]) -> list[ExtractedAspect]:
    items = _aspects_array(raw_json)
    catalog = {option.id: option for option in category_attributes}
    accepted: list[ExtractedAspect] = []
    for item in items:
        if len(accepted) == MAX_ASPECTS:
            break
        aspect = _valid_aspect(item, review_content, catalog)
        if aspect is not None:
            accepted.append(aspect)
    return accepted


def _aspects_array(raw_json: str) -> list[Any]:
    try:
        root = json.loads(raw_json)
    except (TypeError, ValueError) as malformed:
        raise AiProviderError("AI reply is not valid JSON") from malformed
    aspects = root.get("aspects") if isinstance(root, dict) else None
    if not isinstance(aspects, list):
        raise AiProviderError("AI reply has no 'aspects' array")
    return aspects


def _valid_aspect(item: Any, content: str, catalog: dict[str, AttributeOption]) -> ExtractedAspect | None:
    if not isinstance(item, dict):
        return None
    evidence = item.get("evidence")
    sentiment = item.get("sentiment")
    evidence = evidence.strip() if isinstance(evidence, str) else ""
    is_number = isinstance(sentiment, int | float) and not isinstance(sentiment, bool)
    if not evidence or len(evidence) > MAX_EVIDENCE_LENGTH or evidence not in content or not is_number:
        return None
    clamped = max(-1.0, min(1.0, float(sentiment)))

    attribute_id = item.get("attributeId")
    official = catalog.get(attribute_id) if isinstance(attribute_id, str) else None
    if official is not None:
        return ExtractedAspect(official.name, official.id, clamped, evidence)
    label = item.get("aspect")
    label = label.strip() if isinstance(label, str) else ""
    if not label or len(label) > MAX_LABEL_LENGTH:
        return None
    return ExtractedAspect(label, None, clamped, evidence)
