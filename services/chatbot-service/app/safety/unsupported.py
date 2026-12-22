"""Safety · unsupported requests · answer features the assistant does not have without asking the model.

A fixed sentence cannot invent a taste profile, a friend's opinion or a schedule. The system prompt covers the
wordings the patterns in `app.intents` miss.
"""

from app.intents import asks_for_unsupported_feature
from app.safety.language import is_vietnamese
from app.safety.text import fold

UNSUPPORTED_VI = (
    "Mình chưa hỗ trợ gợi ý theo gu, xem bạn bè đánh giá hay lên lịch trình, nhưng mình có thể tìm, xem và so sánh "
    "địa điểm, đọc đánh giá của chính bạn và tìm quán gần bạn."
)
UNSUPPORTED_EN = (
    "I don't support taste-based picks, friends' ratings or itineraries yet, but I can find, show and compare places, "
    "read your own reviews and find places near you."
)


def unsupported_answer(question: str) -> str | None:
    if not asks_for_unsupported_feature(fold(question)):
        return None
    return UNSUPPORTED_VI if is_vietnamese(question) else UNSUPPORTED_EN
