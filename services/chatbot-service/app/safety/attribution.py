"""Safety · review attribution · answer author questions from the BR-09 projection."""

import re
from collections import Counter

from app.facts import TurnFacts
from app.safety.language import is_vietnamese
from app.safety.links import clean_label
from app.safety.text import fold

_VI_REVIEW = r"(?:bai )?(?:review|danh gia|nhan xet)"
_VI_REVIEW_SUBJECT = rf"{_VI_REVIEW}(?: (?:nay|do|kia))?"
_VI_AUTHOR_VERB = r"(?:viet|dang|gui|de lai)"
_EN_REVIEW = r"(?:(?:a|the|this|that) )?reviews?"
_AUTHOR_PHRASE = (
    rf"(?:ai (?:da )?(?:{_VI_AUTHOR_VERB} {_VI_REVIEW_SUBJECT}|danh gia|review|nhan xet)|"
    rf"{_VI_REVIEW_SUBJECT} (?:cua|la) ai|"
    rf"(?:tac gia|(?:danh tinh )?nguoi (?:da )?{_VI_AUTHOR_VERB})(?: cua)? {_VI_REVIEW_SUBJECT}|"
    rf"who (?:wrote|posted|left|authored) {_EN_REVIEW}|who reviewed|"
    rf"who (?:is|was) (?:the )?(?:reviewer|author of {_EN_REVIEW}))"
)
# Match review author questions without treating ordinary ownership as a review reference.
_AUTHOR_QUESTION = re.compile(rf"\b(?:{_AUTHOR_PHRASE}|{_VI_REVIEW_SUBJECT} noi .+? (?:cua|la) ai)\b")
_GENERIC_AUTHOR_QUESTION = re.compile(
    rf"(?:(?:cho minh hoi|cho minh biet|ban co biet) )?{_AUTHOR_PHRASE}(?: (?:vay|the))?"
)
# Derive history redaction from the same templates used to display visible authors.
_ATTRIBUTION = {
    True: "Review này do {name} viết.",
    False: "This review was written by {name}.",
}
_ATTRIBUTION_REDACTIONS = (
    (
        re.compile(re.escape(_ATTRIBUTION[True]).replace(r"\{name\}", r"[^\n]*?")),
        "Mình đã trả lời người viết review này.",
    ),
    (
        re.compile(re.escape(_ATTRIBUTION[False]).replace(r"\{name\}", r"[^\n]*")),
        "I answered who wrote this review.",
    ),
)
# Matches "quan" and "1" separately in "quan_1". Skips "_".
_REVIEW_WORD = re.compile(r"[^\W_]+")


def _normalize_review_text(text: str) -> str:
    return " ".join(_REVIEW_WORD.findall(fold(text)))


def redact_attribution(text: str) -> str:
    for pattern, replacement in _ATTRIBUTION_REDACTIONS:
        text = pattern.sub(replacement, text)
    return text


def review_attribution(raw_question: str, results: list[TurnFacts]) -> str | None:
    question = _normalize_review_text(raw_question)
    if not _AUTHOR_QUESTION.search(question):
        return None
    # BR-09: attribute only a uniquely identified review, and only from the visible author projection.
    reviews = {review.review_id: review for result in results for review in result.reviews}
    if not reviews and any(result.own_reviews is not None for result in results):
        return None
    question_words = Counter(question.split())
    matches = []
    for review in reviews.values():
        text = _normalize_review_text(review.text)
        words = text.split()
        overlap = (Counter(words) & question_words).total()
        # For "rev-1", matches "review rev-1" and skips "rev-10".
        review_id_pattern = rf"(?<![\w-]){re.escape(review.review_id)}(?![\w-])"
        by_id = re.search(review_id_pattern, raw_question, re.IGNORECASE)
        by_text = bool(text) and f" {text} " in f" {question} "
        # Compare shared word occurrences to 70% of the review length using integer arithmetic.
        by_overlap = len(words) >= 3 and overlap * 10 >= len(words) * 7
        if by_id or by_text or by_overlap:
            matches.append(review)

    # Use the sole visible review only for a generic question without a specific reference.
    if not matches and _GENERIC_AUTHOR_QUESTION.fullmatch(question):
        matches = list(reviews.values())
    name = clean_label(matches[0].author_name or "") if len(matches) == 1 else ""
    vietnamese = is_vietnamese(raw_question)
    if name:
        return _ATTRIBUTION[vietnamese].format(name=name)
    if vietnamese:
        return "Mình không thể xác định ai viết review này từ thông tin bạn được phép xem."
    return "I can't identify the author of this review from the information you can see."
