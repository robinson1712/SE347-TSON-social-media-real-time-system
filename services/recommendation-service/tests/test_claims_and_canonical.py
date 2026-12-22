"""AC6 (database guarantees, real PostgreSQL): claims are exclusive and expire; canonical aspects are unique."""

import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError

from app.analysis import labels
from app.analysis.canonicalizer import AspectCanonicalizer
from app.analysis.claims import AnalysisClaims
from app.models import CanonicalAspect
from tests.support.fakes import FakeEmbeddingProvider


class ControllableClock:
    def __init__(self) -> None:
        self.now = datetime(2026, 12, 1, tzinfo=UTC)

    def __call__(self) -> datetime:
        return self.now


def test_only_one_request_holds_the_claim_at_a_time(sessions) -> None:
    claims = AnalysisClaims(sessions, timedelta(minutes=5))

    assert claims.try_claim("r1")
    assert not claims.try_claim("r1")
    assert claims.try_claim("r2")  # other reviews are independent


def test_releasing_lets_the_next_request_claim(sessions) -> None:
    claims = AnalysisClaims(sessions, timedelta(minutes=5))
    claims.try_claim("r1")
    claims.release("r1")

    assert claims.try_claim("r1")


def test_a_claim_older_than_the_timeout_is_taken_over_but_a_fresh_one_is_not(sessions) -> None:
    clock = ControllableClock()
    claims = AnalysisClaims(sessions, timedelta(minutes=5), clock)
    claims.try_claim("r1")

    clock.now += timedelta(minutes=4)
    assert not claims.try_claim("r1")

    clock.now += timedelta(minutes=2)  # 6 minutes since the claim: its holder is presumed crashed
    assert claims.try_claim("r1")
    assert not claims.try_claim("r1")  # the takeover renewed the claim


def test_exactly_one_of_many_simultaneous_requests_wins_a_claim(sessions) -> None:
    claims = AnalysisClaims(sessions, timedelta(minutes=5))
    start = threading.Barrier(8)

    def contend() -> bool:
        start.wait()
        return claims.try_claim("r1")

    with ThreadPoolExecutor(8) as pool:
        results = list(pool.map(lambda _: contend(), range(8)))

    assert results.count(True) == 1


def test_labels_are_normalized_to_nfc_trimmed_collapsed_lower_case() -> None:
    assert labels.normalize("  Nhạc   To ") == "nhạc to"
    decomposed = "nha" + chr(0x323) + "c"  # a + combining dot below
    assert labels.normalize(decomposed) == labels.normalize("nh" + chr(0x1EA1) + "c")  # decomposed == composed


def test_the_same_label_in_another_case_or_spacing_is_one_canonical_aspect(sessions) -> None:
    canonicalizer = AspectCanonicalizer(sessions, FakeEmbeddingProvider())

    key = canonicalizer.free_key("Nhạc")

    assert canonicalizer.free_key(" nhạc ") == key
    assert canonicalizer.free_key("NHẠC  ") == key
    with sessions() as session:
        assert (
            len(list(session.scalars(select(CanonicalAspect).where(CanonicalAspect.official_attribute_id.is_(None)))))
            == 1
        )


def test_similar_labels_merge_when_cosine_is_at_least_085_and_unrelated_ones_do_not(sessions) -> None:
    embeddings = FakeEmbeddingProvider()
    embeddings.script("ổ cắm", 1, 0, 0)
    embeddings.script("ổ điện", 0.97, 0.1, 0)  # cosine ~ 0.995
    embeddings.script("nhạc", 0, 1, 0)
    canonicalizer = AspectCanonicalizer(sessions, embeddings)

    socket_key = canonicalizer.free_key("ổ cắm")

    assert canonicalizer.free_key("ổ điện") == socket_key
    assert canonicalizer.free_key("nhạc") != socket_key


def test_the_same_new_free_label_created_concurrently_yields_one_row(sessions) -> None:
    canonicalizer = AspectCanonicalizer(sessions, FakeEmbeddingProvider())
    start = threading.Barrier(8)

    def create() -> str:
        start.wait()
        return canonicalizer.free_key("view đẹp")

    with ThreadPoolExecutor(8) as pool:
        keys = list(pool.map(lambda _: create(), range(8)))

    assert len(set(keys)) == 1
    with sessions() as session:
        assert session.scalar(text("select count(*) from canonical_aspect")) == 1


def test_creating_the_same_official_aspect_concurrently_does_not_raise(sessions) -> None:
    canonicalizer = AspectCanonicalizer(sessions, FakeEmbeddingProvider())
    start = threading.Barrier(8)

    def create() -> str:
        start.wait()
        return canonicalizer.official_key("drink-quality", "Chất lượng đồ uống")

    with ThreadPoolExecutor(8) as pool:
        keys = list(pool.map(lambda _: create(), range(8)))

    assert set(keys) == {"drink-quality"}
    with sessions() as session:
        assert session.scalar(text("select count(*) from canonical_aspect")) == 1


def test_the_database_itself_rejects_a_second_free_aspect_with_the_same_normalized_label(sessions) -> None:
    with sessions() as session, session.begin():
        session.add(CanonicalAspect(aspect_key="free-a", label="Nhạc", normalized_label="nhạc"))

    with pytest.raises(IntegrityError), sessions() as session, session.begin():
        session.add(CanonicalAspect(aspect_key="free-b", label="nhạc ", normalized_label="nhạc"))
