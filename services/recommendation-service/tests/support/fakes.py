"""Test doubles. The fake AI providers exist ONLY here (never in app/): they are the deterministic stand-ins that
justify the Strategy interfaces next to the real vendor Adapters."""

import threading
import time

from app.ai.base import AttributeOption
from app.client.post_service import ReviewTasteInput

EMPTY_REPLY = '{"aspects":[]}'


class FakeAspectExtractor:
    """Replies are scripted per review text; every call and its input is recorded."""

    provider = "fake"
    model = "fake-model"

    def __init__(self) -> None:
        self.configured = True
        self.delay_seconds = 0.0
        self._replies: dict[str, str] = {}
        self._received: list[str] = []
        self._lock = threading.Lock()

    def script(self, review_content: str, raw_json_reply: str) -> None:
        self._replies[review_content] = raw_json_reply

    @property
    def received_contents(self) -> list[str]:
        with self._lock:
            return list(self._received)

    @property
    def calls(self) -> int:
        return len(self.received_contents)

    def extract(self, review_content: str, category_attributes: list[AttributeOption]) -> str:
        with self._lock:
            self._received.append(review_content)
        if self.delay_seconds:
            time.sleep(self.delay_seconds)  # simulates a slow model so that concurrent requests really overlap
        return self._replies.get(review_content, EMPTY_REPLY)


class FakeEmbeddingProvider:
    """Scripted vectors per text, otherwise a distinct one-hot vector."""

    model = "fake-embedding"
    _DIMENSIONS = 8

    def __init__(self) -> None:
        self.configured = True
        self._vectors: dict[str, list[float]] = {}
        self._received: list[str] = []
        self._lock = threading.Lock()

    def script(self, text: str, *vector: float) -> None:
        self._vectors[text] = list(vector)

    @property
    def received_texts(self) -> list[str]:
        with self._lock:
            return list(self._received)

    def embed(self, text: str) -> list[float]:
        with self._lock:
            self._received.append(text)
        if text in self._vectors:
            return self._vectors[text]
        one_hot = [0.0] * self._DIMENSIONS
        one_hot[sum(text.encode()) % self._DIMENSIONS] = 1.0
        return one_hot


class FakePostService:
    """post-service stand-in. It only has a read method: the service under test cannot write through it."""

    def __init__(self) -> None:
        self.failure: Exception | None = None
        self._inputs: dict[str, ReviewTasteInput] = {}
        self.requested_authors: list[str] = []

    def returns(self, author_id: str, taste_input: ReviewTasteInput) -> None:
        self._inputs[author_id] = taste_input

    def taste_input(self, author_id: str) -> ReviewTasteInput:
        self.requested_authors.append(author_id)
        if self.failure is not None:
            raise self.failure
        return self._inputs[author_id]
