"""Every yes/no decision the chatbot takes from the wording alone, under one name each.

`test_decisions.py` holds the expected results. A refactor that moves these functions edits the imports here and
leaves that table untouched.
"""

from app.intents import (
    current_location_intent,
    mentions_surroundings,
    nearby_search_intent,
    reviews_need_the_model,
    wants_places_too,
)
from app.safety.input_filters import is_poisoned_history_entry
from app.safety.input_scope import check_input_guardrail
from app.safety.language import is_vietnamese
from app.safety.leak_guard import check_output_guardrail, ends_in_partial_leak_marker
from app.safety.text import fold
from app.safety.unsupported import unsupported_answer
from app.tools.my_reviews import MyReviews

_DECISIONS = {
    "refused": lambda text: check_input_guardrail(text) is not None,
    "unsupported": lambda text: unsupported_answer(text) is not None,
    "surroundings": lambda text: mentions_surroundings(fold(text)),
    "nearby_search": lambda text: nearby_search_intent().search(fold(text)) is not None,
    "where_am_i": lambda text: current_location_intent().search(fold(text)) is not None,
    "own_reviews": lambda text: MyReviews.intent.search(fold(text)) is not None,
    "reviews_need_model": lambda text: reviews_need_the_model(fold(text)),
    "location_needs_model": lambda text: wants_places_too(fold(text)),
    "bad_user_history": lambda text: is_poisoned_history_entry("user", text),
    "bad_bot_history": lambda text: is_poisoned_history_entry("assistant", text),
    "blocked_answer": lambda text: check_output_guardrail("hỏi", text, ("search_places",)) is not None,
    "partial_leak": lambda text: ends_in_partial_leak_marker(text, ("search_places",)),
}


def language(text: str) -> str:
    return "vi" if is_vietnamese(text) else "en"


def decisions(text: str) -> str:
    """The names of the decisions that say yes, in the order above."""
    return " ".join(name for name, decide in _DECISIONS.items() if decide(text))
