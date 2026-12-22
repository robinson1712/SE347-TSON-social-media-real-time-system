"""Tools · own reviews view · list the stored reviews on the server.

The model found the right reviews but often forgot the stars, so a plain listing never goes back to it.
"""

import json
import re

from app.facts import OwnReview, TurnFacts
from app.intents import reviews_need_the_model
from app.safety.input_scope import check_input_guardrail
from app.safety.links import clean_label, place_reference
from app.safety.normalize import clean_visible
from app.safety.text import fold
from app.tools.presentation import ResultView


class OwnReviewsView(ResultView):
    def __init__(self, facts: TurnFacts, total_found: int) -> None:
        super().__init__(facts)
        self._total_found = total_found

    def server_answer(self, vietnamese: bool, question: str) -> str | None:
        if self._facts.error is not None or reviews_need_the_model(fold(question)):
            return super().server_answer(vietnamese, question)
        reviews = self._facts.own_reviews
        if not reviews:
            return "Bạn chưa có đánh giá nào phù hợp." if vietnamese else "You have no matching reviews."
        links = {place.place_id: place.link for place in self._facts.places}
        intro = _intro(len(reviews), self._total_found, vietnamese=vietnamese)
        return "\n".join([intro, *(_row(review, links, vietnamese=vietnamese) for review in reviews)])

    def model_text(self) -> str:
        visible_ids = {place.place_id for place in self._facts.places}
        payload = {
            "totalFound": self._total_found,
            "ownReviews": [
                {
                    "placeName": review.place_name,
                    "link": f"/places/{review.place_id}" if review.place_id in visible_ids else None,
                    "ownScore": review.score,
                    "date": review.created_at.date().isoformat(),
                    "text": review.text,
                    "attributeLabels": review.attribute_labels,
                }
                for review in self._facts.own_reviews or []
            ],
        }
        if self._facts.empty_reason:
            payload["emptyReason"] = self._facts.empty_reason
        return json.dumps(payload, ensure_ascii=False)


def _intro(shown: int, total: int, *, vietnamese: bool) -> str:
    if vietnamese:
        intro = "Đây là đánh giá gần nhất của bạn" if shown == 1 else f"Đây là {shown} đánh giá gần nhất của bạn"
    else:
        intro = "Here is your latest review" if shown == 1 else f"Here are your {shown} latest reviews"
    if total > shown:
        # 12 matches and 5 shown: "Đây là 5 đánh giá gần nhất của bạn, trong 12 đánh giá phù hợp:".
        intro += f", trong {total} đánh giá phù hợp" if vietnamese else f", out of {total}"
    return f"{intro}:"


def _row(review: OwnReview, links: dict[str, str], *, vietnamese: bool) -> str:
    name = clean_label(review.place_name or "") or (
        "Địa điểm không còn thông tin" if vietnamese else "Unavailable place"
    )
    if review.place_id in links:
        name = place_reference(links[review.place_id], name)
    if review.score is None:
        score = "bạn chưa chấm sao" if vietnamese else "no star rating"
    elif vietnamese:
        score = f"bạn chấm {review.score} sao"
    else:
        score = f"you rated it {review.score} star{'' if review.score == 1 else 's'}"
    row = f"- {name} — {score}, {review.created_at:%d/%m/%Y}"
    # Review text is untrusted: show plain text only, and leave out anything that reads like an instruction.
    text = re.sub(r"[\x60*_\[\]<>~]", "", clean_label(clean_visible(review.text)))
    return f"{row}: “{text}”" if text and check_input_guardrail(text) is None else f"{row}."
