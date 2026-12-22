import json
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from unittest.mock import Mock

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app import main
from app.ai.base import AspectExtractor, AttributeOption
from app.config import Settings
from app.review_assist.router import MAX_REVIEW_CONTENT_LENGTH, ReviewDraft
from tests.support.fakes import FakeEmbeddingProvider

SCORES_URL = "/api/recommendations/review-assist/scores"
CONTENT = "Quán ồn nhưng cà phê ngon"
HEADERS = {"X-User-Id": "caller-id", "X-User-Name": "Caller Name", "X-User-Email": "caller@example.test"}
CAFE_ATTRIBUTES = [
    AttributeOption("drink-quality", "Chất lượng đồ uống"),
    AttributeOption("quiet-space", "Không gian yên tĩnh"),
    AttributeOption("service-quality", "Chất lượng phục vụ"),
    AttributeOption("study-work-friendly", "Phù hợp học tập/làm việc"),
]
RESTAURANT_ATTRIBUTE = AttributeOption("food-quality", "Chất lượng món ăn")


def _opinion(attribute_id: str, sentiment: float, evidence: str) -> dict:
    return {"attributeId": attribute_id, "aspect": "nhận xét", "sentiment": sentiment, "evidence": evidence}


@dataclass
class Harness:
    client: TestClient
    extractor: Mock
    post_service: Mock

    def scores(self, place_id: str = "cafe-one", headers: dict[str, str] = HEADERS, content: str = CONTENT):
        return self.client.post(SCORES_URL, json={"placeId": place_id, "content": content}, headers=headers)


@pytest.fixture
def harness(monkeypatch):
    def post_service(request: httpx.Request) -> httpx.Response:
        assert request.method == "GET"
        if request.url.path.startswith("/api/places/"):
            place = request.url.path.rsplit("/", 1)[-1]
            category = "restaurant-food" if place == "restaurant-one" else "cafe"
            return httpx.Response(200, json={"success": True, "data": {"id": place, "primaryCategoryId": category}})
        assert request.url.path == "/internal/reviews/taste-input"
        rates = [
            {
                "attributeId": option.id,
                "attributeName": option.name,
                "categoryId": category,
                "answeredReviews": 0,
                "totalReviews": 0,
            }
            for category, options in [("cafe", CAFE_ATTRIBUTES), ("restaurant-food", [RESTAURANT_ATTRIBUTE])]
            for option in options
        ]
        return httpx.Response(200, json={"reviews": [], "selectionRates": rates})

    def unexpected_db_session():
        pytest.fail("Review assist must not open a DB session")

    upstream = Mock(side_effect=post_service)
    with httpx.Client(transport=httpx.MockTransport(upstream)) as post_http:
        monkeypatch.setattr(main, "httpx", Mock(Client=Mock(return_value=post_http), Timeout=httpx.Timeout))
        monkeypatch.setattr(main.migrations, "upgrade_to_head", Mock())
        monkeypatch.setattr(main, "make_session_factory", Mock(return_value=unexpected_db_session))
        extractor = Mock(spec=AspectExtractor, configured=True)
        extractor.extract.return_value = json.dumps(
            {"aspects": [_opinion("quiet-space", -0.5, "Quán ồn"), _opinion("drink-quality", 1.0, "cà phê ngon")]}
        )
        config = Settings(eureka_enabled=False, kafka_enabled=False, post_service_url="http://post-service.invalid")
        with TestClient(main.create_app(config, ai=(extractor, FakeEmbeddingProvider()))) as client:
            yield Harness(client, extractor, upstream)


def test_cafe_scores_use_seed_catalog_and_caller_identity(harness):
    response = harness.scores()

    assert response.status_code == 200
    assert response.headers["Cache-Control"] == "private, no-store"
    assert response.json()["success"] is True
    assert response.json()["data"] == [
        {
            "attributeId": "quiet-space",
            "attributeName": "Không gian yên tĩnh",
            "suggestedScore": 2,
            "evidence": "Quán ồn",
        },
        {
            "attributeId": "drink-quality",
            "attributeName": "Chất lượng đồ uống",
            "suggestedScore": 5,
            "evidence": "cà phê ngon",
        },
    ]
    place_read, catalog_read = [call.args[0] for call in harness.post_service.call_args_list]
    assert place_read.url.path == "/api/places/cafe-one"
    assert place_read.headers["X-User-Id"] == "caller-id"
    assert catalog_read.url.params["authorId"] == "caller-id"
    # The exact argument list rules out caller id, name, email, place id and other reviews.
    harness.extractor.extract.assert_called_once_with(CONTENT, CAFE_ATTRIBUTES)


