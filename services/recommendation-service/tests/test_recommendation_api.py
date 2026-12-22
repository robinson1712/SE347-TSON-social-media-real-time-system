"""HTTP contract and privacy tests with fake upstreams, real ranking and PostgreSQL."""

import json
import logging
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, text

from app.client.post_service import AttributeAnswer, ReviewTasteInput, SelectionRate, TasteReview
from app.client.proactive_kafka import TYPE_HEADER, ProactiveKafka, encode
from app.client.recommendation_inputs import PlaceInput, PlaceReview, Relationships
from app.main import create_app
from app.models import (
    PlaceAiProfile,
    ProactiveInputEvent,
    ProactiveNotification,
    RankingModel,
    RecommendationEvent,
    RecommendationImpression,
)
from app.recommendations.proactive import PLACE_MODERATION, POST_CREATED, TopicDispatcher
from app.recommendations.proactive_policy import NEW_PLACE_WINDOW
from app.recommendations.proactive_store import ProactiveStore
from app.recommendations.scoring import FEATURE_NAMES
from app.training import postgres
from app.training.domain import TrainingRun
from app.training.postgres import PostgresTrainingStore

NOW = datetime(2026, 11, 20, tzinfo=UTC)
ROOT = "/api/recommendations"
ATTRIBUTES = {"quiet": ("yên tĩnh", "cafe"), "food": ("món ăn", "restaurant-food")}
RATES = [
    SelectionRate(attribute_id=key, attribute_name=label, category_id=category, answered_reviews=30, total_reviews=100)
    for key, (label, category) in ATTRIBUTES.items()
]


class FakePlaces:
    def __init__(self):
        self.rows = []
        self.visible_friends = {}

    def places(self):
        return iter(self.rows)

    def visible_friend_review_authors(self, viewer_id, review_ids):
        return {key: value for key, value in self.visible_friends.get(viewer_id, {}).items() if key in review_ids}


class FakeRelationships:
    def __init__(self):
        self.by_user = {}

    def relationships(self, user_id):
        return self.by_user.get(user_id, Relationships(friend_ids=set(), blocked_ids=set()))


def _review(review_id, content=None, *, attribute=None, author=None, visibility="PUBLIC", author_score=5):
    return PlaceReview(
        review_id=review_id,
        author_id=author or review_id,
        visibility=visibility,
        author_score=author_score,
        content=content,
        published_at=NOW,
        content_version=1,
        attribute_answers=[]
        if attribute is None
        else [AttributeAnswer(attribute_id=attribute, attribute_name=ATTRIBUTES[attribute][0], score=5)],
    )


def _place(place_id, *reviews, category="cafe", rating=4.5, count=10, **overrides):
    values = {
        "category_id": category,
        "category_name": category,
        "record_status": "ACTIVE",
        "business_status": "ACTIVE",
        "rating": rating,
        "review_count": count,
        "latitude": 10.0072,
        "longitude": 106.0,
    } | overrides
    return PlaceInput(place_id=place_id, name=place_id.capitalize(), reviews=list(reviews), **values)


def _get(client, user="cold", **params):
    response = client.get(ROOT, params=params, headers={"X-User-Id": user})
    assert response.status_code == 200, response.text
    return response.json()["data"]


def test_candidate_filters_intersect_and_allow_five_places_of_one_category(harness):
    cafes = [f"cafe-{i}" for i in range(6)]
    harness.places.rows = [*(_place(key) for key in cafes), _place("food", category="restaurant-food")]

    default = _get(harness.client)
    assert sum(row["categoryId"] == "cafe" for row in default["items"]) == 4
    restricted = _get(harness.client, categoryId="cafe", placeIds=",".join([*cafes[1:], "food"]), limit=5)
    assert {row["placeId"] for row in restricted["items"]} == set(cafes[1:])
    assert restricted["surprise"] is None or restricted["surprise"]["placeId"] in cafes[1:]
    assert len(_get(harness.client, categoryId="cafe", limit=5)["items"]) == 5
    assert [row["placeId"] for row in _get(harness.client, placeIds="food")["items"]] == ["food"]
    assert _get(harness.client, categoryId="cafe", placeIds="food")["items"] == []
    assert _get(harness.client, placeIds=",".join(f"p{i}" for i in range(50)))["items"] == []


@pytest.mark.parametrize("ids", ["", "a,,b", ",".join(f"p{i}" for i in range(51))])
def test_invalid_place_ids_are_rejected(harness, ids):
    response = harness.client.get(ROOT, params={"placeIds": ids}, headers={"X-User-Id": "cold"})
    assert response.status_code == 400


@pytest.fixture
def harness(sessions, settings, extractor, embeddings, post_service):
    places = FakePlaces()
    relationships = FakeRelationships()
    post_service.returns("cold", ReviewTasteInput(reviews=[], selection_rates=RATES))
    post_service.returns("other", ReviewTasteInput(reviews=[], selection_rates=RATES))
    with TestClient(
        create_app(
            settings,
            ai=(extractor, embeddings),
            post_service=post_service,
            place_input=places,
            relationships=relationships,
        )
    ) as client:
        yield SimpleNamespace(
            client=client,
            places=places,
            relationships=relationships,
            taste=post_service,
            extractor=extractor,
            embeddings=embeddings,
            sessions=sessions,
        )


