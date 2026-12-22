"""In-memory Redis and real HTTP clients backed by fake app-service responses."""

from datetime import datetime
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.llm.base import ChatModel
from app.main import create_app

PLACE = {
    "id": "cafe-a",
    "name": "Mây",
    "rating": 4.3,
    "reviewCount": 12,
    "recordStatus": "ACTIVE",
    "businessStatus": "ACTIVE",
}
OTHER = {**PLACE, "id": "cafe-b", "name": "Lá", "rating": 4.6, "reviewCount": 24}
CLOSED = {**PLACE, "id": "cafe-closed", "businessStatus": "PERMANENTLY_CLOSED"}


def backend_place(row: dict[str, Any]) -> dict[str, Any]:
    """post-service PlaceResponse: no rating or review count, and the area is an ID."""
    place = {key: value for key, value in row.items() if key not in {"rating", "reviewCount", "area"}}
    if row.get("area"):
        place["areaId"] = row["area"]["id"]
    return place


class FakeRedis:
    def __init__(self) -> None:
        self.values: dict[str, int] = {}
        self.expiries: dict[str, datetime] = {}
        self.active: set[str] = set()
        self.seed = 0

    async def get(self, key: str) -> int:
        return self.values.get(key, self.seed)

    def lock(self, name: str, *, timeout: int) -> "FakeLock":
        return FakeLock(self, name)

    def pipeline(self, *, transaction: bool) -> "FakePipeline":
        assert transaction
        return FakePipeline(self)


class FakeLock:
    def __init__(self, redis: FakeRedis, name: str) -> None:
        self.redis = redis
        self.name = name

    async def acquire(self, *, blocking: bool) -> bool:
        assert not blocking
        if self.name in self.redis.active:
            return False
        self.redis.active.add(self.name)
        return True

    async def release(self) -> None:
        self.redis.active.remove(self.name)


class FakePipeline:
    def __init__(self, redis: FakeRedis) -> None:
        self.redis = redis
        self.increments: dict[str, int] = {}
        self.expiries: dict[str, datetime] = {}

    async def __aenter__(self) -> "FakePipeline":
        return self

    async def __aexit__(self, *_: Any) -> None:
        pass

    def incrby(self, key: str, value: int) -> "FakePipeline":
        self.increments[key] = value
        return self

    def expireat(self, key: str, value: datetime) -> "FakePipeline":
        self.expiries[key] = value
        return self

    async def execute(self) -> None:
        for key, value in self.increments.items():
            self.redis.values[key] = await self.redis.get(key) + value
        self.redis.expiries.update(self.expiries)


class AppServices:
    def __init__(self) -> None:
        self.calls: list[httpx.Request] = []
        self.review_text = "Một nơi yên tĩnh."
        self.reviewer_name = "Nguyễn An"
        self.extra_reviews: list[dict[str, Any]] = []

    def handle(self, request: httpx.Request) -> httpx.Response:
        self.calls.append(request)
        caller = request.headers["X-User-Id"]
        path = request.url.path
        if path == "/api/areas":
            return self.reply([{"id": "hcm-thu-duc", "name": "TP. Thủ Đức"}, {"id": "hcm-quan-1", "name": "Quận 1"}])
        if path == "/api/places":
            return self.reply({"content": [backend_place(PLACE), backend_place(CLOSED)]})
        if path == "/api/users/reviewer":
            return self.reply({"id": "reviewer", "fullName": self.reviewer_name})
        parts = path.split("/")
        rows = {row["id"]: row for row in (PLACE, OTHER, CLOSED)}
        # Any place has a public rating; only the three fixtures can be read as a place.
        place = rows.get(parts[3], PLACE if len(parts) > 4 and parts[4] == "rating" else None) or rows[parts[3]]
        if len(parts) == 4:
            return self.reply(backend_place(place))
        if parts[4] == "rating":
            return self.reply({"rating": place["rating"], "nReview": place["reviewCount"]})
        if parts[4] == "attributes":
            return self.reply(
                {
                    "advantages": [{"attributeId": "quiet-space", "name": "Không gian yên tĩnh", "averageScore": 4.7}],
                    "disadvantages": [],
                }
            )
        assert parts[4] == "posts"
        friend = caller == "friend"
        return self.reply(
            {
                "content": [
                    {
                        "postId": "review-a",
                        "postType": "REVIEW",
                        "visibility": "FRIENDS",
                        "content": self.review_text,
                        "author": {"id": "reviewer"} if friend else None,
                        "accessMode": "FULL" if friend else "ANONYMOUS_READ_ONLY",
                        "permissions": {"canViewAuthor": friend},
                    },
                    *self.extra_reviews,
                ]
            }
        )

    @staticmethod
    def reply(data: Any) -> httpx.Response:
        return httpx.Response(200, json={"success": True, "data": data})


@pytest.fixture
def redis() -> FakeRedis:
    return FakeRedis()


@pytest.fixture
def services() -> AppServices:
    return AppServices()


@pytest.fixture
def app_client(redis: FakeRedis, services: AppServices):
    def client(model: ChatModel | None = None, **overrides: Any) -> TestClient:
        defaults = {
            "eureka_enabled": False,
            "gemini_api_key": "",
            "openai_api_key": "",
            "post_service_url": "http://post.invalid",
            "user_service_url": "http://users.invalid",
        }
        return TestClient(
            create_app(
                Settings(**(defaults | overrides)),
                chat_model=model,
                redis_client=redis,
                service_transport=httpx.MockTransport(services.handle),
            )
        )

    return client
