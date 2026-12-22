"""The taste endpoints end to end: HTTP layer, real services, real PostgreSQL, fake AI and fake post-service."""

from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.client.post_service import (
    AttributeAnswer,
    PostServiceUnavailableError,
    ReviewTasteInput,
    SelectionRate,
    TasteReview,
)
from app.config import Settings
from app.main import create_app
from tests.support.fakes import FakeAspectExtractor, FakeEmbeddingProvider, FakePostService

USER = "user-secret-id"
MUSIC_REVIEW = "Nhạc to quá, không học được, nhưng cà phê ngon"
MUSIC_REPLY = """{"aspects":[
 {"aspect":"yên tĩnh","attributeId":"quiet-space","sentiment":-0.8,"evidence":"Nhạc to quá, không học được"},
 {"aspect":"đồ uống","attributeId":"drink-quality","sentiment":0.8,"evidence":"cà phê ngon"},
 {"aspect":"nhạc","attributeId":null,"sentiment":-0.7,"evidence":"Nhạc to quá"}]}"""
RATES = [
    SelectionRate(
        attribute_id="quiet-space",
        attribute_name="Không gian yên tĩnh",
        category_id="cafe",
        answered_reviews=40,
        total_reviews=100,
    ),
    SelectionRate(
        attribute_id="drink-quality",
        attribute_name="Chất lượng đồ uống",
        category_id="cafe",
        answered_reviews=60,
        total_reviews=100,
    ),
]


def review(review_id: str, content: str, days_ago: int = 1, quiet_score: int = 2) -> TasteReview:
    return TasteReview(
        review_id=review_id,
        place_id="place-1",
        primary_category_id="cafe",
        primary_category_name="Cà phê",
        content=content,
        published_at=datetime.now(UTC) - timedelta(days=days_ago),
        content_version=1,
        attribute_answers=[
            AttributeAnswer(
                attribute_id="quiet-space",
                attribute_name="Không gian yên tĩnh",
                score=quiet_score,
                place_average_score=4.0,
            )
        ],
    )


class Harness:
    def __init__(
        self,
        client: TestClient,
        extractor: FakeAspectExtractor,
        embeddings: FakeEmbeddingProvider,
        post_service: FakePostService,
    ) -> None:
        self.client = client
        self.extractor = extractor
        self.embeddings = embeddings
        self.post_service = post_service

    def reviews(self, *reviews: TasteReview, user: str = USER) -> None:
        self.post_service.returns(user, ReviewTasteInput(reviews=list(reviews), selection_rates=RATES))

    def taste(self, user: str = USER) -> dict:
        response = self.client.get("/api/recommendations/me/taste", headers={"X-User-Id": user})
        assert response.status_code == 200, response.text
        return response.json()["data"]

    def hide(self, key: str, hidden: bool, user: str = USER):
        return self.client.put(
            f"/api/recommendations/me/taste/aspects/{key}", headers={"X-User-Id": user}, json={"hidden": hidden}
        )


@pytest.fixture
def app_harness(sessions, settings: Settings, extractor, embeddings, post_service):
    extractor.script(MUSIC_REVIEW, MUSIC_REPLY)
    with TestClient(create_app(settings, ai=(extractor, embeddings), post_service=post_service)) as client:
        yield Harness(client, extractor, embeddings, post_service)


def by_key(taste: dict, key: str) -> dict:
    return next(aspect for aspect in taste["aspects"] if aspect["key"] == key)


def test_missing_gateway_identity_is_unauthorized(app_harness: Harness) -> None:
    assert app_harness.client.get("/api/recommendations/me/taste").status_code == 401
    assert app_harness.client.get("/api/recommendations/me/taste", headers={"X-User-Id": " "}).status_code == 401
    unauthorized = app_harness.client.put("/api/recommendations/me/taste/aspects/quiet-space", json={"hidden": True})
    assert unauthorized.status_code == 401
    assert unauthorized.json()["success"] is False