def _script(harness, review, attribute, vector):
    content = review.content
    label, category = ATTRIBUTES[attribute]
    harness.extractor.script(
        content,
        json.dumps({"aspects": [{"aspect": label, "attributeId": attribute, "sentiment": 0.9, "evidence": content}]}),
    )
    harness.embeddings.script(content, *vector)
    return TasteReview(
        review_id=review.review_id,
        # The user's own review is of a place they visited; the recommended places are other places.
        place_id=f"visited-{attribute}",
        primary_category_id=category,
        primary_category_name=category,
        content=content,
        published_at=review.published_at,
        content_version=1,
        attribute_answers=review.attribute_answers,
    )


@pytest.fixture
def proactive(harness, monkeypatch):
    app = harness.client.app
    service = app.state.proactive_service
    clock = SimpleNamespace(now=NOW)
    monkeypatch.setattr(service, "_clock", lambda: clock.now)
    store = ProactiveStore(harness.sessions)
    dispatcher = TopicDispatcher()
    dispatcher.subscribe(PLACE_MODERATION, service.moderation)
    dispatcher.subscribe(POST_CREATED, service.post_created)
    worker = ProactiveKafka("localhost:9092", dispatcher, service.deliver_next, service.retry_next, lambda: clock.now)
    return SimpleNamespace(
        dispatch=dispatcher.dispatch, store=store, worker=worker, deliver_next=service.deliver_next, clock=clock
    )


def _approval(place, *, at=NOW):
    return {
        "eventId": f"approve-{place.place_id}",
        "eventType": "PROPOSAL_DECIDED",
        "decision": "APPROVED",
        "targetType": "PLACE",
        "targetId": place.place_id,
        "recipientId": "proposer",
        "occurredAt": at.isoformat(),
    }


def _taste_for(harness, user, aspect):
    own = _review(f"own-{user}", f"Chỗ {user} thích", attribute=aspect)
    signal = _script(harness, own, aspect, [1, 0] if aspect == "quiet" else [0, 1])
    harness.taste.returns(user, ReviewTasteInput(reviews=[signal], selection_rates=RATES))
    harness.client.app.state.taste_service.snapshot(user)
    return signal


def _quiet_cafe(harness, place_id="quiet", *, count=2):
    reviews = [
        _review(f"{place_id}-{index}", f"Yên tĩnh {index} ở {place_id}", attribute="quiet", author=f"reviewer-{index}")
        for index in range(count)
    ]
    place = _place(place_id, *reviews, count=count)
    harness.places.rows.append(place)
    harness.taste.returns("proposer", ReviewTasteInput(reviews=[], selection_rates=RATES))
    for review in reviews:
        _script(harness, review, "quiet", [1, 0])
        harness.taste.returns(
            review.author_id, ReviewTasteInput(reviews=[place.taste_review(review)], selection_rates=RATES)
        )
    return place


def _deliver(proactive):
    sent = []
    while proactive.deliver_next(sent.append):
        pass
    return sent


def test_proactive_refreshes_for_each_publication_and_deduplicates_redelivery(harness, proactive):
    place = _quiet_cafe(harness)
    first, second = place.reviews
    place.reviews.clear()
    approved = _approval(place)
    proactive.dispatch(PLACE_MODERATION, approved)
    with harness.sessions() as session:
        assert session.get(PlaceAiProfile, place.place_id).aspects == {}

    place.reviews.append(first)
    pending = approved | {
        "eventId": "pending-event",
        "eventType": "PENDING_POST_PUBLISHED",
        "targetType": "POST",
        "targetId": first.review_id,
        "recipientId": first.author_id,
    }
    proactive.dispatch(PLACE_MODERATION, pending)
    place.reviews.append(second)
    created = {"postId": second.review_id, "authorId": second.author_id, "privacy": "PUBLIC"}
    proactive.worker._handle(POST_CREATED, json.dumps(created).encode(), int(NOW.timestamp() * 1000))

    request_count = len(harness.taste.requested_authors)
    proactive.dispatch(PLACE_MODERATION, approved)
    proactive.dispatch(PLACE_MODERATION, pending)
    proactive.dispatch(POST_CREATED, created)
    assert len(harness.taste.requested_authors) == request_count
    assert harness.extractor.received_contents == [first.content, second.content]
    with harness.sessions() as session:
        assert session.get(PlaceAiProfile, place.place_id).aspects["quiet"]["mentions"] == 2
        assert len(list(session.scalars(select(ProactiveInputEvent)))) == 3


