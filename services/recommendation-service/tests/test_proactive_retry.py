import json
from datetime import timedelta
from threading import Event
from types import SimpleNamespace

import pytest
from alembic.config import Config
from sqlalchemy import inspect, select, text

from alembic import command
from app.ai.base import AiProviderError
from app.client.recommendation_inputs import Relationships
from app.config import SERVICE_ROOT
from app.migrations import upgrade_to_head
from app.models import ProactiveInputEvent, ProactiveNotification, ProactivePlaceRetry
from app.recommendations.proactive import PLACE_MODERATION, POST_CREATED
from app.recommendations.proactive_policy import NEW_PLACE_WINDOW, retry_delay
from tests.test_recommendation_api import (
    NOW,
    _approval,
    _quiet_cafe,
    _taste_for,
)
from tests.test_recommendation_api import (
    harness as harness,
)
from tests.test_recommendation_api import (
    proactive as proactive,
)


class FakeConsumer:
    def __init__(self, *records):
        self.records = list(records)
        self.commits = 0

    def poll(self, *, timeout_ms, max_records):
        assert max_records == 1
        return {0: [self.records.pop(0)]} if self.records else {}

    def commit(self):
        self.commits += 1


def _record(topic, payload, at):
    return SimpleNamespace(topic=topic, value=json.dumps(payload).encode(), timestamp=int(at.timestamp() * 1000))


def _fail_analysis(monkeypatch, harness, review):
    working = harness.extractor.extract
    failed_calls = []

    def extract(content, attributes):
        if content == review.content:
            failed_calls.append(content)
            raise AiProviderError("Gemini quota")
        return working(content, attributes)

    monkeypatch.setattr(harness.extractor, "extract", extract)
    return working, failed_calls


def _retry_state(harness, place):
    with harness.sessions() as session:
        row = session.get(ProactivePlaceRetry, place.place_id)
        return (row.attempts, row.next_attempt_at) if row is not None else None


def test_worker_retries_failed_review_and_publishes_once(harness, proactive, monkeypatch):
    _taste_for(harness, "minh", "quiet")
    place = _quiet_cafe(harness)
    failed = place.reviews[1]
    working, failed_calls = _fail_analysis(monkeypatch, harness, failed)
    proactive.dispatch(PLACE_MODERATION, _approval(place))
    with harness.sessions() as session:
        assert session.scalar(select(ProactiveNotification)) is None
    assert _retry_state(harness, place) == (0, NOW + timedelta(minutes=1))

    monkeypatch.setattr(harness.extractor, "extract", working)
    consumer, sent = FakeConsumer(), []
    proactive.worker._step(consumer, sent.append, Event())
    assert sent == []
    proactive.clock.now += timedelta(minutes=1)
    proactive.worker._step(consumer, sent.append, Event())
    proactive.worker._step(consumer, sent.append, Event())

    assert [(event.recipient_id, event.place_id) for event in sent] == [("minh", place.place_id)]
    with harness.sessions() as session:
        row = session.get(ProactiveNotification, ("minh", place.place_id))
        assert row.sent_at == proactive.clock.now
        assert row.event_id == sent[0].event_id
    assert _retry_state(harness, place) is None
    assert failed_calls == [failed.content]
    assert all(harness.extractor.received_contents.count(review.content) == 1 for review in place.reviews)


def test_retry_backoff_has_four_delays():
    assert [retry_delay(attempts) for attempts in range(4)] == [
        timedelta(minutes=minutes) for minutes in (1, 5, 30, 120)
    ]
    assert retry_delay(4) is None


def test_retry_schedule_is_preserved_and_removed_after_four_attempts(harness, proactive, monkeypatch):
    place = _quiet_cafe(harness)
    failed = place.reviews[1]
    _, failed_calls = _fail_analysis(monkeypatch, harness, failed)
    proactive.dispatch(PLACE_MODERATION, _approval(place))
    consumer, sent = FakeConsumer(), []
    for attempts, minutes in enumerate((1, 5, 30, 120)):
        due = proactive.clock.now + timedelta(minutes=minutes)
        assert _retry_state(harness, place) == (attempts, due)
        proactive.clock.now = due - timedelta(seconds=1)
        # A new publication can evaluate the place, but must preserve the pending retry's backoff.
        if attempts == 1:
            proactive.dispatch(POST_CREATED, {"postId": failed.review_id, "authorId": failed.author_id})
        proactive.worker._step(consumer, sent.append, Event())
        assert _retry_state(harness, place) == (attempts, due)
        proactive.clock.now = due
        proactive.worker._step(consumer, sent.append, Event())
    assert _retry_state(harness, place) is None
    assert failed_calls == [failed.content] * 6  # Initial refresh, one Kafka event and four scheduled retries.
    assert sent == []


