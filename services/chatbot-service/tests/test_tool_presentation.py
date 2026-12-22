"""The exact text the model reads and the cards the browser gets for each kind of tool result.

Recorded from the code before facts and presentation were separated.
"""

from datetime import UTC, datetime
from hashlib import sha256

from app.clients.models import Review
from app.facts import OwnReview, PlaceFacts
from tests.result_views import (
    MyLocationResult,
    MyReviewsResult,
    ToolResult,
    event_payload,
    model_text,
    server_answer,
    shows_event,
)


def _place(number: int = 1, **fields) -> PlaceFacts:
    return PlaceFacts(place_id=f"cafe-{number}", name=f"Mây {number}", rating=4.5, review_count=2, **fields)


def _own(score: int | None = 4, text: str = "Yên tĩnh *lắm*") -> OwnReview:
    return OwnReview("cafe-1", "Mây 1", score, datetime(2026, 12, 5, tzinfo=UTC), text, ["Yên tĩnh"])


def _truncated() -> ToolResult:
    reviews = [Review(review_id="r", text="Rất yên tĩnh. " * 30)]
    places = [_place(number, address="Một địa chỉ dài " * 20) for number in range(60)]
    return ToolResult(places=places, reviews=reviews, outside_radius=True)


RESULTS = {
    "places": ToolResult(
        places=[_place(distance_meters=150), _place(2)],
        reviews=[
            Review(review_id="r1", text="Ngon", author_name="An"),
            Review(review_id="r2", text="Ổn"),
        ],
    ),
    "comparison": ToolResult(kind="comparison", places=[_place(), _place(2)]),
    "outside_radius": ToolResult(places=[_place()], outside_radius=True),
    "nothing_nearby": ToolResult(empty_reason="NO_PLACES_NEARBY"),
    "error": ToolResult(error="PLACE_NOT_AVAILABLE"),
    "bad_argument": ToolResult(error="INVALID_TOOL_ARGUMENTS", argument_issue={"field": "q", "allowed": "tên"}),
    "denied": ToolResult(error="LOCATION_UNAVAILABLE"),
    "location": MyLocationResult(places=[_place(distance_meters=150)], area_name="Quận 1"),
    "location_far": MyLocationResult(places=[_place(distance_meters=9100)]),
    "location_empty": MyLocationResult(),
    "own_reviews": MyReviewsResult(places=[_place()], own_reviews=[_own(), _own(1, ""), _own(None)], total_found=12),
    "own_reviews_one": MyReviewsResult(places=[], own_reviews=[_own()], total_found=1),
    "no_own_reviews": MyReviewsResult(empty_reason="NO_OWN_REVIEWS"),
}


def observe(result: ToolResult) -> dict:
    return {
        "model_text": model_text(result),
        "event": event_payload(result),
        "answer_vi": server_answer(result, True, "mình đang ở đâu"),
        "answer_en": server_answer(result, False, "where am I"),
        "answer_more": server_answer(result, True, "tìm quán và tóm tắt"),
        "shows_alone": shows_event(result, standalone=True),
        "shows_together": shows_event(result, standalone=False),
    }


