"""Characterisation of one agent turn: every SSE frame, and what each model call was offered.

Each entry of EXPECTED was recorded from the code before the loop was split. `test_streaming.py` already pins the
order of two overlapping tools and the cleanup after a client disconnect; they are not repeated here.
"""

import json

import pytest

from app.llm.base import Message, Reply, ToolCall, Usage
from app.llm.fake import FakeChat
from tests.demo_services import ORIGIN, DemoServices
from tests.helpers import answer, tool


class Streamed(FakeChat):
    """Stream the text of each reply in two pieces before the reply itself."""

    async def stream(self, messages, tools, state, choice=None):
        reply = await self.chat(messages, tools, choice)
        text = reply.message.text
        if text:
            yield text[: len(text) // 2]
            yield text[len(text) // 2 :]
        yield reply


def calls(*items, text=""):
    message = Message(
        "assistant", text, tuple(ToolCall(f"{name}-{i}", name, args) for i, (name, args) in enumerate(items))
    )
    return Reply("fake-v1", message, Usage(15, 5))


SEARCH = ("search_places", {})
NEAR = ("search_places", {"nearMe": True})
BAD = ("search_places", {"radiusMeters": 1})

# name -> (model class, scripted replies, question, request body extras, settings)
SCENARIOS = {
    "plain_answer": (Streamed, [answer("Bạn muốn tìm ở quận nào? Mình tìm giúp.")], "xin chào", {}, {}),
    "one_tool": (FakeChat, [tool(*SEARCH), answer("Thử [Mây](/places/cafe-a).")], "Tìm quán cà phê", {}, {}),
    "two_tools": (
        FakeChat,
        [calls(SEARCH, ("place_details", {"placeId": "cafe-a"})), answer("[Mây](/places/cafe-a) ổn đó.")],
        "Tìm quán và xem quán Mây",
        {},
        {},
    ),
    "text_before_tool": (
        Streamed,
        [calls(SEARCH, text="Để mình tìm nhé. "), answer("Thử [Mây](/places/cafe-a). Chúc vui.")],
        "Tìm quán cà phê",
        {},
        {},
    ),
    "location_answer": (FakeChat, [tool("my_location", {})], "mình đang ở đâu", {"location": ORIGIN}, {}),
    "location_then_search": (
        FakeChat,
        [tool("my_location", {}), tool(*NEAR), answer("Thử [Mây](/places/cafe-a).")],
        "lấy vị trí của mình, tìm quán ăn",
        {"location": ORIGIN},
        {},
    ),
    "own_reviews_answer": (FakeChat, [tool("my_reviews", {})], "review của mình", {}, {}),
    "own_reviews_summary": (
        FakeChat,
        [tool("my_reviews", {}), answer("Bạn chấm cao chỗ yên tĩnh.")],
        "tóm tắt review của mình",
        {},
        {},
    ),
    "location_required": (FakeChat, [tool(*NEAR)], "quán gần mình", {}, {}),
    "location_denied": (FakeChat, [tool(*NEAR)], "quán gần mình", {"locationDenied": True}, {}),
    "location_denied_twice": (
        FakeChat,
        [calls(NEAR, ("my_location", {}))],
        "quán gần mình",
        {"locationDenied": True},
        {},
    ),
    "invalid_then_repaired": (
        FakeChat,
        [tool(*BAD), tool(*SEARCH), answer("Thử [Mây](/places/cafe-a).")],
        "Tìm quán cà phê",
        {},
        {},
    ),
    "invalid_until_exhausted": (
        FakeChat,
        [calls(BAD, BAD), tool(*BAD), tool(*SEARCH), answer("Bạn muốn tìm ở đâu?")],
        "Tìm quán cà phê",
        {},
        {},
    ),
    "too_many_calls": (
        FakeChat,
        [calls(*[SEARCH] * 5), answer("Thử [Mây](/places/cafe-a).")],
        "Tìm quán cà phê",
        {},
        {},
    ),
    "access_refusal_retried": (
        Streamed,
        [answer("Mình không truy cập được vị trí của bạn."), tool("my_location", {})],
        "mình đang ở đâu",
        {"location": ORIGIN},
        {},
    ),
    "unknown_tool": (FakeChat, [tool("nope", {}), answer("Mình chưa rõ ý bạn.")], "Tìm quán cà phê", {}, {}),
    "budget_between_steps": (
        FakeChat,
        [tool(*SEARCH), tool(*SEARCH)],
        "Tìm quán cà phê",
        {},
        {"chatbot_daily_token_budget": 20},
    ),
    "calls_on_the_last_step": (FakeChat, [tool(*SEARCH)] * 5, "Tìm quán cà phê", {}, {}),
}


@pytest.fixture
def services():
    return DemoServices()


def record(app_client, name):
    model_class, replies, question, extra, settings = SCENARIOS[name]
    model = model_class(replies)
    with app_client(model, **settings) as client:
        response = client.post(
            "/api/chatbot/messages", json={"message": question, **extra}, headers={"X-User-Id": "viewer"}
        )
    frames = [frame.split("\n", 1) for frame in response.text.strip().split("\n\n")]
    return {
        "events": [(event[7:], json.loads(data[6:])) for event, data in frames],
        "model_calls": [
            {
                "offered": [spec.name for spec in specs],
                "forced": list(choice) if choice else None,
                "tool_results": [message.text for message in messages if message.tool_call],
            }
            for (messages, specs), choice in zip(model.requests, model.choices, strict=True)
        ],
    }


EXPECTED = {
    "plain_answer": {
        "events": [
            ("delta", {"text": "Bạn muốn tìm ở quận nào?"}),
            ("delta", {"text": " Mình tìm giúp."}),
            ("done", {"usage": {"promptTokens": 25, "completionTokens": 10, "totalTokens": 35}}),
        ],
        "model_calls": [
            {
                "offered": ["search_places", "place_details", "my_reviews", "my_location", "compare_places"],
                "forced": None,
                "tool_results": [],
            }
        ],
    },
    "one_tool": {
        "events": [
            ("status", {"message": "Đang tìm quán..."}),
            (
                "places",
                {
                    "places": [
                        {
                            "placeId": "cafe-a",
                            "name": "Mây",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "cafe",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/cafe-a",
                        },
                        {
                            "placeId": "cafe-b",
                            "name": "Lá",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "cafe",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/cafe-b",
                        },
                        {
                            "placeId": "dinner",
                            "name": "dinner",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "restaurant-food",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/dinner",
                        },
                        {
                            "placeId": "shop",
                            "name": "shop",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "fashion-store",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/shop",
                        },
                    ]
                },
            ),
            ("delta", {"text": "Thử [Mây](/places/cafe-a)."}),
            ("done", {"usage": {"promptTokens": 40, "completionTokens": 15, "totalTokens": 55}}),
        ],
        "model_calls": [
            {
                "offered": ["search_places", "place_details", "my_reviews", "my_location", "compare_places"],
                "forced": None,
                "tool_results": [],
            },
            {
                "offered": ["search_places", "place_details", "my_reviews", "my_location", "compare_places"],
                "forced": None,
                "tool_results": [
                    '{"places": [{"placeId": "cafe-a", "name": "Mây", "rating": 4.3, '
                    '"reviewCount": 12, "categoryId": "cafe", "address": null, "area": '
                    '{"id": "hcm-quan-1", "name": "Quận 1"}, "priceLevel": null, '
                    '"attributes": [], "link": "/places/cafe-a"}, {"placeId": '
                    '"cafe-b", "name": "Lá", "rating": 4.3, "reviewCount": 12, '
                    '"categoryId": "cafe", "address": null, "area": {"id": '
                    '"hcm-quan-1", "name": "Quận 1"}, "priceLevel": null, '
                    '"attributes": [], "link": "/places/cafe-b"}, {"placeId": '
                    '"dinner", "name": "dinner", "rating": 4.3, "reviewCount": 12, '
                    '"categoryId": "restaurant-food", "address": null, "area": {"id": '
                    '"hcm-quan-1", "name": "Quận 1"}, "priceLevel": null, '
                    '"attributes": [], "link": "/places/dinner"}, {"placeId": "shop", '
                    '"name": "shop", "rating": 4.3, "reviewCount": 12, "categoryId": '
                    '"fashion-store", "address": null, "area": {"id": "hcm-quan-1", '
                    '"name": "Quận 1"}, "priceLevel": null, "attributes": [], "link": '
                    '"/places/shop"}], "reviews": []}'
                ],
            },
        ],
    },
    "two_tools": {
        "events": [
            ("status", {"message": "Đang tìm quán..."}),
            ("status", {"message": "Đang xem thông tin quán..."}),
            (
                "places",
                {
                    "places": [
                        {
                            "placeId": "cafe-a",
                            "name": "Mây",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "cafe",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/cafe-a",
                        },
                        {
                            "placeId": "cafe-b",
                            "name": "Lá",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "cafe",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/cafe-b",
                        },
                        {
                            "placeId": "dinner",
                            "name": "dinner",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "restaurant-food",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/dinner",
                        },
                        {
                            "placeId": "shop",
                            "name": "shop",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "fashion-store",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/shop",
                        },
                    ]
                },
            ),
            (
                "places",
                {
                    "places": [
                        {
                            "placeId": "cafe-a",
                            "name": "Mây",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": None,
                            "address": None,
                            "area": None,
                            "priceLevel": None,
                            "attributes": [
                                {"attributeId": "quiet-space", "name": "Không gian yên tĩnh", "averageScore": 4.7}
                            ],
                            "link": "/places/cafe-a",
                        }
                    ]
                },
            ),
            ("delta", {"text": "[Mây](/places/cafe-a) ổn đó."}),
            ("done", {"usage": {"promptTokens": 40, "completionTokens": 15, "totalTokens": 55}}),
        ],
        "model_calls": [
            {
                "offered": ["search_places", "place_details", "my_reviews", "my_location", "compare_places"],
                "forced": None,
                "tool_results": [],
            },
            {
                "offered": ["search_places", "place_details", "my_reviews", "my_location", "compare_places"],
                "forced": None,
                "tool_results": [
                    '{"places": [{"placeId": "cafe-a", "name": "Mây", "rating": 4.3, '
                    '"reviewCount": 12, "categoryId": "cafe", "address": null, '
                    '"area": {"id": "hcm-quan-1", "name": "Quận 1"}, "priceLevel": '
                    'null, "attributes": [], "link": "/places/cafe-a"}, {"placeId": '
                    '"cafe-b", "name": "Lá", "rating": 4.3, "reviewCount": 12, '
                    '"categoryId": "cafe", "address": null, "area": {"id": '
                    '"hcm-quan-1", "name": "Quận 1"}, "priceLevel": null, '
                    '"attributes": [], "link": "/places/cafe-b"}, {"placeId": '
                    '"dinner", "name": "dinner", "rating": 4.3, "reviewCount": 12, '
                    '"categoryId": "restaurant-food", "address": null, "area": {"id": '
                    '"hcm-quan-1", "name": "Quận 1"}, "priceLevel": null, '
                    '"attributes": [], "link": "/places/dinner"}, {"placeId": "shop", '
                    '"name": "shop", "rating": 4.3, "reviewCount": 12, "categoryId": '
                    '"fashion-store", "address": null, "area": {"id": "hcm-quan-1", '
                    '"name": "Quận 1"}, "priceLevel": null, "attributes": [], "link": '
                    '"/places/shop"}], "reviews": []}',
                    '{"places": [{"placeId": "cafe-a", "name": "Mây", "rating": 4.3, '
                    '"reviewCount": 12, "categoryId": null, "address": null, "area": '
                    'null, "priceLevel": null, "attributes": [{"attributeId": '
                    '"quiet-space", "name": "Không gian yên tĩnh", "averageScore": '
                    '4.7}], "link": "/places/cafe-a"}], "reviews": [{"text": "Một nơi '
                    'yên tĩnh."}]}',
                ],
            },
        ],
    },
    "text_before_tool": {
        "events": [
            ("delta", {"text": "Để mình tìm nhé."}),
            ("status", {"message": "Đang tìm quán..."}),
            (
                "places",
                {
                    "places": [
                        {
                            "placeId": "cafe-a",
                            "name": "Mây",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "cafe",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/cafe-a",
                        },
                        {
                            "placeId": "cafe-b",
                            "name": "Lá",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "cafe",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/cafe-b",
                        },
                        {
                            "placeId": "dinner",
                            "name": "dinner",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "restaurant-food",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/dinner",
                        },
                        {
                            "placeId": "shop",
                            "name": "shop",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "fashion-store",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/shop",
                        },
                    ]
                },
            ),
            ("delta", {"text": "\n\nThử [Mây](/places/cafe-a)."}),
            ("delta", {"text": " Chúc vui."}),
            ("done", {"usage": {"promptTokens": 40, "completionTokens": 15, "totalTokens": 55}}),
        ],
        "model_calls": [
            {
                "offered": ["search_places", "place_details", "my_reviews", "my_location", "compare_places"],
                "forced": None,
                "tool_results": [],
            },
            {
                "offered": ["search_places", "place_details", "my_reviews", "my_location", "compare_places"],
                "forced": None,
                "tool_results": [
                    '{"places": [{"placeId": "cafe-a", "name": "Mây", '
                    '"rating": 4.3, "reviewCount": 12, "categoryId": "cafe", '
                    '"address": null, "area": {"id": "hcm-quan-1", "name": '
                    '"Quận 1"}, "priceLevel": null, "attributes": [], "link": '
                    '"/places/cafe-a"}, {"placeId": "cafe-b", "name": "Lá", '
                    '"rating": 4.3, "reviewCount": 12, "categoryId": "cafe", '
                    '"address": null, "area": {"id": "hcm-quan-1", "name": '
                    '"Quận 1"}, "priceLevel": null, "attributes": [], "link": '
                    '"/places/cafe-b"}, {"placeId": "dinner", "name": '
                    '"dinner", "rating": 4.3, "reviewCount": 12, "categoryId": '
                    '"restaurant-food", "address": null, "area": {"id": '
                    '"hcm-quan-1", "name": "Quận 1"}, "priceLevel": null, '
                    '"attributes": [], "link": "/places/dinner"}, {"placeId": '
                    '"shop", "name": "shop", "rating": 4.3, "reviewCount": 12, '
                    '"categoryId": "fashion-store", "address": null, "area": '
                    '{"id": "hcm-quan-1", "name": "Quận 1"}, "priceLevel": '
                    'null, "attributes": [], "link": "/places/shop"}], '
                    '"reviews": []}'
                ],
            },
        ],
    },
    "location_answer": {
        "events": [
            ("status", {"message": "Đang xem vị trí của bạn..."}),
            (
                "places",
                {
                    "places": [
                        {
                            "placeId": "cafe-a",
                            "name": "Mây",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "cafe",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "distanceMeters": 50,
                            "link": "/places/cafe-a",
                        },
                        {
                            "placeId": "cafe-b",
                            "name": "Lá",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "cafe",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "distanceMeters": 1050,
                            "link": "/places/cafe-b",
                        },
                        {
                            "placeId": "dinner",
                            "name": "dinner",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "restaurant-food",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "distanceMeters": 2150,
                            "link": "/places/dinner",
                        },
                    ]
                },
            ),
            (
                "delta",
                {
                    "text": "Bạn đang ở khoảng khu vực Quận 1, cách [Mây](/places/cafe-a) khoảng 50 "
                    "m. Mình đoán khu vực theo địa điểm gần nhất trong ứng dụng, không phải "
                    "địa chỉ chính xác. Bạn muốn tìm quán quanh đây không?"
                },
            ),
            ("done", {"usage": {"promptTokens": 15, "completionTokens": 5, "totalTokens": 20}}),
        ],
        "model_calls": [
            {
                "offered": ["search_places", "place_details", "my_reviews", "my_location", "compare_places"],
                "forced": ["my_location"],
                "tool_results": [],
            }
        ],
    },
    "location_then_search": {
        "events": [
            ("status", {"message": "Đang xem vị trí của bạn..."}),
            ("status", {"message": "Đang tìm quán..."}),
            (
                "places",
                {
                    "places": [
                        {
                            "placeId": "cafe-a",
                            "name": "Mây",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "cafe",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "distanceMeters": 50,
                            "link": "/places/cafe-a",
                        },
                        {
                            "placeId": "cafe-b",
                            "name": "Lá",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "cafe",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "distanceMeters": 1050,
                            "link": "/places/cafe-b",
                        },
                        {
                            "placeId": "dinner",
                            "name": "dinner",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "restaurant-food",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "distanceMeters": 2150,
                            "link": "/places/dinner",
                        },
                    ]
                },
            ),
            ("delta", {"text": "Thử [Mây](/places/cafe-a)."}),
            ("done", {"usage": {"promptTokens": 55, "completionTokens": 20, "totalTokens": 75}}),
        ],
        "model_calls": [
            {
                "offered": ["search_places", "place_details", "my_reviews", "my_location", "compare_places"],
                "forced": ["search_places"],
                "tool_results": [],
            },
            {
                "offered": ["search_places", "place_details", "my_reviews", "my_location", "compare_places"],
                "forced": None,
                "tool_results": [
                    '{"places": [{"placeId": "cafe-a", "name": "Mây", '
                    '"rating": 4.3, "reviewCount": 12, "categoryId": '
                    '"cafe", "address": null, "area": {"id": "hcm-quan-1", '
                    '"name": "Quận 1"}, "priceLevel": null, "attributes": '
                    '[], "distanceMeters": 50, "link": "/places/cafe-a"}, '
                    '{"placeId": "cafe-b", "name": "Lá", "rating": 4.3, '
                    '"reviewCount": 12, "categoryId": "cafe", "address": '
                    'null, "area": {"id": "hcm-quan-1", "name": "Quận 1"}, '
                    '"priceLevel": null, "attributes": [], '
                    '"distanceMeters": 1050, "link": "/places/cafe-b"}, '
                    '{"placeId": "dinner", "name": "dinner", "rating": '
                    '4.3, "reviewCount": 12, "categoryId": '
                    '"restaurant-food", "address": null, "area": {"id": '
                    '"hcm-quan-1", "name": "Quận 1"}, "priceLevel": null, '
                    '"attributes": [], "distanceMeters": 2150, "link": '
                    '"/places/dinner"}], "reviews": []}'
                ],
            },
            {
                "offered": ["search_places", "place_details", "my_reviews", "my_location", "compare_places"],
                "forced": None,
                "tool_results": [
                    '{"places": [{"placeId": "cafe-a", "name": "Mây", '
                    '"rating": 4.3, "reviewCount": 12, "categoryId": '
                    '"cafe", "address": null, "area": {"id": "hcm-quan-1", '
                    '"name": "Quận 1"}, "priceLevel": null, "attributes": '
                    '[], "distanceMeters": 50, "link": "/places/cafe-a"}, '
                    '{"placeId": "cafe-b", "name": "Lá", "rating": 4.3, '
                    '"reviewCount": 12, "categoryId": "cafe", "address": '
                    'null, "area": {"id": "hcm-quan-1", "name": "Quận 1"}, '
                    '"priceLevel": null, "attributes": [], '
                    '"distanceMeters": 1050, "link": "/places/cafe-b"}, '
                    '{"placeId": "dinner", "name": "dinner", "rating": '
                    '4.3, "reviewCount": 12, "categoryId": '
                    '"restaurant-food", "address": null, "area": {"id": '
                    '"hcm-quan-1", "name": "Quận 1"}, "priceLevel": null, '
                    '"attributes": [], "distanceMeters": 2150, "link": '
                    '"/places/dinner"}], "reviews": []}',
                    '{"places": [{"placeId": "cafe-a", "name": "Mây", '
                    '"rating": 4.3, "reviewCount": 12, "categoryId": '
                    '"cafe", "address": null, "area": {"id": "hcm-quan-1", '
                    '"name": "Quận 1"}, "priceLevel": null, "attributes": '
                    '[], "distanceMeters": 50, "link": "/places/cafe-a"}, '
                    '{"placeId": "cafe-b", "name": "Lá", "rating": 4.3, '
                    '"reviewCount": 12, "categoryId": "cafe", "address": '
                    'null, "area": {"id": "hcm-quan-1", "name": "Quận 1"}, '
                    '"priceLevel": null, "attributes": [], '
                    '"distanceMeters": 1050, "link": "/places/cafe-b"}, '
                    '{"placeId": "dinner", "name": "dinner", "rating": '
                    '4.3, "reviewCount": 12, "categoryId": '
                    '"restaurant-food", "address": null, "area": {"id": '
                    '"hcm-quan-1", "name": "Quận 1"}, "priceLevel": null, '
                    '"attributes": [], "distanceMeters": 2150, "link": '
                    '"/places/dinner"}], "reviews": []}',
                ],
            },
        ],
    },
    "own_reviews_answer": {
        "events": [
            ("status", {"message": "Đang đọc đánh giá của bạn..."}),
            (
                "places",
                {
                    "places": [
                        {
                            "placeId": "cafe-a",
                            "name": "Mây",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": None,
                            "address": None,
                            "area": None,
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/cafe-a",
                        }
                    ]
                },
            ),
            (
                "delta",
                {
                    "text": "Đây là 2 đánh giá gần nhất của bạn:\n"
                    "- [Mây](/places/cafe-a) — bạn chấm 5 sao, 12/12/2026: “Yên tĩnh”\n"
                    "- [Mây](/places/cafe-a) — bạn chấm 2 sao, 10/12/2026: “Yên tĩnh”"
                },
            ),
            ("done", {"usage": {"promptTokens": 15, "completionTokens": 5, "totalTokens": 20}}),
        ],
        "model_calls": [
            {
                "offered": ["search_places", "place_details", "my_reviews", "my_location", "compare_places"],
                "forced": ["my_reviews"],
                "tool_results": [],
            }
        ],
    },
    "own_reviews_summary": {
        "events": [
            ("status", {"message": "Đang đọc đánh giá của bạn..."}),
            (
                "places",
                {
                    "places": [
                        {
                            "placeId": "cafe-a",
                            "name": "Mây",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": None,
                            "address": None,
                            "area": None,
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/cafe-a",
                        }
                    ]
                },
            ),
            ("delta", {"text": "Bạn chấm cao chỗ yên tĩnh.\n\nĐịa điểm: [Mây](/places/cafe-a)"}),
            ("done", {"usage": {"promptTokens": 40, "completionTokens": 15, "totalTokens": 55}}),
        ],
        "model_calls": [
            {
                "offered": ["search_places", "place_details", "my_reviews", "my_location", "compare_places"],
                "forced": ["my_reviews"],
                "tool_results": [],
            },
            {
                "offered": ["search_places", "place_details", "my_reviews", "my_location", "compare_places"],
                "forced": None,
                "tool_results": [
                    '{"totalFound": 2, "ownReviews": [{"placeName": "Mây", '
                    '"link": "/places/cafe-a", "ownScore": 5, "date": '
                    '"2026-12-12", "text": "Yên tĩnh", "attributeLabels": '
                    '["Không gian yên tĩnh"]}, {"placeName": "Mây", "link": '
                    '"/places/cafe-a", "ownScore": 2, "date": "2026-12-10", '
                    '"text": "Yên tĩnh", "attributeLabels": ["Không gian '
                    'yên tĩnh"]}]}'
                ],
            },
        ],
    },
    "location_required": {
        "events": [
            ("status", {"message": "Đang tìm quán..."}),
            ("location_required", {}),
            ("done", {"usage": {"promptTokens": 15, "completionTokens": 5, "totalTokens": 20}}),
        ],
        "model_calls": [
            {
                "offered": ["search_places", "place_details", "my_reviews", "my_location", "compare_places"],
                "forced": ["search_places"],
                "tool_results": [],
            }
        ],
    },
    "location_denied": {
        "events": [
            ("status", {"message": "Đang tìm quán..."}),
            (
                "delta",
                {
                    "text": "Mình chưa lấy được vị trí của bạn từ trình duyệt. Bạn có thể cho mình "
                    "biết tên quận, mình tìm ở đó luôn."
                },
            ),
            ("done", {"usage": {"promptTokens": 15, "completionTokens": 5, "totalTokens": 20}}),
        ],
        "model_calls": [
            {
                "offered": ["search_places", "place_details", "my_reviews", "my_location", "compare_places"],
                "forced": ["search_places"],
                "tool_results": [],
            }
        ],
    },
    "location_denied_twice": {
        "events": [
            ("status", {"message": "Đang tìm quán..."}),
            ("status", {"message": "Đang xem vị trí của bạn..."}),
            (
                "delta",
                {
                    "text": "Mình chưa lấy được vị trí của bạn từ trình duyệt. Bạn có thể cho "
                    "mình biết tên quận, mình tìm ở đó luôn."
                },
            ),
            ("done", {"usage": {"promptTokens": 15, "completionTokens": 5, "totalTokens": 20}}),
        ],
        "model_calls": [
            {
                "offered": ["search_places", "place_details", "my_reviews", "my_location", "compare_places"],
                "forced": ["search_places"],
                "tool_results": [],
            }
        ],
    },
    "invalid_then_repaired": {
        "events": [
            ("status", {"message": "Đang tìm quán..."}),
            ("status", {"message": "Đang tìm quán..."}),
            (
                "places",
                {
                    "places": [
                        {
                            "placeId": "cafe-a",
                            "name": "Mây",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "cafe",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/cafe-a",
                        },
                        {
                            "placeId": "cafe-b",
                            "name": "Lá",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "cafe",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/cafe-b",
                        },
                        {
                            "placeId": "dinner",
                            "name": "dinner",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "restaurant-food",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/dinner",
                        },
                        {
                            "placeId": "shop",
                            "name": "shop",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "fashion-store",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/shop",
                        },
                    ]
                },
            ),
            ("delta", {"text": "Thử [Mây](/places/cafe-a)."}),
            ("done", {"usage": {"promptTokens": 55, "completionTokens": 20, "totalTokens": 75}}),
        ],
        "model_calls": [
            {
                "offered": ["search_places", "place_details", "my_reviews", "my_location", "compare_places"],
                "forced": None,
                "tool_results": [],
            },
            {
                "offered": ["search_places", "place_details", "my_reviews", "my_location", "compare_places"],
                "forced": None,
                "tool_results": [
                    '{"error": "INVALID_TOOL_ARGUMENTS", "field": '
                    '"radiusMeters", "allowed": {"maximum": 50000, '
                    '"minimum": 100, "type": "integer"}}'
                ],
            },
            {
                "offered": ["search_places", "place_details", "my_reviews", "my_location", "compare_places"],
                "forced": None,
                "tool_results": [
                    '{"error": "INVALID_TOOL_ARGUMENTS", "field": '
                    '"radiusMeters", "allowed": {"maximum": 50000, '
                    '"minimum": 100, "type": "integer"}}',
                    '{"places": [{"placeId": "cafe-a", "name": "Mây", '
                    '"rating": 4.3, "reviewCount": 12, "categoryId": '
                    '"cafe", "address": null, "area": {"id": '
                    '"hcm-quan-1", "name": "Quận 1"}, "priceLevel": null, '
                    '"attributes": [], "link": "/places/cafe-a"}, '
                    '{"placeId": "cafe-b", "name": "Lá", "rating": 4.3, '
                    '"reviewCount": 12, "categoryId": "cafe", "address": '
                    'null, "area": {"id": "hcm-quan-1", "name": "Quận '
                    '1"}, "priceLevel": null, "attributes": [], "link": '
                    '"/places/cafe-b"}, {"placeId": "dinner", "name": '
                    '"dinner", "rating": 4.3, "reviewCount": 12, '
                    '"categoryId": "restaurant-food", "address": null, '
                    '"area": {"id": "hcm-quan-1", "name": "Quận 1"}, '
                    '"priceLevel": null, "attributes": [], "link": '
                    '"/places/dinner"}, {"placeId": "shop", "name": '
                    '"shop", "rating": 4.3, "reviewCount": 12, '
                    '"categoryId": "fashion-store", "address": null, '
                    '"area": {"id": "hcm-quan-1", "name": "Quận 1"}, '
                    '"priceLevel": null, "attributes": [], "link": '
                    '"/places/shop"}], "reviews": []}',
                ],
            },
        ],
    },
    "invalid_until_exhausted": {
        "events": [
            ("status", {"message": "Đang tìm quán..."}),
            ("status", {"message": "Đang tìm quán..."}),
            ("status", {"message": "Đang tìm quán..."}),
            ("status", {"message": "Đang tìm quán..."}),
            ("delta", {"text": "Bạn muốn tìm ở đâu?"}),
            ("done", {"usage": {"promptTokens": 70, "completionTokens": 25, "totalTokens": 95}}),
        ],
        "model_calls": [
            {
                "offered": ["search_places", "place_details", "my_reviews", "my_location", "compare_places"],
                "forced": None,
                "tool_results": [],
            },
            {
                "offered": ["search_places", "place_details", "my_reviews", "my_location", "compare_places"],
                "forced": None,
                "tool_results": [
                    '{"error": "INVALID_TOOL_ARGUMENTS", "field": '
                    '"radiusMeters", "allowed": {"maximum": 50000, '
                    '"minimum": 100, "type": "integer"}}',
                    '{"error": "INVALID_TOOL_ARGUMENTS", "field": '
                    '"radiusMeters", "allowed": {"maximum": 50000, '
                    '"minimum": 100, "type": "integer"}}',
                ],
            },
            {
                "offered": ["place_details", "my_reviews", "my_location", "compare_places"],
                "forced": None,
                "tool_results": [
                    '{"error": "INVALID_TOOL_ARGUMENTS", "field": '
                    '"radiusMeters", "allowed": {"maximum": 50000, '
                    '"minimum": 100, "type": "integer"}}',
                    '{"error": "INVALID_TOOL_ARGUMENTS", "field": '
                    '"radiusMeters", "allowed": {"maximum": 50000, '
                    '"minimum": 100, "type": "integer"}}',
                    '{"error": "INVALID_TOOL_ARGUMENTS", "field": '
                    '"radiusMeters", "allowed": {"maximum": 50000, '
                    '"minimum": 100, "type": "integer"}}',
                ],
            },
            {
                "offered": ["place_details", "my_reviews", "my_location", "compare_places"],
                "forced": None,
                "tool_results": [
                    '{"error": "INVALID_TOOL_ARGUMENTS", "field": '
                    '"radiusMeters", "allowed": {"maximum": 50000, '
                    '"minimum": 100, "type": "integer"}}',
                    '{"error": "INVALID_TOOL_ARGUMENTS", "field": '
                    '"radiusMeters", "allowed": {"maximum": 50000, '
                    '"minimum": 100, "type": "integer"}}',
                    '{"error": "INVALID_TOOL_ARGUMENTS", "field": '
                    '"radiusMeters", "allowed": {"maximum": 50000, '
                    '"minimum": 100, "type": "integer"}}',
                    '{"error": "TOOL_ARGUMENT_RETRY_EXHAUSTED"}',
                ],
            },
        ],
    },
    "too_many_calls": {
        "events": [
            ("status", {"message": "Đang tìm quán..."}),
            ("status", {"message": "Đang tìm quán..."}),
            ("status", {"message": "Đang tìm quán..."}),
            ("status", {"message": "Đang tìm quán..."}),
            (
                "places",
                {
                    "places": [
                        {
                            "placeId": "cafe-a",
                            "name": "Mây",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "cafe",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/cafe-a",
                        },
                        {
                            "placeId": "cafe-b",
                            "name": "Lá",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "cafe",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/cafe-b",
                        },
                        {
                            "placeId": "dinner",
                            "name": "dinner",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "restaurant-food",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/dinner",
                        },
                        {
                            "placeId": "shop",
                            "name": "shop",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "fashion-store",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/shop",
                        },
                    ]
                },
            ),
            (
                "places",
                {
                    "places": [
                        {
                            "placeId": "cafe-a",
                            "name": "Mây",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "cafe",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/cafe-a",
                        },
                        {
                            "placeId": "cafe-b",
                            "name": "Lá",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "cafe",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/cafe-b",
                        },
                        {
                            "placeId": "dinner",
                            "name": "dinner",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "restaurant-food",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/dinner",
                        },
                        {
                            "placeId": "shop",
                            "name": "shop",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "fashion-store",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/shop",
                        },
                    ]
                },
            ),
            (
                "places",
                {
                    "places": [
                        {
                            "placeId": "cafe-a",
                            "name": "Mây",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "cafe",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/cafe-a",
                        },
                        {
                            "placeId": "cafe-b",
                            "name": "Lá",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "cafe",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/cafe-b",
                        },
                        {
                            "placeId": "dinner",
                            "name": "dinner",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "restaurant-food",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/dinner",
                        },
                        {
                            "placeId": "shop",
                            "name": "shop",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "fashion-store",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/shop",
                        },
                    ]
                },
            ),
            (
                "places",
                {
                    "places": [
                        {
                            "placeId": "cafe-a",
                            "name": "Mây",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "cafe",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/cafe-a",
                        },
                        {
                            "placeId": "cafe-b",
                            "name": "Lá",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "cafe",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/cafe-b",
                        },
                        {
                            "placeId": "dinner",
                            "name": "dinner",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "restaurant-food",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/dinner",
                        },
                        {
                            "placeId": "shop",
                            "name": "shop",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "fashion-store",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/shop",
                        },
                    ]
                },
            ),
            ("delta", {"text": "Thử [Mây](/places/cafe-a)."}),
            ("done", {"usage": {"promptTokens": 40, "completionTokens": 15, "totalTokens": 55}}),
        ],
        "model_calls": [
            {
                "offered": ["search_places", "place_details", "my_reviews", "my_location", "compare_places"],
                "forced": None,
                "tool_results": [],
            },
            {
                "offered": ["search_places", "place_details", "my_reviews", "my_location", "compare_places"],
                "forced": None,
                "tool_results": [
                    '{"places": [{"placeId": "cafe-a", "name": "Mây", "rating": '
                    '4.3, "reviewCount": 12, "categoryId": "cafe", "address": '
                    'null, "area": {"id": "hcm-quan-1", "name": "Quận 1"}, '
                    '"priceLevel": null, "attributes": [], "link": '
                    '"/places/cafe-a"}, {"placeId": "cafe-b", "name": "Lá", '
                    '"rating": 4.3, "reviewCount": 12, "categoryId": "cafe", '
                    '"address": null, "area": {"id": "hcm-quan-1", "name": "Quận '
                    '1"}, "priceLevel": null, "attributes": [], "link": '
                    '"/places/cafe-b"}, {"placeId": "dinner", "name": "dinner", '
                    '"rating": 4.3, "reviewCount": 12, "categoryId": '
                    '"restaurant-food", "address": null, "area": {"id": '
                    '"hcm-quan-1", "name": "Quận 1"}, "priceLevel": null, '
                    '"attributes": [], "link": "/places/dinner"}, {"placeId": '
                    '"shop", "name": "shop", "rating": 4.3, "reviewCount": 12, '
                    '"categoryId": "fashion-store", "address": null, "area": '
                    '{"id": "hcm-quan-1", "name": "Quận 1"}, "priceLevel": null, '
                    '"attributes": [], "link": "/places/shop"}], "reviews": []}',
                    '{"places": [{"placeId": "cafe-a", "name": "Mây", "rating": '
                    '4.3, "reviewCount": 12, "categoryId": "cafe", "address": '
                    'null, "area": {"id": "hcm-quan-1", "name": "Quận 1"}, '
                    '"priceLevel": null, "attributes": [], "link": '
                    '"/places/cafe-a"}, {"placeId": "cafe-b", "name": "Lá", '
                    '"rating": 4.3, "reviewCount": 12, "categoryId": "cafe", '
                    '"address": null, "area": {"id": "hcm-quan-1", "name": "Quận '
                    '1"}, "priceLevel": null, "attributes": [], "link": '
                    '"/places/cafe-b"}, {"placeId": "dinner", "name": "dinner", '
                    '"rating": 4.3, "reviewCount": 12, "categoryId": '
                    '"restaurant-food", "address": null, "area": {"id": '
                    '"hcm-quan-1", "name": "Quận 1"}, "priceLevel": null, '
                    '"attributes": [], "link": "/places/dinner"}, {"placeId": '
                    '"shop", "name": "shop", "rating": 4.3, "reviewCount": 12, '
                    '"categoryId": "fashion-store", "address": null, "area": '
                    '{"id": "hcm-quan-1", "name": "Quận 1"}, "priceLevel": null, '
                    '"attributes": [], "link": "/places/shop"}], "reviews": []}',
                    '{"places": [{"placeId": "cafe-a", "name": "Mây", "rating": '
                    '4.3, "reviewCount": 12, "categoryId": "cafe", "address": '
                    'null, "area": {"id": "hcm-quan-1", "name": "Quận 1"}, '
                    '"priceLevel": null, "attributes": [], "link": '
                    '"/places/cafe-a"}, {"placeId": "cafe-b", "name": "Lá", '
                    '"rating": 4.3, "reviewCount": 12, "categoryId": "cafe", '
                    '"address": null, "area": {"id": "hcm-quan-1", "name": "Quận '
                    '1"}, "priceLevel": null, "attributes": [], "link": '
                    '"/places/cafe-b"}, {"placeId": "dinner", "name": "dinner", '
                    '"rating": 4.3, "reviewCount": 12, "categoryId": '
                    '"restaurant-food", "address": null, "area": {"id": '
                    '"hcm-quan-1", "name": "Quận 1"}, "priceLevel": null, '
                    '"attributes": [], "link": "/places/dinner"}, {"placeId": '
                    '"shop", "name": "shop", "rating": 4.3, "reviewCount": 12, '
                    '"categoryId": "fashion-store", "address": null, "area": '
                    '{"id": "hcm-quan-1", "name": "Quận 1"}, "priceLevel": null, '
                    '"attributes": [], "link": "/places/shop"}], "reviews": []}',
                    '{"places": [{"placeId": "cafe-a", "name": "Mây", "rating": '
                    '4.3, "reviewCount": 12, "categoryId": "cafe", "address": '
                    'null, "area": {"id": "hcm-quan-1", "name": "Quận 1"}, '
                    '"priceLevel": null, "attributes": [], "link": '
                    '"/places/cafe-a"}, {"placeId": "cafe-b", "name": "Lá", '
                    '"rating": 4.3, "reviewCount": 12, "categoryId": "cafe", '
                    '"address": null, "area": {"id": "hcm-quan-1", "name": "Quận '
                    '1"}, "priceLevel": null, "attributes": [], "link": '
                    '"/places/cafe-b"}, {"placeId": "dinner", "name": "dinner", '
                    '"rating": 4.3, "reviewCount": 12, "categoryId": '
                    '"restaurant-food", "address": null, "area": {"id": '
                    '"hcm-quan-1", "name": "Quận 1"}, "priceLevel": null, '
                    '"attributes": [], "link": "/places/dinner"}, {"placeId": '
                    '"shop", "name": "shop", "rating": 4.3, "reviewCount": 12, '
                    '"categoryId": "fashion-store", "address": null, "area": '
                    '{"id": "hcm-quan-1", "name": "Quận 1"}, "priceLevel": null, '
                    '"attributes": [], "link": "/places/shop"}], "reviews": []}',
                    '{"error": "TOO_MANY_TOOL_CALLS"}',
                ],
            },
        ],
    },
    "access_refusal_retried": {
        "events": [
            ("status", {"message": "Đang xem vị trí của bạn..."}),
            (
                "places",
                {
                    "places": [
                        {
                            "placeId": "cafe-a",
                            "name": "Mây",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "cafe",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "distanceMeters": 50,
                            "link": "/places/cafe-a",
                        },
                        {
                            "placeId": "cafe-b",
                            "name": "Lá",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "cafe",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "distanceMeters": 1050,
                            "link": "/places/cafe-b",
                        },
                        {
                            "placeId": "dinner",
                            "name": "dinner",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "restaurant-food",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "distanceMeters": 2150,
                            "link": "/places/dinner",
                        },
                    ]
                },
            ),
            (
                "delta",
                {
                    "text": "Bạn đang ở khoảng khu vực Quận 1, cách [Mây](/places/cafe-a) "
                    "khoảng 50 m. Mình đoán khu vực theo địa điểm gần nhất trong ứng "
                    "dụng, không phải địa chỉ chính xác. Bạn muốn tìm quán quanh đây "
                    "không?"
                },
            ),
            ("done", {"usage": {"promptTokens": 40, "completionTokens": 15, "totalTokens": 55}}),
        ],
        "model_calls": [
            {
                "offered": ["search_places", "place_details", "my_reviews", "my_location", "compare_places"],
                "forced": ["my_location"],
                "tool_results": [],
            },
            {
                "offered": ["search_places", "place_details", "my_reviews", "my_location", "compare_places"],
                "forced": ["search_places", "place_details", "my_reviews", "my_location", "compare_places"],
                "tool_results": [],
            },
        ],
    },
    "unknown_tool": {
        "events": [
            ("delta", {"text": "Mình chưa rõ ý bạn."}),
            ("done", {"usage": {"promptTokens": 40, "completionTokens": 15, "totalTokens": 55}}),
        ],
        "model_calls": [
            {
                "offered": ["search_places", "place_details", "my_reviews", "my_location", "compare_places"],
                "forced": None,
                "tool_results": [],
            },
            {
                "offered": ["search_places", "place_details", "my_reviews", "my_location", "compare_places"],
                "forced": None,
                "tool_results": ['{"error": "UNKNOWN_TOOL"}'],
            },
        ],
    },
    "budget_between_steps": {
        "events": [
            ("status", {"message": "Đang tìm quán..."}),
            (
                "places",
                {
                    "places": [
                        {
                            "placeId": "cafe-a",
                            "name": "Mây",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "cafe",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/cafe-a",
                        },
                        {
                            "placeId": "cafe-b",
                            "name": "Lá",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "cafe",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/cafe-b",
                        },
                        {
                            "placeId": "dinner",
                            "name": "dinner",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "restaurant-food",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/dinner",
                        },
                        {
                            "placeId": "shop",
                            "name": "shop",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "fashion-store",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/shop",
                        },
                    ]
                },
            ),
            ("error", {"code": "QUOTA_EXCEEDED"}),
        ],
        "model_calls": [
            {
                "offered": ["search_places", "place_details", "my_reviews", "my_location", "compare_places"],
                "forced": None,
                "tool_results": [],
            }
        ],
    },
    "calls_on_the_last_step": {
        "events": [
            ("status", {"message": "Đang tìm quán..."}),
            (
                "places",
                {
                    "places": [
                        {
                            "placeId": "cafe-a",
                            "name": "Mây",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "cafe",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/cafe-a",
                        },
                        {
                            "placeId": "cafe-b",
                            "name": "Lá",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "cafe",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/cafe-b",
                        },
                        {
                            "placeId": "dinner",
                            "name": "dinner",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "restaurant-food",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/dinner",
                        },
                        {
                            "placeId": "shop",
                            "name": "shop",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "fashion-store",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/shop",
                        },
                    ]
                },
            ),
            ("status", {"message": "Đang tìm quán..."}),
            (
                "places",
                {
                    "places": [
                        {
                            "placeId": "cafe-a",
                            "name": "Mây",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "cafe",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/cafe-a",
                        },
                        {
                            "placeId": "cafe-b",
                            "name": "Lá",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "cafe",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/cafe-b",
                        },
                        {
                            "placeId": "dinner",
                            "name": "dinner",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "restaurant-food",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/dinner",
                        },
                        {
                            "placeId": "shop",
                            "name": "shop",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "fashion-store",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/shop",
                        },
                    ]
                },
            ),
            ("status", {"message": "Đang tìm quán..."}),
            (
                "places",
                {
                    "places": [
                        {
                            "placeId": "cafe-a",
                            "name": "Mây",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "cafe",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/cafe-a",
                        },
                        {
                            "placeId": "cafe-b",
                            "name": "Lá",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "cafe",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/cafe-b",
                        },
                        {
                            "placeId": "dinner",
                            "name": "dinner",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "restaurant-food",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/dinner",
                        },
                        {
                            "placeId": "shop",
                            "name": "shop",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "fashion-store",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/shop",
                        },
                    ]
                },
            ),
            ("status", {"message": "Đang tìm quán..."}),
            (
                "places",
                {
                    "places": [
                        {
                            "placeId": "cafe-a",
                            "name": "Mây",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "cafe",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/cafe-a",
                        },
                        {
                            "placeId": "cafe-b",
                            "name": "Lá",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "cafe",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/cafe-b",
                        },
                        {
                            "placeId": "dinner",
                            "name": "dinner",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "restaurant-food",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/dinner",
                        },
                        {
                            "placeId": "shop",
                            "name": "shop",
                            "rating": 4.3,
                            "reviewCount": 12,
                            "categoryId": "fashion-store",
                            "address": None,
                            "area": {"id": "hcm-quan-1", "name": "Quận 1"},
                            "priceLevel": None,
                            "attributes": [],
                            "link": "/places/shop",
                        },
                    ]
                },
            ),
            ("error", {"code": "AI_PROVIDER_ERROR"}),
        ],
        "model_calls": [
            {
                "offered": ["search_places", "place_details", "my_reviews", "my_location", "compare_places"],
                "forced": None,
                "tool_results": [],
            },
            {
                "offered": ["search_places", "place_details", "my_reviews", "my_location", "compare_places"],
                "forced": None,
                "tool_results": [
                    '{"places": [{"placeId": "cafe-a", "name": "Mây", '
                    '"rating": 4.3, "reviewCount": 12, "categoryId": '
                    '"cafe", "address": null, "area": {"id": '
                    '"hcm-quan-1", "name": "Quận 1"}, "priceLevel": '
                    'null, "attributes": [], "link": "/places/cafe-a"}, '
                    '{"placeId": "cafe-b", "name": "Lá", "rating": 4.3, '
                    '"reviewCount": 12, "categoryId": "cafe", "address": '
                    'null, "area": {"id": "hcm-quan-1", "name": "Quận '
                    '1"}, "priceLevel": null, "attributes": [], "link": '
                    '"/places/cafe-b"}, {"placeId": "dinner", "name": '
                    '"dinner", "rating": 4.3, "reviewCount": 12, '
                    '"categoryId": "restaurant-food", "address": null, '
                    '"area": {"id": "hcm-quan-1", "name": "Quận 1"}, '
                    '"priceLevel": null, "attributes": [], "link": '
                    '"/places/dinner"}, {"placeId": "shop", "name": '
                    '"shop", "rating": 4.3, "reviewCount": 12, '
                    '"categoryId": "fashion-store", "address": null, '
                    '"area": {"id": "hcm-quan-1", "name": "Quận 1"}, '
                    '"priceLevel": null, "attributes": [], "link": '
                    '"/places/shop"}], "reviews": []}'
                ],
            },
            {
                "offered": ["search_places", "place_details", "my_reviews", "my_location", "compare_places"],
                "forced": None,
                "tool_results": [
                    '{"places": [{"placeId": "cafe-a", "name": "Mây", '
                    '"rating": 4.3, "reviewCount": 12, "categoryId": '
                    '"cafe", "address": null, "area": {"id": '
                    '"hcm-quan-1", "name": "Quận 1"}, "priceLevel": '
                    'null, "attributes": [], "link": "/places/cafe-a"}, '
                    '{"placeId": "cafe-b", "name": "Lá", "rating": 4.3, '
                    '"reviewCount": 12, "categoryId": "cafe", "address": '
                    'null, "area": {"id": "hcm-quan-1", "name": "Quận '
                    '1"}, "priceLevel": null, "attributes": [], "link": '
                    '"/places/cafe-b"}, {"placeId": "dinner", "name": '
                    '"dinner", "rating": 4.3, "reviewCount": 12, '
                    '"categoryId": "restaurant-food", "address": null, '
                    '"area": {"id": "hcm-quan-1", "name": "Quận 1"}, '
                    '"priceLevel": null, "attributes": [], "link": '
                    '"/places/dinner"}, {"placeId": "shop", "name": '
                    '"shop", "rating": 4.3, "reviewCount": 12, '
                    '"categoryId": "fashion-store", "address": null, '
                    '"area": {"id": "hcm-quan-1", "name": "Quận 1"}, '
                    '"priceLevel": null, "attributes": [], "link": '
                    '"/places/shop"}], "reviews": []}',
                    '{"places": [{"placeId": "cafe-a", "name": "Mây", '
                    '"rating": 4.3, "reviewCount": 12, "categoryId": '
                    '"cafe", "address": null, "area": {"id": '
                    '"hcm-quan-1", "name": "Quận 1"}, "priceLevel": '
                    'null, "attributes": [], "link": "/places/cafe-a"}, '
                    '{"placeId": "cafe-b", "name": "Lá", "rating": 4.3, '
                    '"reviewCount": 12, "categoryId": "cafe", "address": '
                    'null, "area": {"id": "hcm-quan-1", "name": "Quận '
                    '1"}, "priceLevel": null, "attributes": [], "link": '
                    '"/places/cafe-b"}, {"placeId": "dinner", "name": '
                    '"dinner", "rating": 4.3, "reviewCount": 12, '
                    '"categoryId": "restaurant-food", "address": null, '
                    '"area": {"id": "hcm-quan-1", "name": "Quận 1"}, '
                    '"priceLevel": null, "attributes": [], "link": '
                    '"/places/dinner"}, {"placeId": "shop", "name": '
                    '"shop", "rating": 4.3, "reviewCount": 12, '
                    '"categoryId": "fashion-store", "address": null, '
                    '"area": {"id": "hcm-quan-1", "name": "Quận 1"}, '
                    '"priceLevel": null, "attributes": [], "link": '
                    '"/places/shop"}], "reviews": []}',
                ],
            },
            {
                "offered": ["search_places", "place_details", "my_reviews", "my_location", "compare_places"],
                "forced": None,
                "tool_results": [
                    '{"places": [{"placeId": "cafe-a", "name": "Mây", '
                    '"rating": 4.3, "reviewCount": 12, "categoryId": '
                    '"cafe", "address": null, "area": {"id": '
                    '"hcm-quan-1", "name": "Quận 1"}, "priceLevel": '
                    'null, "attributes": [], "link": "/places/cafe-a"}, '
                    '{"placeId": "cafe-b", "name": "Lá", "rating": 4.3, '
                    '"reviewCount": 12, "categoryId": "cafe", "address": '
                    'null, "area": {"id": "hcm-quan-1", "name": "Quận '
                    '1"}, "priceLevel": null, "attributes": [], "link": '
                    '"/places/cafe-b"}, {"placeId": "dinner", "name": '
                    '"dinner", "rating": 4.3, "reviewCount": 12, '
                    '"categoryId": "restaurant-food", "address": null, '
                    '"area": {"id": "hcm-quan-1", "name": "Quận 1"}, '
                    '"priceLevel": null, "attributes": [], "link": '
                    '"/places/dinner"}, {"placeId": "shop", "name": '
                    '"shop", "rating": 4.3, "reviewCount": 12, '
                    '"categoryId": "fashion-store", "address": null, '
                    '"area": {"id": "hcm-quan-1", "name": "Quận 1"}, '
                    '"priceLevel": null, "attributes": [], "link": '
                    '"/places/shop"}], "reviews": []}',
                    '{"places": [{"placeId": "cafe-a", "name": "Mây", '
                    '"rating": 4.3, "reviewCount": 12, "categoryId": '
                    '"cafe", "address": null, "area": {"id": '
                    '"hcm-quan-1", "name": "Quận 1"}, "priceLevel": '
                    'null, "attributes": [], "link": "/places/cafe-a"}, '
                    '{"placeId": "cafe-b", "name": "Lá", "rating": 4.3, '
                    '"reviewCount": 12, "categoryId": "cafe", "address": '
                    'null, "area": {"id": "hcm-quan-1", "name": "Quận '
                    '1"}, "priceLevel": null, "attributes": [], "link": '
                    '"/places/cafe-b"}, {"placeId": "dinner", "name": '
                    '"dinner", "rating": 4.3, "reviewCount": 12, '
                    '"categoryId": "restaurant-food", "address": null, '
                    '"area": {"id": "hcm-quan-1", "name": "Quận 1"}, '
                    '"priceLevel": null, "attributes": [], "link": '
                    '"/places/dinner"}, {"placeId": "shop", "name": '
                    '"shop", "rating": 4.3, "reviewCount": 12, '
                    '"categoryId": "fashion-store", "address": null, '
                    '"area": {"id": "hcm-quan-1", "name": "Quận 1"}, '
                    '"priceLevel": null, "attributes": [], "link": '
                    '"/places/shop"}], "reviews": []}',
                    '{"places": [{"placeId": "cafe-a", "name": "Mây", '
                    '"rating": 4.3, "reviewCount": 12, "categoryId": '
                    '"cafe", "address": null, "area": {"id": '
                    '"hcm-quan-1", "name": "Quận 1"}, "priceLevel": '
                    'null, "attributes": [], "link": "/places/cafe-a"}, '
                    '{"placeId": "cafe-b", "name": "Lá", "rating": 4.3, '
                    '"reviewCount": 12, "categoryId": "cafe", "address": '
                    'null, "area": {"id": "hcm-quan-1", "name": "Quận '
                    '1"}, "priceLevel": null, "attributes": [], "link": '
                    '"/places/cafe-b"}, {"placeId": "dinner", "name": '
                    '"dinner", "rating": 4.3, "reviewCount": 12, '
                    '"categoryId": "restaurant-food", "address": null, '
                    '"area": {"id": "hcm-quan-1", "name": "Quận 1"}, '
                    '"priceLevel": null, "attributes": [], "link": '
                    '"/places/dinner"}, {"placeId": "shop", "name": '
                    '"shop", "rating": 4.3, "reviewCount": 12, '
                    '"categoryId": "fashion-store", "address": null, '
                    '"area": {"id": "hcm-quan-1", "name": "Quận 1"}, '
                    '"priceLevel": null, "attributes": [], "link": '
                    '"/places/shop"}], "reviews": []}',
                ],
            },
            {
                "offered": [],
                "forced": None,
                "tool_results": [
                    '{"places": [{"placeId": "cafe-a", "name": "Mây", '
                    '"rating": 4.3, "reviewCount": 12, "categoryId": '
                    '"cafe", "address": null, "area": {"id": '
                    '"hcm-quan-1", "name": "Quận 1"}, "priceLevel": '
                    'null, "attributes": [], "link": "/places/cafe-a"}, '
                    '{"placeId": "cafe-b", "name": "Lá", "rating": 4.3, '
                    '"reviewCount": 12, "categoryId": "cafe", "address": '
                    'null, "area": {"id": "hcm-quan-1", "name": "Quận '
                    '1"}, "priceLevel": null, "attributes": [], "link": '
                    '"/places/cafe-b"}, {"placeId": "dinner", "name": '
                    '"dinner", "rating": 4.3, "reviewCount": 12, '
                    '"categoryId": "restaurant-food", "address": null, '
                    '"area": {"id": "hcm-quan-1", "name": "Quận 1"}, '
                    '"priceLevel": null, "attributes": [], "link": '
                    '"/places/dinner"}, {"placeId": "shop", "name": '
                    '"shop", "rating": 4.3, "reviewCount": 12, '
                    '"categoryId": "fashion-store", "address": null, '
                    '"area": {"id": "hcm-quan-1", "name": "Quận 1"}, '
                    '"priceLevel": null, "attributes": [], "link": '
                    '"/places/shop"}], "reviews": []}',
                    '{"places": [{"placeId": "cafe-a", "name": "Mây", '
                    '"rating": 4.3, "reviewCount": 12, "categoryId": '
                    '"cafe", "address": null, "area": {"id": '
                    '"hcm-quan-1", "name": "Quận 1"}, "priceLevel": '
                    'null, "attributes": [], "link": "/places/cafe-a"}, '
                    '{"placeId": "cafe-b", "name": "Lá", "rating": 4.3, '
                    '"reviewCount": 12, "categoryId": "cafe", "address": '
                    'null, "area": {"id": "hcm-quan-1", "name": "Quận '
                    '1"}, "priceLevel": null, "attributes": [], "link": '
                    '"/places/cafe-b"}, {"placeId": "dinner", "name": '
                    '"dinner", "rating": 4.3, "reviewCount": 12, '
                    '"categoryId": "restaurant-food", "address": null, '
                    '"area": {"id": "hcm-quan-1", "name": "Quận 1"}, '
                    '"priceLevel": null, "attributes": [], "link": '
                    '"/places/dinner"}, {"placeId": "shop", "name": '
                    '"shop", "rating": 4.3, "reviewCount": 12, '
                    '"categoryId": "fashion-store", "address": null, '
                    '"area": {"id": "hcm-quan-1", "name": "Quận 1"}, '
                    '"priceLevel": null, "attributes": [], "link": '
                    '"/places/shop"}], "reviews": []}',
                    '{"places": [{"placeId": "cafe-a", "name": "Mây", '
                    '"rating": 4.3, "reviewCount": 12, "categoryId": '
                    '"cafe", "address": null, "area": {"id": '
                    '"hcm-quan-1", "name": "Quận 1"}, "priceLevel": '
                    'null, "attributes": [], "link": "/places/cafe-a"}, '
                    '{"placeId": "cafe-b", "name": "Lá", "rating": 4.3, '
                    '"reviewCount": 12, "categoryId": "cafe", "address": '
                    'null, "area": {"id": "hcm-quan-1", "name": "Quận '
                    '1"}, "priceLevel": null, "attributes": [], "link": '
                    '"/places/cafe-b"}, {"placeId": "dinner", "name": '
                    '"dinner", "rating": 4.3, "reviewCount": 12, '
                    '"categoryId": "restaurant-food", "address": null, '
                    '"area": {"id": "hcm-quan-1", "name": "Quận 1"}, '
                    '"priceLevel": null, "attributes": [], "link": '
                    '"/places/dinner"}, {"placeId": "shop", "name": '
                    '"shop", "rating": 4.3, "reviewCount": 12, '
                    '"categoryId": "fashion-store", "address": null, '
                    '"area": {"id": "hcm-quan-1", "name": "Quận 1"}, '
                    '"priceLevel": null, "attributes": [], "link": '
                    '"/places/shop"}], "reviews": []}',
                    '{"places": [{"placeId": "cafe-a", "name": "Mây", '
                    '"rating": 4.3, "reviewCount": 12, "categoryId": '
                    '"cafe", "address": null, "area": {"id": '
                    '"hcm-quan-1", "name": "Quận 1"}, "priceLevel": '
                    'null, "attributes": [], "link": "/places/cafe-a"}, '
                    '{"placeId": "cafe-b", "name": "Lá", "rating": 4.3, '
                    '"reviewCount": 12, "categoryId": "cafe", "address": '
                    'null, "area": {"id": "hcm-quan-1", "name": "Quận '
                    '1"}, "priceLevel": null, "attributes": [], "link": '
                    '"/places/cafe-b"}, {"placeId": "dinner", "name": '
                    '"dinner", "rating": 4.3, "reviewCount": 12, '
                    '"categoryId": "restaurant-food", "address": null, '
                    '"area": {"id": "hcm-quan-1", "name": "Quận 1"}, '
                    '"priceLevel": null, "attributes": [], "link": '
                    '"/places/dinner"}, {"placeId": "shop", "name": '
                    '"shop", "rating": 4.3, "reviewCount": 12, '
                    '"categoryId": "fashion-store", "address": null, '
                    '"area": {"id": "hcm-quan-1", "name": "Quận 1"}, '
                    '"priceLevel": null, "attributes": [], "link": '
                    '"/places/shop"}], "reviews": []}',
                ],
            },
        ],
    },
}


@pytest.mark.parametrize("name", SCENARIOS)
def test_turn(app_client, name):
    assert record(app_client, name) == EXPECTED[name]
