"""Tests run against a REAL PostgreSQL (the claim and unique-label guarantees are database features).

Connection: the DB_HOST / DB_PORT / DB_USER / DB_PASSWORD variables of the service (defaults: localhost:5432,
sma/sma); the database is ``recommendation_test`` and is created when missing. Its schema is rebuilt from the
Alembic migration once per run and emptied before every test.
"""

import os
from collections.abc import Iterator

import pytest
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.orm import Session, sessionmaker

from app.config import Settings
from app.db import make_engine, make_session_factory
from app.migrations import upgrade_to_head
from tests.support.fakes import FakeAspectExtractor, FakeEmbeddingProvider, FakePostService

TEST_DATABASE = os.environ.get("RECOMMENDATION_TEST_DB", "recommendation_test")


@pytest.fixture(scope="session")
def settings() -> Settings:
    return Settings(
        db_name=TEST_DATABASE, eureka_enabled=False, kafka_enabled=False, post_service_url="http://post-service.invalid"
    )


def _ensure_database(settings: Settings) -> None:
    admin = create_engine(settings.database_url().set(database="postgres"), isolation_level="AUTOCOMMIT")
    with admin.connect() as connection:
        exists = connection.scalar(text("select 1 from pg_database where datname = :name"), {"name": TEST_DATABASE})
        if not exists:
            connection.execute(text(f'create database "{TEST_DATABASE}"'))
    admin.dispose()


@pytest.fixture(scope="session")
def engine(settings: Settings) -> Iterator[Engine]:
    _ensure_database(settings)
    engine = make_engine(settings.database_url())
    with engine.begin() as connection:
        connection.execute(text("drop schema public cascade"))
        connection.execute(text("create schema public"))
    upgrade_to_head(settings.database_url())
    yield engine
    engine.dispose()


@pytest.fixture
def sessions(engine: Engine) -> Iterator[sessionmaker[Session]]:
    with engine.begin() as connection:
        connection.execute(
            text(
                "truncate analysis_claim, user_taste_vector, user_aspect_override, review_aspect, "
                "review_analysis, canonical_aspect, place_ai_profile, recommendation_dismissal, "
                "recommendation_saved_place, recommendation_event, recommendation_impression, ranking_model, "
                "proactive_preference, proactive_input_event, proactive_place_approval, proactive_notification, "
                "proactive_place_retry cascade"
            )
        )
    yield make_session_factory(engine)


@pytest.fixture
def extractor() -> FakeAspectExtractor:
    return FakeAspectExtractor()


@pytest.fixture
def embeddings() -> FakeEmbeddingProvider:
    return FakeEmbeddingProvider()


@pytest.fixture
def post_service() -> FakePostService:
    return FakePostService()