@pytest.mark.parametrize("qualifier", ["insufficient", "friends-only", "old", "unknown-approval"])
def test_proactive_requires_enough_current_public_analyses_and_a_recent_approval(harness, proactive, qualifier):
    _taste_for(harness, "minh", "quiet")
    place = _quiet_cafe(harness, count=1 if qualifier == "insufficient" else 2)
    if qualifier == "friends-only":
        place.reviews[1].visibility = "FRIENDS"
    if qualifier == "unknown-approval":
        review = place.reviews[0]
        proactive.dispatch(POST_CREATED, {"postId": review.review_id, "authorId": review.author_id})
    else:
        at = NOW - NEW_PLACE_WINDOW if qualifier == "old" else NOW
        proactive.dispatch(PLACE_MODERATION, _approval(place, at=at))
    assert _deliver(proactive) == []


def test_proactive_quiet_cafe_matches_minh_and_an_and_retries_delivery_with_the_same_payload(harness, proactive):
    for user, aspect in [("minh", "quiet"), ("an", "quiet"), ("lan", "food")]:
        _taste_for(harness, user, aspect)
    place = _quiet_cafe(harness)
    proactive.dispatch(PLACE_MODERATION, _approval(place))

    attempted = []

    def interrupted(event):
        attempted.append(event)
        raise TimeoutError("broker ack unavailable")

    with pytest.raises(TimeoutError):
        proactive.deliver_next(interrupted)
    events = _deliver(proactive)
    assert attempted[0] in events
    assert {event.recipient_id for event in events} == {"minh", "an"}
    assert {event.reason for event in events} == {"được khen yên tĩnh"}
    assert all(event.place_id == place.place_id for event in events)
    assert TYPE_HEADER == ("__TypeId__", b"com.socialapp.common.event.PlaceRecommendationEvent")
    assert json.loads(encode(events[0])) == {
        "eventId": str(events[0].event_id),
        "recipientId": events[0].recipient_id,
        "placeId": place.place_id,
        "placeName": place.name,
        "reason": "được khen yên tĩnh",
        "occurredAt": NOW.isoformat(),
    }


def test_proactive_excludes_reviewed_dismissed_blocked_opted_out_duplicate_and_daily_limit(harness, proactive):
    users = ["reviewed", "dismissed", "blocked", "disabled", "notified", "at-limit", "eligible"]
    profiles = {user: _taste_for(harness, user, "quiet") for user in users}
    place = _quiet_cafe(harness)
    harness.taste.returns(
        "reviewed",
        ReviewTasteInput(
            reviews=[profiles["reviewed"], place.taste_review(place.reviews[0])],
            selection_rates=RATES,
        ),
    )
    assert (
        harness.client.post(f"{ROOT}/{place.place_id}/dismiss", headers={"X-User-Id": "dismissed"}).status_code == 200
    )
    harness.relationships.by_user["blocked"] = Relationships(friend_ids=set(), blocked_ids={"reviewer-0"})
    proactive.store.set_enabled("disabled", False)
    yesterday = NOW - timedelta(days=1)
    with proactive.store.evaluation(PLACE_MODERATION, "previous") as evaluation:
        evaluation.record_approval(place.place_id, yesterday)
        evaluation.queue("notified", place.place_id, place.name, "reason", yesterday, set())
    assert proactive.store.deliver_next(lambda _event: None, lambda: yesterday, lambda *_: True)
    with proactive.store.evaluation(PLACE_MODERATION, "other-approval") as evaluation:
        evaluation.record_approval("other", NOW)
        evaluation.queue("at-limit", "other", "Other", "reason", NOW, set())
    assert {event.recipient_id for event in _deliver(proactive)} == {"at-limit"}
    proactive.dispatch(PLACE_MODERATION, _approval(place))
    assert {event.recipient_id for event in _deliver(proactive)} == {"eligible"}


def test_proactive_preference_is_per_user_and_optout_cancels_pending_delivery(harness, proactive):
    path = f"{ROOT}/me/proactive"
    headers = {"X-User-Id": "minh"}
    assert harness.client.get(path).status_code == 401
    assert harness.client.get(path, headers=headers).json()["data"] == {"enabled": True}
    assert harness.client.put(path, headers=headers, json={"enabled": "false"}).status_code == 400
    _taste_for(harness, "minh", "quiet")
    place = _quiet_cafe(harness)
    proactive.dispatch(PLACE_MODERATION, _approval(place))
    with harness.sessions() as session:
        pending = session.get(ProactiveNotification, ("minh", place.place_id))
        assert pending is not None and pending.sent_at is None

    assert harness.client.put(path, headers=headers, json={"enabled": False}).json()["data"] == {"enabled": False}
    assert harness.client.get(path, headers=headers).json()["data"] == {"enabled": False}
    assert harness.client.get(path, headers={"X-User-Id": "an"}).json()["data"] == {"enabled": True}
    assert _deliver(proactive) == []
    assert harness.client.put(path, headers=headers, json={"enabled": True}).json()["data"] == {"enabled": True}
    another = _quiet_cafe(harness, "another")
    proactive.dispatch(PLACE_MODERATION, _approval(another))
    assert [event.recipient_id for event in _deliver(proactive)] == ["minh"]