EXPECTED = {
    "places": {
        "model_text": '{"places": [{"placeId": "cafe-1", "name": "Mây 1", "rating": 4.5, "reviewCount": 2, '
        '"categoryId": null, "address": null, "area": null, "priceLevel": null, "attributes": '
        '[], "distanceMeters": 150, "link": "/places/cafe-1"}, {"placeId": "cafe-2", "name": '
        '"Mây 2", "rating": 4.5, "reviewCount": 2, "categoryId": null, "address": null, "area": '
        'null, "priceLevel": null, "attributes": [], "link": "/places/cafe-2"}], "reviews": '
        '[{"text": "Ngon"}, {"text": "Ổn"}]}',
        "event": {
            "places": [
                {
                    "placeId": "cafe-1",
                    "name": "Mây 1",
                    "rating": 4.5,
                    "reviewCount": 2,
                    "categoryId": None,
                    "address": None,
                    "area": None,
                    "priceLevel": None,
                    "attributes": [],
                    "distanceMeters": 150,
                    "link": "/places/cafe-1",
                },
                {
                    "placeId": "cafe-2",
                    "name": "Mây 2",
                    "rating": 4.5,
                    "reviewCount": 2,
                    "categoryId": None,
                    "address": None,
                    "area": None,
                    "priceLevel": None,
                    "attributes": [],
                    "link": "/places/cafe-2",
                },
            ]
        },
        "answer_vi": None,
        "answer_en": None,
        "answer_more": None,
        "shows_alone": True,
        "shows_together": True,
    },
    "comparison": {
        "model_text": '{"comparison": [{"placeId": "cafe-1", "name": "Mây 1", "rating": 4.5, '
        '"reviewCount": 2, "categoryId": null, "address": null, "area": null, "priceLevel": '
        'null, "attributes": [], "link": "/places/cafe-1"}, {"placeId": "cafe-2", "name": '
        '"Mây 2", "rating": 4.5, "reviewCount": 2, "categoryId": null, "address": null, '
        '"area": null, "priceLevel": null, "attributes": [], "link": "/places/cafe-2"}], '
        '"reviews": []}',
        "event": {
            "places": [
                {
                    "placeId": "cafe-1",
                    "name": "Mây 1",
                    "rating": 4.5,
                    "reviewCount": 2,
                    "categoryId": None,
                    "address": None,
                    "area": None,
                    "priceLevel": None,
                    "attributes": [],
                    "link": "/places/cafe-1",
                },
                {
                    "placeId": "cafe-2",
                    "name": "Mây 2",
                    "rating": 4.5,
                    "reviewCount": 2,
                    "categoryId": None,
                    "address": None,
                    "area": None,
                    "priceLevel": None,
                    "attributes": [],
                    "link": "/places/cafe-2",
                },
            ]
        },
        "answer_vi": None,
        "answer_en": None,
        "answer_more": None,
        "shows_alone": True,
        "shows_together": True,
    },
    "outside_radius": {
        "model_text": '{"places": [{"placeId": "cafe-1", "name": "Mây 1", "rating": 4.5, '
        '"reviewCount": 2, "categoryId": null, "address": null, "area": null, '
        '"priceLevel": null, "attributes": [], "link": "/places/cafe-1"}], "reviews": '
        '[], "outsideRadius": true}',
        "event": {
            "places": [
                {
                    "placeId": "cafe-1",
                    "name": "Mây 1",
                    "rating": 4.5,
                    "reviewCount": 2,
                    "categoryId": None,
                    "address": None,
                    "area": None,
                    "priceLevel": None,
                    "attributes": [],
                    "link": "/places/cafe-1",
                }
            ]
        },
        "answer_vi": None,
        "answer_en": None,
        "answer_more": None,
        "shows_alone": True,
        "shows_together": True,
    },
    "nothing_nearby": {
        "model_text": '{"places": [], "reviews": [], "emptyReason": "NO_PLACES_NEARBY"}',
        "event": {"places": []},
        "answer_vi": None,
        "answer_en": None,
        "answer_more": None,
        "shows_alone": True,
        "shows_together": True,
    },
    "error": {
        "model_text": '{"error": "PLACE_NOT_AVAILABLE"}',
        "event": {"places": []},
        "answer_vi": None,
        "answer_en": None,
        "answer_more": None,
        "shows_alone": False,
        "shows_together": False,
    },
    "bad_argument": {
        "model_text": '{"error": "INVALID_TOOL_ARGUMENTS", "field": "q", "allowed": "t\\u00ean"}',
        "event": {"places": []},
        "answer_vi": None,
        "answer_en": None,
        "answer_more": None,
        "shows_alone": False,
        "shows_together": False,
    },
    "denied": {
        "model_text": '{"error": "LOCATION_UNAVAILABLE"}',
        "event": {"places": []},
        "answer_vi": "Mình chưa lấy được vị trí của bạn từ trình duyệt. Bạn có thể cho mình biết tên quận, "
        "mình tìm ở đó luôn.",
        "answer_en": "I couldn't get your location from the browser. You can tell me a district and I'll search there.",
        "answer_more": "Mình chưa lấy được vị trí của bạn từ trình duyệt. Bạn có thể cho mình biết tên quận, "
        "mình tìm ở đó luôn.",
        "shows_alone": False,
        "shows_together": False,
    },
    "location": {
        "model_text": '{"places": [{"placeId": "cafe-1", "name": "Mây 1", "rating": 4.5, "reviewCount": 2, '
        '"categoryId": null, "address": null, "area": null, "priceLevel": null, "attributes": '
        '[], "distanceMeters": 150, "link": "/places/cafe-1"}], "reviews": []}',
        "event": {
            "places": [
                {
                    "placeId": "cafe-1",
                    "name": "Mây 1",
                    "rating": 4.5,
                    "reviewCount": 2,
                    "categoryId": None,
                    "address": None,
                    "area": None,
                    "priceLevel": None,
                    "attributes": [],
                    "distanceMeters": 150,
                    "link": "/places/cafe-1",
                }
            ]
        },
        "answer_vi": "Bạn đang ở khoảng khu vực Quận 1, cách [Mây 1](/places/cafe-1) khoảng 150 m. Mình đoán "
        "khu vực theo địa điểm gần nhất trong ứng dụng, không phải địa chỉ chính xác. Bạn muốn "
        "tìm quán quanh đây không?",
        "answer_en": "You are around Quận 1, about 150 m from [Mây 1](/places/cafe-1). I estimate the area "
        "from the nearest place in the app, so it is not an exact address. Would you like "
        "places nearby?",
        "answer_more": None,
        "shows_alone": True,
        "shows_together": False,
    },
    "location_far": {
        "model_text": '{"places": [{"placeId": "cafe-1", "name": "Mây 1", "rating": 4.5, "reviewCount": '
        '2, "categoryId": null, "address": null, "area": null, "priceLevel": null, '
        '"attributes": [], "distanceMeters": 9100, "link": "/places/cafe-1"}], "reviews": '
        "[]}",
        "event": {
            "places": [
                {
                    "placeId": "cafe-1",
                    "name": "Mây 1",
                    "rating": 4.5,
                    "reviewCount": 2,
                    "categoryId": None,
                    "address": None,
                    "area": None,
                    "priceLevel": None,
                    "attributes": [],
                    "distanceMeters": 9100,
                    "link": "/places/cafe-1",
                }
            ]
        },
        "answer_vi": "Mình đã lấy được vị trí của bạn. Địa điểm gần nhất trong ứng dụng là [Mây "
        "1](/places/cafe-1), cách bạn khoảng 9,1 km, nên mình chưa xác định được bạn đang ở "
        "khu vực nào.",
        "answer_en": "I have your location. The nearest place in the app is [Mây 1](/places/cafe-1), "
        "about 9.1 km away, so I can't tell which area you are in.",
        "answer_more": None,
        "shows_alone": True,
        "shows_together": False,
    },
    "location_empty": {
        "model_text": '{"places": [], "reviews": []}',
        "event": {"places": []},
        "answer_vi": "Mình đã lấy được vị trí của bạn, nhưng ứng dụng chưa có địa điểm nào trong vòng 30 km quanh đó.",
        "answer_en": "I have your location, but the app has no places within 30 km of it yet.",
        "answer_more": None,
        "shows_alone": True,
        "shows_together": False,
    },
    "own_reviews": {
        "model_text": '{"totalFound": 12, "ownReviews": [{"placeName": "Mây 1", "link": "/places/cafe-1", '
        '"ownScore": 4, "date": "2026-12-05", "text": "Yên tĩnh *lắm*", "attributeLabels": '
        '["Yên tĩnh"]}, {"placeName": "Mây 1", "link": "/places/cafe-1", "ownScore": 1, '
        '"date": "2026-12-05", "text": "", "attributeLabels": ["Yên tĩnh"]}, {"placeName": '
        '"Mây 1", "link": "/places/cafe-1", "ownScore": null, "date": "2026-12-05", "text": '
        '"Yên tĩnh *lắm*", "attributeLabels": ["Yên tĩnh"]}]}',
        "event": {
            "places": [
                {
                    "placeId": "cafe-1",
                    "name": "Mây 1",
                    "rating": 4.5,
                    "reviewCount": 2,
                    "categoryId": None,
                    "address": None,
                    "area": None,
                    "priceLevel": None,
                    "attributes": [],
                    "link": "/places/cafe-1",
                }
            ]
        },
        "answer_vi": "Đây là 3 đánh giá gần nhất của bạn, trong 12 đánh giá phù hợp:\n"
        "- [Mây 1](/places/cafe-1) — bạn chấm 4 sao, 05/12/2026: “Yên tĩnh lắm”\n"
        "- [Mây 1](/places/cafe-1) — bạn chấm 1 sao, 05/12/2026.\n"
        "- [Mây 1](/places/cafe-1) — bạn chưa chấm sao, 05/12/2026: “Yên tĩnh lắm”",
        "answer_en": "Here are your 3 latest reviews, out of 12:\n"
        "- [Mây 1](/places/cafe-1) — you rated it 4 stars, 05/12/2026: “Yên tĩnh lắm”\n"
        "- [Mây 1](/places/cafe-1) — you rated it 1 star, 05/12/2026.\n"
        "- [Mây 1](/places/cafe-1) — no star rating, 05/12/2026: “Yên tĩnh lắm”",
        "answer_more": None,
        "shows_alone": True,
        "shows_together": True,
    },
    "own_reviews_one": {
        "model_text": '{"totalFound": 1, "ownReviews": [{"placeName": "Mây 1", "link": null, '
        '"ownScore": 4, "date": "2026-12-05", "text": "Yên tĩnh *lắm*", '
        '"attributeLabels": ["Yên tĩnh"]}]}',
        "event": {"places": []},
        "answer_vi": "Đây là đánh giá gần nhất của bạn:\n- Mây 1 — bạn chấm 4 sao, 05/12/2026: “Yên tĩnh lắm”",
        "answer_en": "Here is your latest review:\n- Mây 1 — you rated it 4 stars, 05/12/2026: “Yên tĩnh lắm”",
        "answer_more": None,
        "shows_alone": True,
        "shows_together": True,
    },
    "no_own_reviews": {
        "model_text": '{"totalFound": 0, "ownReviews": [], "emptyReason": "NO_OWN_REVIEWS"}',
        "event": {"places": []},
        "answer_vi": "Bạn chưa có đánh giá nào phù hợp.",
        "answer_en": "You have no matching reviews.",
        "answer_more": None,
        "shows_alone": True,
        "shows_together": True,
    },
}


def test_presentation_of_each_kind_of_result():
    assert {name: observe(result) for name, result in RESULTS.items()} == EXPECTED


def test_a_long_payload_is_truncated_to_the_same_bytes():
    text = model_text(_truncated())
    assert len(text) == 11731
    assert sha256(text.encode()).hexdigest() == "8933f02aee3b0b9bbce426ee369ba421ade8e7dfeed8a016e9dc50caa44f21d0"
