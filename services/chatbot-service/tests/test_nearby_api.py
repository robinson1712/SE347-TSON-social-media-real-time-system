"""Nearby catalog discovery and NFR-06 / NFR-15 acceptance tests."""

import asyncio
import json
import logging
from dataclasses import replace
from unittest.mock import patch

import httpx
import pytest

from app.facts import PlaceFacts
from app.llm.fake import FakeChat
from app.safety.numbers import verify_numbers
from tests.conftest import CLOSED, OTHER, PLACE, FakePipeline, backend_place
from tests.helpers import answer, tool

PATH = "/api/chatbot/messages"
QUESTION = "lấy các quán có vị trí gần tôi"
ORIGIN = {"latitude": 10.123456789, "longitude": 106.123456789}
OTHER_ORIGIN = {"latitude": 10.223456789, "longitude": 106.223456789}


def located(place, origin, offset=0):
    return {**place, "location": {**origin, "latitude": origin["latitude"] + offset}}


def listings(services):
    return [call for call in services.calls if call.url.path == "/api/places"]


def catalog(monkeypatch, services, pages):
    original = services.handle

    def handle(request):
        if request.url.path != "/api/places":
            return original(request)  # public ratings and area names
        services.calls.append(request)
        return services.reply({"content": [backend_place(row) for row in pages[int(request.url.params["page"])]]})

    monkeypatch.setattr(services, "handle", handle)


def payloads(response, name):
    assert response.status_code == 200
    return [
        json.loads(data.removeprefix("data: "))
        for frame in response.text.strip().split("\n\n")
        for event, data in [frame.split("\n", 1)]
        if event == f"event: {name}"
    ]


def test_nearby_cards_are_ranked_and_distance_is_grounded(app_client, services, monkeypatch):
    padding = [{**PLACE, "id": f"no-coordinates-{index}"} for index in range(98)]
    catalog(
        monkeypatch,
        services,
        [
            [located(OTHER, ORIGIN, 0.01079), located(CLOSED, ORIGIN), *padding],
            [located(PLACE, ORIGIN, 0.0027), located({**PLACE, "id": "far"}, OTHER_ORIGIN)],
        ],
    )
    prose = "[Mây](/places/cafe-a) cách 300 m, và [Lá](/places/cafe-b) cách 1,2 km."
    model = FakeChat([tool("search_places", {"nearMe": True, "categoryId": "cafe"}), answer(prose)])
    with app_client(model) as client:
        response = client.post(PATH, headers={"X-User-Id": "viewer"}, json={"message": QUESTION, "location": ORIGIN})

    cards = payloads(response, "places")[0]["places"]
    assert [(card["placeId"], card["distanceMeters"]) for card in cards] == [("cafe-a", 300), ("cafe-b", 1200)]
    assert "".join(delta["text"] for delta in payloads(response, "delta")) == prose
    assert payloads(response, "done")
    assert len(listings(services)) == 2
    for index, request in enumerate(listings(services)):
        assert request.headers["X-User-Id"] == "viewer"
        assert dict(request.url.params) == {"page": str(index), "size": "100", "categoryId": "cafe"}


def test_nearby_outside_radius_falls_back_to_six_and_bounds_reads(app_client, services, monkeypatch):
    pages = [
        [located({**PLACE, "id": f"p{page}-{i}"}, ORIGIN, 0.01 + (99 - i) / 10000) for i in range(100)]
        for page in range(3)
    ]
    catalog(monkeypatch, services, pages)
    prose = "Các quán này xa hơn bán kính bạn chọn."
    model = FakeChat([tool("search_places", {"nearMe": True, "radiusMeters": 500}), answer(prose)])
    with app_client(model) as client:
        response = client.post(PATH, headers={"X-User-Id": "viewer"}, json={"message": QUESTION, "location": ORIGIN})

    cards = payloads(response, "places")[0]["places"]
    assert len(cards) == 6
    distances = [card["distanceMeters"] for card in cards]
    assert distances == sorted(distances)
    assert distances[0] == 1100
    assert json.loads(model.requests[1][0][-1].text)["outsideRadius"] is True
    assert len(listings(services)) == 3