def test_proactive_rechecks_blocks_and_reviews_after_queuing(harness, proactive):
    _taste_for(harness, "minh", "quiet")
    an_taste = _taste_for(harness, "an", "quiet")
    place = _quiet_cafe(harness)
    proactive.dispatch(PLACE_MODERATION, _approval(place))
    with harness.sessions() as session:
        assert len(list(session.scalars(select(ProactiveNotification)))) == 2

    harness.relationships.by_user["minh"] = Relationships(friend_ids=set(), blocked_ids={"reviewer-0"})
    harness.taste.returns(
        "an",
        ReviewTasteInput(
            reviews=[an_taste, place.taste_review(place.reviews[0]).model_copy(update={"review_id": "an-new-review"})],
            selection_rates=RATES,
        ),
    )
    assert _deliver(proactive) == []


def test_different_tastes_rank_places_with_different_numeric_reasons_and_reuse_analysis(harness):
    quiet = _review("quiet-review", "Ở đây thực sự yên tĩnh", attribute="quiet")
    food = _review("food-review", "Món ăn ở đây đặc biệt ngon", attribute="food")
    an = _script(harness, quiet, "quiet", [1, 0])
    binh = _script(harness, food, "food", [0, 1])
    harness.taste.returns("an", ReviewTasteInput(reviews=[an], selection_rates=RATES))
    harness.taste.returns("binh", ReviewTasteInput(reviews=[binh], selection_rates=RATES))
    harness.places.rows = [
        _place("quiet", quiet, _review("second-quiet", attribute="quiet")),
        _place("food", food, category="restaurant-food"),
    ]

    a = _get(harness.client, "an", limit=1)["items"][0]
    b = _get(harness.client, "binh", limit=1)["items"][0]

    assert a["placeId"] == "quiet"
    assert b["placeId"] == "food"
    assert any("2 bài" in reason and "yên tĩnh" in reason for reason in a["reasons"])
    assert any("1 bài" in reason and "món ăn" in reason for reason in b["reasons"])
    assert all("%" not in reason for reason in a["reasons"] + b["reasons"])
    assert harness.extractor.received_contents == [quiet.content, food.content]
    with harness.sessions() as session:
        profile = session.get(PlaceAiProfile, "quiet")
        assert profile.complete
        assert profile.aspects["quiet"]["mentions"] == 1
        assert profile.aspects["quiet"]["positive_reviews"] == 2

    harness.places.rows[0].reviews.pop()
    refreshed = _get(harness.client, "an", limit=1)["items"][0]
    assert any("1 bài" in reason and "yên tĩnh" in reason for reason in refreshed["reasons"])
    assert harness.extractor.received_contents == [quiet.content, food.content]


def test_places_the_user_already_reviewed_are_never_recommended(harness):
    visited = _review("visited-review", "Ở đây thực sự yên tĩnh", attribute="quiet")
    an = _script(harness, visited, "quiet", [1, 0])
    harness.taste.returns("an", ReviewTasteInput(reviews=[an], selection_rates=RATES))
    harness.places.rows = [
        _place("visited-quiet", visited),
        _place("other-quiet", _review("other-review", attribute="quiet")),
    ]

    ids = [item["placeId"] for item in _get(harness.client, "an")["items"]]

    assert "visited-quiet" not in ids
    assert ids == ["other-quiet"]


def test_cold_start_uses_bayesian_quality_and_filters_closed_merged_places(harness):
    harness.places.rows = [
        _place("forty", rating=4.6, count=40),
        _place("one", rating=5, count=1),
        _place("new", rating=None, count=0, category="fashion-store"),
        _place("permanent", business_status="PERMANENTLY_CLOSED"),
        _place("temporary", business_status="TEMPORARILY_CLOSED"),
        _place("relocated", business_status="RELOCATED"),
        _place("merged", record_status="MERGED"),
        _place("merged-pointer", merged_into_place_id="forty"),
    ]
    data = _get(harness.client)

    assert data["coldStart"] is True
    assert [item["placeId"] for item in data["items"]] == ["forty", "new", "one"]
    assert data["items"][0]["rating"] == 4.6
    assert any("40 lượt" in reason for reason in data["items"][0]["reasons"])


def test_anonymous_friends_review_and_blocks_cannot_supply_a_friend_reason(harness):
    hidden_text = "Không gian thật yên tĩnh"
    hidden = _review("hidden", hidden_text, author="anonymous-friend-id", visibility="FRIENDS", attribute="quiet")
    blocked = _review("blocked", author="blocked-friend-id", attribute="quiet")
    _script(harness, hidden, "quiet", [1, 0])
    harness.places.rows = [
        _place("quiet", hidden, blocked, _review("public", author="visible-friend-id")),
    ]
    harness.relationships.by_user["cold"] = Relationships(
        friend_ids={"visible-friend-id", "blocked-friend-id"},
        blocked_ids={"blocked-friend-id"},
        friend_names={"visible-friend-id": "Lan", "blocked-friend-id": "Tên bị chặn"},
    )

    outsider = _get(harness.client)
    public_friend = _get(harness.client, "other")
    payload = json.dumps([outsider, public_friend], ensure_ascii=False)
    for secret in ["anonymous-friend-id", "blocked-friend-id", "visible-friend-id", hidden_text]:
        assert secret not in payload
    assert "1 người bạn đánh giá cao" in outsider["items"][0]["reasons"]
    assert outsider["items"][0]["friendPraise"] == {"names": ["Lan"], "count": 1}
    assert public_friend["items"][0]["friendPraise"] is None
    assert "Tên bị chặn" not in payload
    assert all("người bạn" not in reason for reason in public_friend["items"][0]["reasons"])

    harness.relationships.by_user["cold"].blocked_ids.add("visible-friend-id")
    after_block = _get(harness.client)["items"][0]
    assert after_block["reasons"] == ["0 lượt đánh giá có thể xem"]
    assert after_block["friendPraise"] is None
    assert after_block["score"] < outsider["items"][0]["score"]