@pytest.mark.parametrize("state", ["expired", "unavailable", "analysed"])
def test_retry_removes_ineligible_or_completed_place(harness, proactive, monkeypatch, state):
    place = _quiet_cafe(harness)
    failed = place.reviews[1]
    working, failed_calls = _fail_analysis(monkeypatch, harness, failed)
    approved_at = NOW - NEW_PLACE_WINDOW + timedelta(seconds=30) if state == "expired" else NOW
    proactive.dispatch(PLACE_MODERATION, _approval(place, at=approved_at))
    due = min(NOW + timedelta(minutes=1), approved_at + NEW_PLACE_WINDOW)
    assert _retry_state(harness, place) == (0, due)

    if state == "unavailable":
        place.business_status = "CLOSED"
    elif state == "analysed":
        monkeypatch.setattr(harness.extractor, "extract", working)
        # The shared taste path can finish the missing analysis before the proactive retry is due.
        harness.client.app.state.taste_service.snapshot(failed.author_id)
        assert failed.content in harness.extractor.received_contents

    calls_before = harness.extractor.calls
    proactive.clock.now = due
    proactive.worker._step(FakeConsumer(), lambda _event: pytest.fail("unexpected notification"), Event())
    assert _retry_state(harness, place) is None
    assert harness.extractor.calls == calls_before
    assert failed_calls == [failed.content]


@pytest.mark.parametrize("review_kind", ["blank", "anonymous", "friends"])
def test_retry_requires_identifiable_public_review_text(harness, proactive, monkeypatch, review_kind):
    place = _quiet_cafe(harness)
    failed = place.reviews[1]
    if review_kind == "blank":
        failed.content = " "
    elif review_kind == "anonymous":
        failed.author_id = None
    else:
        failed.visibility = "FRIENDS"
    _fail_analysis(monkeypatch, harness, failed)

    proactive.dispatch(PLACE_MODERATION, _approval(place))

    assert _retry_state(harness, place) is None


def test_retry_respects_sent_history_opt_out_daily_limit_and_blocks(harness, proactive, monkeypatch):
    _taste_for(harness, "already-sent", "quiet")
    place = _quiet_cafe(harness, count=3)
    working, _ = _fail_analysis(monkeypatch, harness, place.reviews[2])
    proactive.dispatch(PLACE_MODERATION, _approval(place))
    sent = []
    assert proactive.deliver_next(sent.append)
    assert [event.recipient_id for event in sent] == ["already-sent"]
    assert _retry_state(harness, place) is not None

    for user in ("opted-out", "at-limit", "blocked", "eligible"):
        _taste_for(harness, user, "quiet")
    proactive.store.set_enabled("opted-out", False)
    harness.relationships.by_user["blocked"] = Relationships(friend_ids=set(), blocked_ids={"reviewer-2"})
    # A new UTC day allows the same-place history and today's daily limit to be tested independently.
    proactive.clock.now += timedelta(days=1)
    with proactive.store.evaluation(PLACE_MODERATION, "other") as evaluation:
        evaluation.record_approval("other", proactive.clock.now)
        evaluation.queue("at-limit", "other", "Other", "reason", proactive.clock.now, set())
    assert proactive.deliver_next(lambda _event: None)

    monkeypatch.setattr(harness.extractor, "extract", working)
    proactive.worker._step(FakeConsumer(), sent.append, Event())

    assert [event.recipient_id for event in sent] == ["already-sent", "eligible"]
    with harness.sessions() as session:
        users = session.scalars(
            select(ProactiveNotification.user_id).where(ProactiveNotification.place_id == place.place_id)
        )
        assert set(users) == {"already-sent", "eligible"}


def test_kafka_commits_stale_record_without_dispatch_and_processes_fresh_record(harness, proactive):
    place = _quiet_cafe(harness)
    payload = _approval(place)
    consumer = FakeConsumer(
        _record(PLACE_MODERATION, payload, NOW - NEW_PLACE_WINDOW - timedelta(milliseconds=1)),
        _record(PLACE_MODERATION, payload, NOW - NEW_PLACE_WINDOW + timedelta(milliseconds=1)),
    )
    sent = []
    proactive.worker._step(consumer, sent.append, Event())
    assert consumer.commits == 1
    assert harness.taste.requested_authors == []
    assert harness.extractor.calls == 0
    with harness.sessions() as session:
        assert session.scalar(select(ProactiveInputEvent)) is None

    proactive.worker._step(consumer, sent.append, Event())
    assert consumer.commits == 2
    assert harness.taste.requested_authors == ["proposer"]
    assert harness.extractor.received_contents == [review.content for review in place.reviews]


def test_migration_0006_applies_on_top_of_0005(engine, settings):
    url = settings.database_url()
    config = Config(str(SERVICE_ROOT / "alembic.ini"))
    config.set_main_option("script_location", str(SERVICE_ROOT / "alembic"))
    config.set_main_option("sqlalchemy.url", url.render_as_string(hide_password=False).replace("%", "%%"))
    command.downgrade(config, "0005")
    try:
        assert not inspect(engine).has_table("proactive_place_retry")
        with engine.begin() as connection:
            connection.execute(
                text("insert into proactive_place_approval (place_id, approved_at) values ('migration-test', now())")
            )
        command.upgrade(config, "0006")
        assert inspect(engine).get_pk_constraint("proactive_place_retry")["constrained_columns"] == ["place_id"]
        with engine.begin() as connection:
            assert connection.scalar(text("select version_num from alembic_version")) == "0006"
            approval = connection.scalar(
                text("delete from proactive_place_approval where place_id = 'migration-test' returning place_id")
            )
            assert approval == "migration-test"
    finally:
        upgrade_to_head(url)
