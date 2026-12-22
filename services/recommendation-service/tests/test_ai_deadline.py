"""The request-scoped AI budget (app.ai.deadline) keeps one request inside the frontend's 20 s abort."""

from datetime import UTC, datetime
from unittest.mock import Mock

import httpx
import pytest

from app.ai import deadline, http
from app.ai.base import AiProviderError
from app.analysis.service import ReviewAnalysisService
from app.client.post_service import TasteReview
from tests.support.fakes import EMPTY_REPLY


class FakeClock:
    def __init__(self) -> None:
        self.t = 100.0

    def __call__(self) -> float:
        return self.t


@pytest.fixture
def clock(monkeypatch) -> FakeClock:
    fake = FakeClock()
    monkeypatch.setattr(deadline, "now", fake)
    return fake


# --- deadline scope (AC3) ---------------------------------------------------------------------------------------


def test_no_scope_means_no_limit(clock):
    assert deadline.remaining_seconds() is None


def test_scope_counts_down_and_is_restored_on_exit(clock):
    with deadline.ai_deadline(15):
        clock.t += 4
        assert deadline.remaining_seconds() == 11
        clock.t += 20
        assert deadline.remaining_seconds() == -9
    assert deadline.remaining_seconds() is None


def test_nested_scope_keeps_the_earlier_deadline_and_restores_the_outer_one(clock):
    with deadline.ai_deadline(10):
        with deadline.ai_deadline(50):  # cannot extend
            assert deadline.remaining_seconds() == 10
        with deadline.ai_deadline(3):  # can tighten
            assert deadline.remaining_seconds() == 3
        assert deadline.remaining_seconds() == 10


# --- ensure_analyzed (AC1) --------------------------------------------------------------------------------------


class FakeStore:
    def __init__(self) -> None:
        self.saved: dict[str, object] = {}

    def analyses(self, ids):
        return {i: self.saved[i] for i in ids if i in self.saved}

    def analysis(self, review_id):
        return self.saved.get(review_id)

    def aspects(self, ids):
        return {}

    def replace(self, analysis, aspects):
        self.saved[analysis.review_id] = analysis


class FakeClaims:
    def try_claim(self, review_id):
        return True

    def release(self, review_id):
        pass


class SlowExtractor:
    """Every call costs ``seconds`` of fake time, like a slow vendor."""

    provider = "fake"
    model = "fake"
    configured = True

    def __init__(self, clock: FakeClock, seconds: float) -> None:
        self.clock, self.seconds, self.calls = clock, seconds, 0

    def extract(self, content, attributes):
        self.calls += 1
        self.clock.t += self.seconds
        return EMPTY_REPLY


class SlowEmbeddings:
    model = "fake"
    configured = True

    def embed(self, text):
        return [1.0]


def pending_reviews(count: int) -> list[TasteReview]:
    return [
        TasteReview(
            review_id=f"r{i}",
            place_id="p",
            primary_category_id="cafe",
            primary_category_name="Cafe",
            content=f"review text {i}",
            published_at=datetime(2026, 1, 1, tzinfo=UTC),
            content_version=1,
        )
        for i in range(count)
    ]


def make_service(clock: FakeClock, seconds_per_call: float) -> tuple[ReviewAnalysisService, SlowExtractor]:
    extractor = SlowExtractor(clock, seconds_per_call)
    service = ReviewAnalysisService(
        extractor, SlowEmbeddings(), Mock(), FakeStore(), FakeClaims(), max_new_per_request=15, clock=clock
    )
    return service, extractor


def test_analysis_stops_before_the_request_budget_is_exceeded(clock):
    service, extractor = make_service(clock, seconds_per_call=3.0)
    start = clock.t

    with deadline.ai_deadline(15):
        result = service.ensure_analyzed(pending_reviews(15), {})

    assert clock.t - start <= 15
    assert 0 < len(result) < 15
    assert extractor.calls == len(result)  # the rest stays pending for a later visit


def test_two_calls_in_one_scope_share_one_budget(clock):
    service, extractor = make_service(clock, seconds_per_call=3.0)
    reviews = pending_reviews(15)

    with deadline.ai_deadline(15):
        first = service.ensure_analyzed(reviews, {})
        calls_after_first = extractor.calls
        second = service.ensure_analyzed(reviews, {})

    assert extractor.calls == calls_after_first  # budget spent: the second call analysed nothing new
    assert len(second) == len(first)  # stored analyses are still returned


def test_without_a_scope_everything_up_to_the_cap_is_analysed(clock):
    service, extractor = make_service(clock, seconds_per_call=3.0)

    assert len(service.ensure_analyzed(pending_reviews(15), {})) == 15
    assert extractor.calls == 15


# --- post_json (AC2) --------------------------------------------------------------------------------------------


def client_with(handler) -> httpx.Client:
    return httpx.Client(transport=httpx.MockTransport(handler), timeout=httpx.Timeout(8.0, connect=5.0))


def test_post_json_timeouts_and_retries_are_capped_by_the_request_budget(clock, monkeypatch):
    sleep = Mock()
    monkeypatch.setattr(http, "sleep", sleep)
    handler = Mock(side_effect=httpx.ReadTimeout("slow"))

    with (
        client_with(handler) as client,
        deadline.ai_deadline(3),
        pytest.raises(AiProviderError, match=r"^Gemini request failed: ReadTimeout$"),
    ):
        http.post_json(client, "Gemini", "https://vendor.invalid", {}, {})

    first = handler.call_args_list[0].args[0].extensions["timeout"]
    assert sum(first.values()) <= 3.0  # without a scope the read timeout alone would be 8 s
    for call in sleep.call_args_list:  # no backoff sleep may reach past the 3 s budget
        assert call.args[0] < 3.0


def test_post_json_makes_no_request_when_the_budget_is_spent(clock):
    handler = Mock()

    with client_with(handler) as client, deadline.ai_deadline(0), pytest.raises(AiProviderError) as error:
        http.post_json(client, "Gemini", "https://vendor.invalid", {"k": "secret"}, {"review": "private"})

    handler.assert_not_called()
    assert "secret" not in str(error.value)
    assert "private" not in str(error.value)