def test_dismissal_is_idempotent_personal_and_penalizes_similar_vectors(harness):
    original = _review("original", "reliable original")
    similar = _review("similar", "similar review")
    different = _review("different", "different review")
    for review, vector in [(original, [1, 0]), (similar, [1, 0]), (different, [0, 1])]:
        harness.embeddings.script(review.content, *vector)
    harness.places.rows = [_place("original", original), _place("similar", similar), _place("different", different)]
    before = {item["placeId"]: item["score"] for item in _get(harness.client)["items"]}
    headers = {"X-User-Id": "cold"}
    for _ in range(2):
        response = harness.client.post(f"{ROOT}/original/dismiss", headers=headers, json={"position": 2})
        assert response.status_code == 200

    after = {item["placeId"]: item["score"] for item in _get(harness.client)["items"]}
    assert "original" not in after
    assert after["similar"] < before["similar"]
    assert after["different"] == before["different"]
    assert "original" in {item["placeId"] for item in _get(harness.client, "other")["items"]}
    with harness.sessions() as session:
        events = list(session.scalars(select(RecommendationEvent)))
        assert [(event.type, event.user_id, event.place_id, event.position) for event in events] == [
            ("dismiss", "cold", "original", 2)
        ]


def test_coordinates_are_optional_transient_and_removed_from_access_logs(harness, caplog):
    harness.places.rows = [_place("a")]
    headers = {"X-User-Id": "cold"}
    assert _get(harness.client)["items"][0]["distanceMeters"] is None
    lat, lng = "10.000123", "106.000456"
    response = harness.client.get(ROOT, params={"lat": lat, "lng": lng}, headers=headers)
    assert response.headers["cache-control"] == "private, no-store"
    item = response.json()["data"]["items"][0]
    assert 780 <= item["distanceMeters"] <= 800
    assert f"Cách bạn {item['distanceMeters']} m" in item["reasons"]
    proxied = harness.client.get(ROOT, headers=headers | {"X-Recommendation-Origin": f"{lat},{lng}"})
    assert proxied.json()["data"]["items"][0]["distanceMeters"] == item["distanceMeters"]
    invalid_header = harness.client.get(ROOT, headers=headers | {"X-Recommendation-Origin": "91.123,0"})
    assert invalid_header.status_code == 400
    assert "91.123" not in invalid_header.text
    assert harness.client.get(ROOT, params={"lat": lat}, headers=headers).status_code == 400
    assert harness.client.get(ROOT, params={"lat": "999.123", "lng": lng}, headers=headers).status_code == 400

    with caplog.at_level(logging.INFO, logger="uvicorn.access"):
        logging.getLogger("uvicorn.access").info(
            '%s - "%s %s HTTP/%s" %d', "127.0.0.1", "GET", f"{ROOT}?lat={lat}&lng={lng}", "1.1", 200
        )
    assert lat not in caplog.text and lng not in caplog.text
    assert f"GET {ROOT} HTTP" in caplog.text

    version = response.json()["data"]["modelVersion"]
    body = {
        "modelVersion": version,
        "events": [
            {"placeId": "a", "type": "impression", "position": 1},
            {"placeId": "a", "type": "click", "position": 1},
        ],
    }
    assert harness.client.post(f"{ROOT}/events", headers=headers, json=body | {"lat": lat}).status_code == 400
    assert harness.client.post(f"{ROOT}/events", headers=headers, json=body).status_code == 200
    assert harness.client.get(ROOT).status_code == 401
    with harness.sessions() as session:
        rows = session.execute(text("select type, position, model_version from recommendation_event order by id"))
        assert list(rows) == [("impression", 1, version), ("click", 1, version)]
        stored_columns = session.execute(
            text(
                "select column_name from information_schema.columns where table_name in "
                "('place_ai_profile', 'recommendation_dismissal', 'recommendation_event')"
            )
        ).scalars()
        assert {"lat", "lng", "latitude", "longitude", "distance_meters"}.isdisjoint(stored_columns)