def test_a_user_with_no_reviews_gets_an_empty_profile(app_harness: Harness) -> None:
    app_harness.reviews()

    taste = app_harness.taste()

    assert taste == {"aiConfigured": True, "analyzedReviews": 0, "totalReviews": 0, "categoryMix": [], "aspects": []}
    assert app_harness.extractor.calls == 0


def test_the_response_has_the_documented_envelope_and_field_names(app_harness: Harness) -> None:
    app_harness.reviews(review("r1", MUSIC_REVIEW))

    body = app_harness.client.get("/api/recommendations/me/taste", headers={"X-User-Id": USER}).json()

    assert body["success"] is True and body["message"] == "OK" and body["timestamp"].endswith("Z")
    assert set(body["data"]) == {"aiConfigured", "analyzedReviews", "totalReviews", "categoryMix", "aspects"}
    assert set(body["data"]["aspects"][0]) == {
        "key",
        "label",
        "official",
        "attributeId",
        "interest",
        "strictness",
        "sentiment",
        "confidence",
        "supportingReviews",
        "evidence",
    }
    assert set(body["data"]["categoryMix"][0]) == {"categoryId", "label", "share"}


def test_a_review_is_read_as_official_and_free_aspects_with_evidence(app_harness: Harness) -> None:
    app_harness.reviews(review("r1", MUSIC_REVIEW))

    taste = app_harness.taste()

    quiet = by_key(taste, "quiet-space")
    assert quiet["official"] and quiet["attributeId"] == "quiet-space"
    assert quiet["sentiment"] < 0 and quiet["strictness"] < 0
    assert quiet["evidence"] == ["Nhạc to quá, không học được"]
    assert by_key(taste, "drink-quality")["sentiment"] > 0
    music = next(a for a in taste["aspects"] if a["label"] == "nhạc")
    assert not music["official"] and music["attributeId"] is None and music["strictness"] is None
    assert music["sentiment"] < 0 and music["evidence"] == ["Nhạc to quá"]
    assert all(a["evidence"][0] in MUSIC_REVIEW for a in taste["aspects"] if a["evidence"])
    assert taste["analyzedReviews"] == 1 and taste["categoryMix"][0]["label"] == "Cà phê"


def test_unchanged_content_is_not_analysed_again_but_an_edit_is(app_harness: Harness) -> None:
    app_harness.reviews(review("r1", MUSIC_REVIEW))
    app_harness.taste()
    app_harness.taste()
    assert app_harness.extractor.calls == 1

    edited = MUSIC_REVIEW + ", ổ cắm ít"
    app_harness.reviews(review("r1", edited))
    app_harness.taste()

    assert app_harness.extractor.received_contents == [MUSIC_REVIEW, edited]
    with app_harness.client.app.state.sessions() as session:
        assert session.scalar(text("select count(*) from review_analysis")) == 1  # the edit replaced the old analysis


def test_hiding_an_aspect_persists_and_only_for_that_user(app_harness: Harness) -> None:
    app_harness.reviews(review("r1", MUSIC_REVIEW))
    app_harness.reviews(review("r2", MUSIC_REVIEW), user="other-user")
    assert by_key(app_harness.taste(), "quiet-space")

    assert app_harness.hide("quiet-space", True).status_code == 200

    assert all(a["key"] != "quiet-space" for a in app_harness.taste()["aspects"])
    assert by_key(app_harness.taste("other-user"), "quiet-space")
    assert app_harness.hide("quiet-space", False).status_code == 200
    assert by_key(app_harness.taste(), "quiet-space")


def test_the_user_only_ever_reads_their_own_reviews(app_harness: Harness) -> None:
    app_harness.reviews(review("r1", MUSIC_REVIEW))
    app_harness.reviews(review("r2", "ổ cắm nhiều"), user="other-user")

    app_harness.taste()
    app_harness.taste("other-user")

    assert app_harness.post_service.requested_authors == [USER, "other-user"]


