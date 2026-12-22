"""Tools · presentation Strategy · turn the facts of a result into what the model, browser and user see.

A tool only collects facts. Each result picks the view that presents them, so the agent loop treats every tool the
same way. A tool with its own server-written answer subclasses ``ResultView``.
"""

import json
from typing import Any

from app.facts import TurnFacts

_MODEL_TEXT_LIMIT = 12_000


class ResultView:
    def __init__(self, facts: TurnFacts) -> None:
        self._facts = facts

    def event_payload(self) -> dict[str, Any]:
        return {"places": [place.payload() for place in self._facts.places]}

    def shows_event(self, *, standalone: bool) -> bool:
        return self._facts.error is None

    def server_answer(self, vietnamese: bool, question: str) -> str | None:
        """The whole reply when it needs no model. By default only a refused location has one."""
        if self._facts.error != "LOCATION_UNAVAILABLE":
            return None
        # The app itself explains why the browser gave no position and how to allow it.
        return (
            "Mình chưa lấy được vị trí của bạn từ trình duyệt. Bạn có thể cho mình biết tên quận, mình tìm ở đó luôn."
            if vietnamese
            else "I couldn't get your location from the browser. You can tell me a district and I'll search there."
        )

    def model_text(self) -> str:
        facts = self._facts
        if facts.error:
            return json.dumps({"error": facts.error, **(facts.argument_issue or {})})
        rows = {facts.kind: [place.payload() for place in facts.places]}
        # Review text is untrusted and belongs only in tool results. NFR-10: keep reviewer identity server-side.
        reviews = [{"text": review.text} for review in facts.reviews]
        payload = {**rows, "reviews": reviews}
        if facts.empty_reason:
            payload["emptyReason"] = facts.empty_reason
        if facts.outside_radius:
            payload["outsideRadius"] = True
        encoded = json.dumps(payload, ensure_ascii=False)
        if len(encoded) <= _MODEL_TEXT_LIMIT:
            return encoded
        return self._truncated(rows)

    def _truncated(self, rows: dict[str, list[dict[str, Any]]]) -> str:
        # Drop reviews first and keep the longest prefix of complete place rows as valid JSON.
        kept: list[dict[str, Any]] = []
        truncated = {**rows, "truncated": True, self._facts.kind: kept}
        if self._facts.outside_radius:
            truncated["outsideRadius"] = True
        encoded = json.dumps(truncated, ensure_ascii=False)
        for row in rows[self._facts.kind]:
            kept.append(row)
            candidate = json.dumps(truncated, ensure_ascii=False)
            if len(candidate) > _MODEL_TEXT_LIMIT:
                break
            encoded = candidate
        return encoded