def test_quote_uses_current_public_unblocked_evidence_without_extra_ai(harness):
    public = _review("public", "Có chỗ để ngồi học yên tĩnh", attribute="quiet")
    friends = _review("friends", "Riêng tư lắm, học cả ngày", attribute="quiet", visibility="FRIENDS")
    blocked = _review("blocked", "Ổn nhất để học mà tôi từng biết", attribute="quiet", author="blocked-author")
    for review in [friends, blocked, public]:
        _script(harness, review, "quiet", [1, 0])
    harness.places.rows = [_place("study-place", friends, blocked, public)]
    # First build the shared cache for a different viewer.
    _get(harness.client, "other")
    harness.relationships.by_user["cold"] = Relationships(friend_ids=set(), blocked_ids={"blocked-author"})
    data = _get(harness.client)
    assert data["items"][0]["evidenceQuote"] == public.content
    assert friends.content not in str(data)
    assert blocked.content not in str(data)
    assert harness.extractor.received_contents == [friends.content, blocked.content, public.content]

    public.visibility = "FRIENDS"
    assert _get(harness.client)["items"][0]["evidenceQuote"] is None
    assert len(harness.extractor.received_contents) == 3


def test_cards_use_stored_evidence_and_only_attribute_public_friends(harness, monkeypatch):
    main_text = "☕ Không gian yên tĩnh để học. Nhiều ổ cắm, wifi mạnh. Hơi nóng."
    minh = _review("r1", main_text, author="minh", attribute="quiet")
    lan = _review("r2", "Bàn rộng, rất thoải mái.", author="lan", author_score=4)
    friends_only = _review("r3", "Ghế ngồi mềm.", author="lan", visibility="FRIENDS")
    friends_only.published_at += timedelta(seconds=1)
    stranger = _review("r4", "Đồ uống vừa miệng.", author="stranger", author_score=4)
    blocked = _review("r5", "Chỗ này rất tiện.", author="blocked")
    blocked_private = _review("r6", "Chỗ riêng tư.", author="blocked", visibility="FRIENDS")
    private_only = _review("r7", "Không gian riêng.", author="other-private", visibility="PRIVATE")
    quiet = {"aspect": "yên tĩnh", "attributeId": "quiet", "sentiment": 0.9, "evidence": "yên tĩnh"}
    others = [
        {"aspect": label, "sentiment": sign, "evidence": excerpt}
        for label, sign, excerpt in [
            ("ổ cắm", 0.8, "Nhiều ổ cắm"),
            ("wifi", 0.7, "wifi mạnh"),
            ("nóng", -0.6, "Hơi nóng"),
        ]
    ]
    harness.extractor.script(main_text, json.dumps({"aspects": [quiet, *others]}))
    harness.places.rows = [_place("study", minh, lan, friends_only, stranger, blocked, blocked_private, private_only)]
    harness.relationships.by_user["cold"] = Relationships(
        friend_ids={"minh", "lan", "blocked"},
        blocked_ids={"blocked"},
        friend_names={"minh": "Minh Học Bài", "lan": "Lan Ăn Ngon", "blocked": "Bị chặn", "stranger": "Người lạ"},
    )
    harness.places.visible_friends["cold"] = {"r3": "lan", "r6": "blocked", "r7": "lan"}
    _get(harness.client, "other")  # Warm the existing ranking cache and persist the fake analysis in PostgreSQL.

    def fail_if_called(*args):
        pytest.fail("Rendering card evidence must not call an AI provider")

    monkeypatch.setattr(harness.extractor, "extract", fail_if_called)
    monkeypatch.setattr(harness.embeddings, "embed", fail_if_called)
    card = _get(harness.client, intent="study")["items"][0]
    assert card["friendPraise"] == {"names": ["Lan Ăn Ngon", "Minh Học Bài"], "count": 2}
    assert card["quote"] in {"☕ Không gian yên tĩnh để học.", "Nhiều ổ cắm, wifi mạnh."}
    assert {(chip["label"], chip["icon"]) for chip in card["aspectChips"]} == {
        ("Yên tĩnh", "quiet"),
        ("Nhiều ổ cắm", "plug"),
        ("Wifi mạnh", "wifi"),
    }
    assert len(card["reviewPreview"]) == 3
    by_text = {review["text"]: review for review in card["reviewPreview"]}
    assert by_text[lan.content]["authorName"] == "Lan Ăn Ngon"
    assert by_text[friends_only.content]["authorName"] is None
    preview = by_text[main_text]
    assert preview["authorName"] == "Minh Học Bài"
    assert [(main_text[span["start"] : span["end"]], span["sentiment"]) for span in preview["highlights"]] == [
        ("yên tĩnh", "positive"),
        ("Nhiều ổ cắm", "positive"),
        ("wifi mạnh", "positive"),
        ("Hơi nóng", "negative"),
    ]
    assert all(review.content not in str(card) for review in [blocked, blocked_private, private_only])

    outsider = _get(harness.client, "other")["items"][0]
    assert outsider["friendPraise"] is None
    assert all(row["authorName"] is None for row in outsider["reviewPreview"])
    assert friends_only.content not in str(outsider)