def test_nearby_without_location_asks_for_area(app_client, services):
    model = FakeChat([tool("search_places", {"nearMe": True})])
    with app_client(model) as client:
        response = client.post(
            PATH, headers={"X-User-Id": "viewer"}, json={"message": QUESTION, "locationDenied": True}
        )
    # The server offers a district search. The browser reason and how to allow it come from the app itself.
    text = payloads(response, "delta")[0]["text"]
    assert "trình duyệt" in text and "tên quận" in text
    assert len(model.requests) == 1
    assert payloads(response, "done")
    assert not services.calls


WHERE = ["vị trí của mình đang ở đâu", "lấy vị trí hiện tại của mình", "where am I right now"]


@pytest.mark.parametrize("question", WHERE)
def test_where_am_i_asks_once_then_names_the_area_without_coordinates(app_client, services, monkeypatch, question):
    place = {**PLACE, "area": {"id": "hcm-quan-1", "name": "Quận 1"}}
    catalog(monkeypatch, services, [[located(place, ORIGIN, 0.0027)]])
    model = FakeChat([tool("my_location", {}), tool("my_location", {})])
    with app_client(model) as client:
        headers = {"X-User-Id": "viewer"}
        first = client.post(PATH, headers=headers, json={"message": question})
        assert payloads(first, "location_required") == [{}]
        assert not payloads(first, "delta")
        resent = client.post(PATH, headers=headers, json={"message": question, "location": ORIGIN})
    text = payloads(resent, "delta")[0]["text"]
    assert "Quận 1" in text and "300 m" in text and "/places/cafe-a" in text
    assert ("not an exact address" if question == WHERE[2] else "không phải địa chỉ chính xác") in text
    assert payloads(resent, "places")[0]["places"][0]["distanceMeters"] == 300
    # One model call per request. Only the second one knows that tools have a location, and neither sees it.
    assert len(model.requests) == 2
    assert "LƯỢT NÀY" not in model.requests[0][0][0].text
    assert "LƯỢT NÀY" in model.requests[1][0][0].text
    for coordinate in ORIGIN.values():
        assert str(coordinate) not in repr(model.requests)


@pytest.mark.parametrize("together", [True, False])
def test_location_with_a_search_keeps_going_and_shows_only_the_searched_places(
    app_client, services, monkeypatch, together
):
    cafe = {**PLACE, "area": {"id": "hcm-quan-1", "name": "Quận 1"}}
    store = {**OTHER, "primaryCategoryId": "fashion-store"}

    original = services.handle

    def handle(request):
        if request.url.path != "/api/places":
            return original(request)
        row = store if request.url.params.get("categoryId") == "fashion-store" else cafe
        return services.reply({"content": [backend_place(located(row, ORIGIN, 0.0027))]})

    monkeypatch.setattr(services, "handle", handle)
    search = tool("search_places", {"nearMe": True, "categoryId": "fashion-store"})
    locate = tool("my_location", {})
    both = replace(locate, message=replace(locate.message, calls=locate.message.calls + search.message.calls))
    final = answer(f"Ứng dụng có cửa hàng thời trang [{OTHER['name']}](/places/{OTHER['id']}) gần bạn.")
    model = FakeChat([both, final] if together else [locate, search, final])
    with app_client(model) as client:
        response = client.post(
            PATH,
            headers={"X-User-Id": "viewer"},
            json={"message": "lấy vị trí hiện tại của mình, tìm 1 vài trung tâm mua sắm", "location": ORIGIN},
        )
    shown = [card["placeId"] for event in payloads(response, "places") for card in event["places"]]
    assert shown == [OTHER["id"]]
    assert "cửa hàng thời trang" in payloads(response, "delta")[0]["text"]


