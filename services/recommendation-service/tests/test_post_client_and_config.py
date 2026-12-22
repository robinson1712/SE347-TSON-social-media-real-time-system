"""post-service client, Eureka lookup and the cloud-profile database URL."""

from unittest.mock import Mock

import httpx
import pytest
import respx
from fastapi.testclient import TestClient

from app import db, main
from app.client.post_service import PostServiceUnavailableError, PostTasteClient
from app.config import Settings
from app.eureka import ServiceDirectory

TASTE_REPLY = {
    "reviews": [
        {
            "reviewId": "r1",
            "placeId": "p1",
            "primaryCategoryId": "cafe",
            "primaryCategoryName": "Cà phê",
            "content": "ngon",
            "publishedAt": "2026-12-06T07:31:49.247829400Z",
            "contentVersion": 1,
            "attributeAnswers": [
                {"attributeId": "quiet-space", "attributeName": "Yên tĩnh", "score": 2, "placeAverageScore": 4.0}
            ],
        }
    ],
    "selectionRates": [
        {
            "attributeId": "quiet-space",
            "attributeName": "Yên tĩnh",
            "categoryId": "cafe",
            "answeredReviews": 40,
            "totalReviews": 100,
        }
    ],
}


@respx.mock
def test_the_client_reads_the_internal_endpoint_with_the_author_id_and_parses_the_reply() -> None:
    route = respx.get("http://post/internal/reviews/taste-input").respond(json=TASTE_REPLY)

    result = PostTasteClient(httpx.Client(), lambda: "http://post").taste_input("u1")

    assert route.calls.last.request.url.params["authorId"] == "u1"
    assert result.reviews[0].attribute_answers[0].place_average_score == 4
    assert result.selection_rates[0].total_reviews == 100


@respx.mock
@pytest.mark.parametrize("failure", [httpx.ConnectTimeout("slow"), httpx.Response(503), httpx.Response(200, text="x")])
def test_any_post_service_failure_becomes_one_error(failure: object) -> None:
    route = respx.get("http://post/internal/reviews/taste-input")
    if isinstance(failure, Exception):
        route.mock(side_effect=failure)
    else:
        route.mock(return_value=failure)

    with pytest.raises(PostServiceUnavailableError):
        PostTasteClient(httpx.Client(), lambda: "http://post").taste_input("u1")


@respx.mock
def test_post_service_is_discovered_through_eureka_and_cached() -> None:
    route = respx.get("http://eureka:8761/eureka/apps/POST-SERVICE").respond(
        json={
            "application": {
                "instance": [
                    {"status": "DOWN", "ipAddr": "10.0.0.9", "port": {"$": 1}},
                    {"status": "UP", "ipAddr": "10.0.0.5", "port": {"$": 8084}},
                ]
            }
        }
    )
    directory = ServiceDirectory(Settings(eureka_uri="http://eureka:8761/eureka/"), httpx.Client())

    assert directory.post_service_url() == "http://10.0.0.5:8084"
    assert directory.post_service_url() == "http://10.0.0.5:8084"
    assert route.call_count == 1


@respx.mock
def test_eureka_discovery_prefers_hostname_over_private_ip() -> None:
    respx.get("http://eureka:8761/eureka/apps/POST-SERVICE").respond(
        json={
            "application": {
                "instance": [
                    {"status": "UP", "hostName": "127.0.0.1", "ipAddr": "10.0.0.4", "port": {"$": 8084}},
                ]
            }
        }
    )
    directory = ServiceDirectory(Settings(eureka_uri="http://eureka:8761/eureka/"), httpx.Client())

    assert directory.post_service_url() == "http://127.0.0.1:8084"


def test_a_fixed_post_service_url_bypasses_eureka() -> None:
    directory = ServiceDirectory(Settings(post_service_url="http://fixed:1/"), httpx.Client())

    assert directory.post_service_url() == "http://fixed:1"


def test_the_local_database_url_uses_the_service_defaults() -> None:
    url = Settings(db_host="h", db_user="u", db_password="p", db_port=1, db_name="d").database_url()

    assert url.render_as_string(hide_password=False) == "postgresql+psycopg://u:p@h:1/d"


def test_the_cloud_profile_jdbc_url_is_translated_with_its_schema() -> None:
    settings = Settings(
        cloud_postgres_jdbc_url="jdbc:postgresql://db.example:6543/postgres?sslmode=require&currentSchema=sma_recommendation",
        cloud_postgres_username="svc",
        cloud_postgres_password="pw",
    )

    url = settings.database_url()

    assert (url.host, url.port, url.database, url.username) == ("db.example", 6543, "postgres", "svc")
    assert dict(url.query) == {"sslmode": "require", "options": "-c search_path=sma_recommendation"}


def test_db_pool_defaults_and_env_overrides(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("DB_POOL_SIZE", raising=False)
    monkeypatch.delenv("DB_MAX_OVERFLOW", raising=False)
    defaults = Settings()
    assert (defaults.db_pool_size, defaults.db_max_overflow) == (2, 0)

    captured: dict[str, object] = {}

    def fake_create_engine(url: object, **kwargs: object) -> str:
        captured["url"] = url
        captured["kwargs"] = kwargs
        return "engine"

    monkeypatch.setattr(db, "create_engine", fake_create_engine)
    db.make_engine(defaults.database_url())
    assert captured["kwargs"] == {"pool_pre_ping": True, "pool_size": 2, "max_overflow": 0}

    monkeypatch.setenv("DB_POOL_SIZE", "4")
    monkeypatch.setenv("DB_MAX_OVERFLOW", "1")
    overridden = Settings()
    assert (overridden.db_pool_size, overridden.db_max_overflow) == (4, 1)


def test_proactive_worker_is_disabled_by_default_and_can_be_opted_in(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("PROACTIVE_RECOMMENDATIONS_ENABLED", raising=False)
    assert Settings().proactive_recommendations_enabled is False

    monkeypatch.setenv("PROACTIVE_RECOMMENDATIONS_ENABLED", "true")
    assert Settings().proactive_recommendations_enabled is True


@pytest.mark.parametrize("proactive_enabled", [False, True])
def test_lifespan_wires_db_pool_and_gates_proactive_kafka_worker(
    monkeypatch: pytest.MonkeyPatch, proactive_enabled: bool
) -> None:
    fake_engine = Mock()
    make_engine_mock = Mock(return_value=fake_engine)
    proactive_worker_run = Mock()
    proactive_kafka_cls = Mock(return_value=Mock(run=proactive_worker_run))

    monkeypatch.setattr(main.migrations, "upgrade_to_head", Mock())
    monkeypatch.setattr(main, "make_engine", make_engine_mock)
    monkeypatch.setattr(main, "make_session_factory", Mock(return_value=Mock()))
    monkeypatch.setattr(main, "ProactiveKafka", proactive_kafka_cls)

    config = Settings(
        eureka_enabled=False,
        kafka_enabled=True,
        proactive_recommendations_enabled=proactive_enabled,
        db_pool_size=2,
        db_max_overflow=0,
    )
    with TestClient(main.create_app(config)) as client:
        assert client.get("/actuator/health").status_code == 200

    make_engine_mock.assert_called_once_with(config.database_url(), pool_size=2, max_overflow=0)
    if proactive_enabled:
        proactive_kafka_cls.assert_called_once()
        proactive_worker_run.assert_called_once()
    else:
        proactive_kafka_cls.assert_not_called()
        proactive_worker_run.assert_not_called()
    fake_engine.dispose.assert_called_once()