def test_intents_change_order_repeatably_and_unknown_is_400(harness):
    quiet = _review("quiet")
    quiet.attribute_answers = [AttributeAnswer(attribute_id="quiet-space", attribute_name="Yên tĩnh", score=5)]
    food = _review("food")
    food.attribute_answers = [AttributeAnswer(attribute_id="food-quality", attribute_name="Món ăn", score=5)]
    harness.places.rows = [_place("a-food", food), _place("z-study", quiet)]
    assert _get(harness.client)["items"][0]["placeId"] == "a-food"
    for _ in range(2):
        result = _get(harness.client, intent="study")
        assert result["items"][0]["placeId"] == "z-study"
        assert result["items"][0]["tier"] is None
    assert _get(harness.client, intent="quick", locale="en")["items"][0]["placeId"] == "a-food"
    assert harness.client.get(ROOT, params={"intent": "other"}, headers={"X-User-Id": "cold"}).status_code == 400


def test_profile_confidence_and_distinct_exploration(harness):
    fresh = datetime.now(UTC) + timedelta(days=1)
    reviews = [
        TasteReview(
            review_id=f"review-{index}",
            place_id=f"visited-{index}",
            primary_category_id="cafe",
            primary_category_name="Cafe",
            published_at=fresh,
            content_version=1,
            attribute_answers=[],
        )
        for index in range(2)
    ]
    harness.taste.returns("cold", ReviewTasteInput(reviews=reviews, selection_rates=RATES))
    harness.places.rows = [
        _place("established", count=40, rating=4.9),
        _place("new", count=0, rating=None),
        _place("visited-0", count=0, rating=None),
    ]
    result = _get(harness.client)
    assert result["items"][0]["placeId"] == "established"
    assert result["profileConfidence"] == pytest.approx(0.4)
    assert result["surprise"]["placeId"] == "new"
    assert all(row["placeId"] != "visited-0" for row in result["items"])

    assert harness.client.post(f"{ROOT}/new/dismiss", headers={"X-User-Id": "cold"}).status_code == 200
    assert _get(harness.client)["surprise"] is None


def test_saves_are_private_idempotent_and_record_one_event(harness):
    harness.places.rows = [_place("cafe", rating=4.7)]
    client = harness.client
    owner = {"X-User-Id": "cold"}
    other = {"X-User-Id": "other"}
    assert client.get(f"{ROOT}/saved").status_code == 401
    assert client.put(f"{ROOT}/saved/unknown", headers=owner).status_code == 404
    for _ in range(2):
        assert client.put(f"{ROOT}/saved/cafe", headers=owner).status_code == 200
    assert client.get(f"{ROOT}/saved", headers=other).json()["data"] == []
    assert client.delete(f"{ROOT}/saved/cafe", headers=other).status_code == 200
    saved = client.get(f"{ROOT}/saved", headers=owner)
    assert saved.headers["cache-control"] == "private, no-store"
    assert len(saved.json()["data"]) == 1
    row = saved.json()["data"][0]
    assert (row["placeId"], row["name"], row["categoryId"], row["rating"]) == ("cafe", "Cafe", "cafe", 4.7)
    assert row["savedAt"]

    assert client.delete(f"{ROOT}/saved/cafe", headers=owner).status_code == 200
    assert client.get(f"{ROOT}/saved", headers=owner).json()["data"] == []
    with harness.sessions() as session:
        assert [
            (event.type, event.user_id, event.place_id, event.position)
            for event in session.scalars(select(RecommendationEvent))
        ] == [("save", "cold", "cafe", None)]


def test_undo_restores_only_the_callers_dismissed_place(harness):
    harness.places.rows = [_place("cafe")]
    client = harness.client
    path = f"{ROOT}/cafe/dismiss"
    for user in ["cold", "other"]:
        assert client.post(path, headers={"X-User-Id": user}).status_code == 200
        assert _get(client, user)["items"] == []
    for _ in range(2):
        assert client.delete(path, headers={"X-User-Id": "cold"}).status_code == 200
    assert [row["placeId"] for row in _get(client)["items"]] == ["cafe"]
    assert _get(client, "other")["items"] == []