@pytest.mark.parametrize(("offset", "expected"), [(0.09, "chưa xác định được"), (9, "chưa có địa điểm nào")])
def test_where_am_i_is_honest_when_places_are_far_away(app_client, services, monkeypatch, offset, expected):
    place = {**PLACE, "area": {"id": "hcm-quan-1", "name": "Quận 1"}}
    catalog(monkeypatch, services, [[located(place, ORIGIN, offset)]])
    with app_client(FakeChat([tool("my_location", {})])) as client:
        response = client.post(PATH, headers={"X-User-Id": "viewer"}, json={"message": WHERE[0], "location": ORIGIN})
    text = payloads(response, "delta")[0]["text"]
    assert expected in text
    assert "Quận 1" not in text


@pytest.mark.parametrize(
    "question",
    ["lấy vị trí hiện tại của mình, tìm 1 vài trung tâm mua sắm", "Find malls around me"],
)
def test_malls_request_location_then_returns_fashion_cards(app_client, services, monkeypatch, redis, question):
    store = located({**PLACE, "primaryCategoryId": "fashion-store"}, ORIGIN, 0.0027)
    catalog(monkeypatch, services, [[store]])
    search = tool("search_places", {"nearMe": True, "categoryId": "fashion-store"})
    prose = (
        "Ứng dụng có cửa hàng thời trang [Mây](/places/cafe-a) và chưa có trung tâm mua sắm."
        if question.startswith("lấy")
        else "The app has fashion stores like [Mây](/places/cafe-a) and no shopping malls."
    )
    model = FakeChat([search, search, answer(prose)])
    with app_client(model) as client:
        headers = {"X-User-Id": "viewer"}
        initial = client.post(PATH, headers=headers, json={"message": question})
        assert initial.text.count("event: ") == 3
        assert payloads(initial, "location_required") == [{}]
        assert payloads(initial, "done")[0]["usage"]["totalTokens"] == 20
        assert not services.calls
        assert not redis.active
        resent = client.post(PATH, headers=headers, json={"message": question, "location": ORIGIN})
    assert not payloads(resent, "location_required")
    assert payloads(resent, "places")[0]["places"][0]["distanceMeters"] == 300
    assert payloads(resent, "delta") == [{"text": prose}]
    assert listings(services)[0].url.params["categoryId"] == "fashion-store"
    assert sum(redis.values.values()) == 75


def test_nearby_with_only_a_place_a_thousand_kilometers_away_returns_no_cards(app_client, services, monkeypatch):
    hanoi = {"latitude": 21.0285, "longitude": 105.8542}
    catalog(monkeypatch, services, [[located(PLACE, hanoi, -9)]])
    prose = "Chưa có dữ liệu địa điểm quanh bạn, bạn có thể nêu một khu vực muốn tìm."
    model = FakeChat([tool("search_places", {"nearMe": True}), answer(prose)])
    with app_client(model) as client:
        response = client.post(PATH, headers={"X-User-Id": "viewer"}, json={"message": QUESTION, "location": hanoi})

    assert all(not event["places"] for event in payloads(response, "places"))
    assert json.loads(model.requests[1][0][-1].text) == {
        "places": [],
        "reviews": [],
        "emptyReason": "NO_PLACES_NEARBY",
    }
    assert "NO_PLACES_NEARBY" in model.requests[0][0][0].text
    assert payloads(response, "delta") == [{"text": prose}]
    assert payloads(response, "done")


def test_nearby_fallback_keeps_a_place_ten_kilometers_away_and_excludes_farther_places(
    app_client, services, monkeypatch
):
    catalog(monkeypatch, services, [[located(OTHER, ORIGIN, 0.28), located(PLACE, ORIGIN, 0.09)]])
    model = FakeChat([tool("search_places", {"nearMe": True}), answer("Quán này nằm ngoài bán kính tìm kiếm.")])
    with app_client(model) as client:
        response = client.post(PATH, headers={"X-User-Id": "viewer"}, json={"message": QUESTION, "location": ORIGIN})

    cards = payloads(response, "places")[0]["places"]
    assert [(card["placeId"], card["distanceMeters"]) for card in cards] == [("cafe-a", 10_000)]
    assert json.loads(model.requests[1][0][-1].text)["outsideRadius"] is True
    assert payloads(response, "done")