def test_correction_requests_are_validated(app_harness: Harness) -> None:
    unknown = app_harness.hide("no-such-aspect", True)
    assert unknown.status_code == 404 and unknown.json()["message"] == "Unknown aspect"

    invalid = app_harness.client.put(
        "/api/recommendations/me/taste/aspects/quiet-space", headers={"X-User-Id": USER}, json={}
    )
    assert invalid.status_code == 400 and invalid.json()["message"] == "hidden: must not be null"


def test_without_an_ai_key_nothing_new_is_analysed_and_nothing_is_invented(app_harness: Harness) -> None:
    app_harness.extractor.configured = False
    app_harness.reviews(review("r1", MUSIC_REVIEW))

    taste = app_harness.taste()

    assert taste["aiConfigured"] is False and taste["analyzedReviews"] == 0
    assert [a["key"] for a in taste["aspects"]] == ["quiet-space"]  # only what the user really rated
    assert taste["aspects"][0]["sentiment"] is None and taste["aspects"][0]["evidence"] == []
    assert app_harness.extractor.calls == 0


def test_stored_analyses_still_count_when_ai_is_later_unavailable(app_harness: Harness) -> None:
    app_harness.reviews(review("r1", MUSIC_REVIEW))
    app_harness.taste()

    app_harness.extractor.configured = False
    taste = app_harness.taste()

    assert taste["aiConfigured"] is False and taste["analyzedReviews"] == 1
    assert any(a["label"] == "nhạc" for a in taste["aspects"])
    assert app_harness.extractor.calls == 1


def test_a_post_service_failure_is_a_clear_503(app_harness: Harness) -> None:
    app_harness.post_service.failure = PostServiceUnavailableError("ConnectError")

    response = app_harness.client.get("/api/recommendations/me/taste", headers={"X-User-Id": USER})

    assert response.status_code == 503
    assert response.json()["message"] == "Chưa lấy được các bài review của bạn, vui lòng thử lại sau."


def test_only_review_text_and_labels_reach_the_ai_provider(app_harness: Harness) -> None:
    app_harness.reviews(review("r1", MUSIC_REVIEW))

    app_harness.taste()

    assert app_harness.extractor.received_contents == [MUSIC_REVIEW]
    assert set(app_harness.embeddings.received_texts) <= {MUSIC_REVIEW, "nhạc"}
    assert USER not in "".join(app_harness.extractor.received_contents + app_harness.embeddings.received_texts)


def test_two_concurrent_requests_analyse_each_review_once_and_create_no_duplicate_aspects(app_harness: Harness) -> None:
    app_harness.extractor.delay_seconds = 0.3
    first, second = "Nhạc to quá, không học được", "Chỗ này nhạc ồn thật"
    app_harness.extractor.script(first, '{"aspects":[{"aspect":"Nhạc","sentiment":-0.7,"evidence":"Nhạc to quá"}]}')
    app_harness.extractor.script(second, '{"aspects":[{"aspect":" nhạc ","sentiment":-0.6,"evidence":"nhạc ồn"}]}')
    app_harness.reviews(review("r1", first), review("r2", second, days_ago=2))

    with ThreadPoolExecutor(2) as pool:
        responses = list(
            pool.map(
                lambda _: app_harness.client.get("/api/recommendations/me/taste", headers={"X-User-Id": USER}),
                range(2),
            )
        )

    assert [r.status_code for r in responses] == [200, 200]
    assert app_harness.extractor.calls == 2  # once per review, not once per request
    with app_harness.client.app.state.sessions() as session:
        assert session.scalar(text("select count(*) from canonical_aspect where official_attribute_id is null")) == 1
        assert session.scalar(text("select count(*) from analysis_claim")) == 0
    later = app_harness.taste()
    assert later["analyzedReviews"] == 2
    free = [a for a in later["aspects"] if not a["official"]]
    assert len(free) == 1 and free[0]["supportingReviews"] == 2