def test_feedback_uses_the_served_snapshot_for_the_same_user_request_and_place(harness, monkeypatch):
    monkeypatch.setattr(postgres, "ACTIVE_MODEL_TTL_SECONDS", 0)
    harness.places.rows = [_place("cafe", count=10)]
    client = harness.client
    headers = {"X-User-Id": "cold", "X-Recommendation-Origin": "10,106"}
    first = client.get(ROOT, headers=headers).json()["data"]
    assert first["modelVersion"] == "default"
    assert first["learnedModel"] is None

    trained_at = datetime.now(UTC)
    with harness.sessions.begin() as session:
        session.add(
            RankingModel(
                version="ltr-test",
                baseline_version="default",
                trained_at=trained_at,
                active=True,
                weights=dict.fromkeys(FEATURE_NAMES, 0.0) | {"distance": 1.0},
                n_samples=250,
                n_positives=40,
                n_train=200,
                n_test=50,
                training_interactions=78,
                ndcg_before=0.3,
                ndcg_after=0.9,
            )
        )
    second = _get(client)
    assert second["modelVersion"] == "ltr-test"
    assert second["learnedModel"]["samples"] == 78
    assert datetime.fromisoformat(second["learnedModel"]["trainedAt"]) == trained_at
    assert second["items"][0]["score"] == 0.0
    assert first["requestId"] != second["requestId"]

    feedback = {
        "requestId": first["requestId"],
        "modelVersion": second["modelVersion"],  # Client may be stale. The snapshot supplies the version.
        "events": [
            {"placeId": "cafe", "type": "impression", "position": 1},
            {"placeId": "cafe", "type": "click", "position": 1},
        ],
    }
    assert client.post(f"{ROOT}/events", headers=headers, json=feedback).status_code == 200
    assert client.post(f"{ROOT}/events", headers={"X-User-Id": "other"}, json=feedback).status_code == 200
    context = {"requestId": first["requestId"], "position": 1}
    assert client.put(f"{ROOT}/saved/cafe", headers=headers, json=context).status_code == 200
    assert client.post(f"{ROOT}/cafe/dismiss", headers=headers, json=context).status_code == 200
    assert (
        client.post(
            f"{ROOT}/events",
            headers=headers,
            json=feedback
            | {
                "requestId": second["requestId"],
                "events": [{"placeId": "cafe", "type": "impression", "position": 1}],
            },
        ).status_code
        == 200
    )

    old_id, new_id = UUID(first["requestId"]), UUID(second["requestId"])
    with harness.sessions() as session:
        old = session.get(RecommendationImpression, (old_id, "cold", "cafe"))
        new = session.get(RecommendationImpression, (new_id, "cold", "cafe"))
        assert set(old.features) == set(FEATURE_NAMES)
        assert old.features["distance"] == pytest.approx(2 ** (-first["items"][0]["distanceMeters"] / 2000))
        assert new.features["distance"] == 0
        assert (old.model_version, new.model_version) == ("default", "ltr-test")
        events = list(session.scalars(select(RecommendationEvent).order_by(RecommendationEvent.id)))
        assert [(row.type, row.request_id, row.model_version) for row in events if row.user_id == "cold"] == [
            ("impression", old_id, "default"),
            ("click", old_id, "default"),
            ("save", old_id, "default"),
            ("dismiss", old_id, "default"),
            ("impression", new_id, "ltr-test"),
        ]
        assert all(row.request_id is None for row in events if row.user_id == "other")
    snapshots = list(PostgresTrainingStore(harness.sessions).impressions(datetime.now(UTC)))
    by_request = {row.request_id: row for row in snapshots}
    assert {event.kind for event in by_request[first["requestId"]].feedback} == {
        "impression",
        "click",
        "save",
        "dismiss",
    }
    assert [event.kind for event in by_request[second["requestId"]].feedback] == ["impression"]


def test_internal_retrain_requires_operator_token_and_records_skipped_attempt(harness):
    path = "/internal/recommendations/retrain"
    assert harness.client.post(path).status_code == 404
    harness.client.app.state.retrain_token = "test-secret"
    assert harness.client.post(path, headers={"X-User-Id": "cold"}).status_code == 403
    response = harness.client.post(path, headers={"X-Recommendation-Retrain-Token": "test-secret"})
    assert response.status_code == 200
    run = response.json()["data"]["run"]
    assert run["reason"] == "insufficient_samples"
    assert not run["active"]
    with harness.sessions() as session:
        attempt = session.get(RankingModel, run["version"])
        assert attempt.reason == "insufficient_samples"
        assert attempt.weights is None
        assert session.scalar(select(RankingModel).where(RankingModel.active)) is None


def test_postgres_promotion_keeps_one_active_model_and_records_a_stale_baseline(sessions):
    store = PostgresTrainingStore(sessions)
    result = {
        "trained_at": datetime.now(UTC),
        "weights": dict.fromkeys(FEATURE_NAMES, 0.0) | {"aspect": 1.0},
        "n_samples": 240,
        "n_positives": 50,
        "n_train": 192,
        "n_test": 48,
        "training_interactions": 90,
        "ndcg_before": 0.6,
        "ndcg_after": 0.7,
        "active": True,
        "reason": None,
    }
    assert store.persist(TrainingRun(version="ltr-one", baseline_version="default", **result)).active
    stale = store.persist(TrainingRun(version="ltr-stale", baseline_version="default", **result))
    assert not stale.active
    assert stale.reason == "baseline_changed"
    assert store.persist(TrainingRun(version="ltr-two", baseline_version="ltr-one", **result)).active
    assert store.load_active().config.model_version == "ltr-two"

    with sessions() as session:
        rows = {row.version: row for row in session.scalars(select(RankingModel))}
        assert set(rows) == {"ltr-one", "ltr-stale", "ltr-two"}
        assert rows["ltr-one"].active is False
        assert rows["ltr-stale"].reason == "baseline_changed"
        assert rows["ltr-two"].active is True