def test_drops_other_categories_and_unquoted_evidence_and_averages_opinions(harness):
    harness.extractor.extract.return_value = json.dumps(
        {
            "aspects": [
                _opinion("food-quality", 1.0, "cà phê ngon"),
                _opinion("drink-quality", 1.0, "chưa từng viết"),
                _opinion("quiet-space", -1.0, "Quán ồn"),
                _opinion("quiet-space", 1.0, "ồn"),
            ]
        }
    )

    response = harness.scores()

    assert response.status_code == 200
    assert response.json()["data"] == [
        {
            "attributeId": "quiet-space",
            "attributeName": "Không gian yên tĩnh",
            "suggestedScore": 3,
            "evidence": "Quán ồn",
        },
    ]


@pytest.mark.parametrize("invalid_reply", ["not JSON", '{"aspects": "wrong type"}'])
def test_invalid_reply_is_an_error_and_can_be_retried(harness, invalid_reply):
    valid_reply = harness.extractor.extract.return_value
    harness.extractor.extract.side_effect = [invalid_reply, valid_reply]

    response = harness.scores()

    assert response.status_code == 502
    assert response.json()["success"] is False
    assert response.json()["message"] == "Không thể lấy đề xuất điểm từ AI"
    assert "data" not in response.json()
    assert harness.scores().status_code == 200


def test_missing_api_key_reports_503_without_calling_extractor(harness):
    harness.extractor.configured = False

    response = harness.scores()

    assert response.status_code == 503
    assert response.json()["message"] == "AI chưa được cấu hình"
    assert "data" not in response.json()
    harness.extractor.extract.assert_not_called()
    harness.post_service.assert_not_called()


def test_reuses_same_content_within_category_and_checks_each_place(harness):
    first = harness.scores()
    second = harness.scores("cafe-two")
    assert first.status_code == second.status_code == 200
    assert first.json()["data"] == second.json()["data"]
    harness.extractor.extract.assert_called_once()
    assert any(call.args[0].url.path == "/api/places/cafe-two" for call in harness.post_service.call_args_list)

    other_category = harness.scores("restaurant-one")
    assert other_category.json()["data"] == []
    assert harness.extractor.extract.call_count == 2
    harness.extractor.extract.assert_called_with(CONTENT, [RESTAURANT_ATTRIBUTE])


def test_concurrent_requests_for_the_same_draft_share_extraction(harness):
    with ThreadPoolExecutor(max_workers=2) as executor:
        responses = list(executor.map(harness.scores, ["cafe-one", "cafe-two"]))

    assert [response.status_code for response in responses] == [200, 200]
    assert responses[0].json()["data"] == responses[1].json()["data"]
    harness.extractor.extract.assert_called_once()


def test_requires_gateway_identity(harness):
    assert harness.scores(headers={}).status_code == 401
    harness.post_service.assert_not_called()
    harness.extractor.extract.assert_not_called()


@pytest.mark.parametrize("status", [403, 404])
def test_place_access_is_required_even_if_draft_is_cached(harness, status):
    assert harness.scores().status_code == 200
    harness.post_service.side_effect = None
    harness.post_service.return_value = httpx.Response(status)
    harness.extractor.extract.reset_mock()

    response = harness.scores()

    assert response.status_code == status
    assert "data" not in response.json()
    harness.extractor.extract.assert_not_called()


def test_rejects_content_over_4000_chars_before_calling_upstream_or_ai(harness):
    oversized = "a" * (MAX_REVIEW_CONTENT_LENGTH + 1)
    with pytest.raises(ValidationError) as exc_info:
        ReviewDraft.model_validate({"placeId": "cafe-one", "content": oversized})
    assert any(err["type"] == "string_too_long" for err in exc_info.value.errors())

    response = harness.scores(content=oversized)

    assert response.status_code == 400
    assert response.json()["success"] is False
    assert "4000" in response.json()["message"]
    harness.post_service.assert_not_called()
    harness.extractor.extract.assert_not_called()


def test_accepts_content_at_4000_char_limit(harness):
    at_limit = "a" * MAX_REVIEW_CONTENT_LENGTH
    harness.extractor.extract.return_value = json.dumps({"aspects": []})

    response = harness.scores(content=at_limit)

    assert response.status_code == 200
    harness.extractor.extract.assert_called_once_with(at_limit, CAFE_ATTRIBUTES)