@pytest.mark.parametrize(
    "location_json",
    [
        '{"latitude": 90.01, "longitude": 0}',
        '{"latitude": 0, "longitude": -180.01}',
        '{"latitude": "10", "longitude": 20}',
        '{"latitude": 10}',
        '{"latitude": true, "longitude": 20}',
        '{"latitude": 1e309, "longitude": 20}',
    ],
)
def test_invalid_location_returns_422(app_client, location_json):
    model = FakeChat([])
    with app_client(model) as client:
        response = client.post(
            PATH,
            headers={"X-User-Id": "viewer", "Content-Type": "application/json"},
            content=f'{{"message": {json.dumps(QUESTION)}, "location": {location_json}}}',
        )
    assert response.status_code == 422
    assert all("input" not in error for error in response.json()["detail"])
    assert not model.requests


def test_concurrent_locations_stay_out_of_model_events_logs_and_redis(app_client, services, redis, monkeypatch, caplog):
    catalog(monkeypatch, services, [[located(PLACE, ORIGIN, 0.001), located(OTHER, OTHER_ORIGIN, 0.001)]])
    ready = asyncio.Event()

    class ParallelChat(FakeChat):
        async def chat(self, messages, tools, choice=None):
            self.requests.append((list(messages), list(tools)))
            if messages[-1].role == "user":
                # Both turns enter the same model before either executes the command.
                if len(self.requests) == 2:
                    ready.set()
                await asyncio.wait_for(ready.wait(), timeout=2)
                return tool("search_places", {"nearMe": True})
            return answer("Mình tìm được quán gần bạn.")

    model = ParallelChat([])

    async def send_both(app):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            requests = [
                client.post(PATH, headers={"X-User-Id": caller}, json={"message": QUESTION, "location": origin})
                for caller, origin in [("viewer", ORIGIN), ("friend", OTHER_ORIGIN)]
            ]
            return await asyncio.gather(*requests)

    caplog.set_level(logging.DEBUG)
    redis_writes = []
    incrby = FakePipeline.incrby

    def record_write(pipeline, key, value):
        redis_writes.append((key, value))
        return incrby(pipeline, key, value)

    monkeypatch.setattr(FakePipeline, "incrby", record_write)
    with app_client(model) as client, patch.object(redis, "lock", wraps=redis.lock) as locks:
        responses = asyncio.run(send_both(client.app))
    found = [[card["placeId"] for card in payloads(response, "places")[0]["places"]] for response in responses]
    assert found == [["cafe-a"], ["cafe-b"]]
    assert len(redis.values) == len(redis_writes) == 2
    surfaces = repr(
        (
            model.requests,
            [response.text for response in responses],
            [record.__dict__ for record in caplog.records],
            redis_writes,
            redis.values,
            redis.expiries,
            locks.call_args_list,
            [str(call.url) for call in services.calls],
        )
    )
    for origin in (ORIGIN, OTHER_ORIGIN):
        for coordinate in origin.values():
            assert str(coordinate) not in surfaces
    assert "latitude" not in surfaces and "longitude" not in surfaces


@pytest.mark.parametrize(("claim", "kept"), [("1,3 km", True), ("1,4 km", True), ("1,5 km", False), ("900 m", False)])
def test_distance_prose_may_round_by_fifty_meters(claim, kept):
    place = PlaceFacts(place_id="cafe-a", name="Mây", rating=4.3, review_count=12, distance_meters=1350)
    prose = f"[Mây](/places/cafe-a) cách {claim}."
    answer_text, _ = verify_numbers("quán gần tôi", prose, [place])
    assert (claim in answer_text) is kept
