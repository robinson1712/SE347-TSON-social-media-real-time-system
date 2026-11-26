"""PB-24 (Issue #72): Browser connected tests for Place Advantages & Disadvantages UI.

Verifies AC1 (single effective answer per author per attribute, deleted reviews excluded),
AC2 (strict > 50% threshold: [5,4,2,3] hidden, +5 -> 60% Advantage, [1,2,2,4] -> 75% Disadvantage,
displaying n and averageScore), AC3/AC4 (default 5 Advantages + 2 Disadvantages with + expand
button and hasMore=true -> clicking + loads expanded=true with 7 Advantages + 3 Disadvantages,
0 unclassified attributes, no neutral group), guest access without GPS, and error resilience.
"""
import json

from test_connected_places import MAPS_DOUBLE, navigate
from test_connected_posts import control
from test_next import click, poll


def seed_reviews(place_id, attribute_id, scores, *, prefix="author"):
    for idx, score in enumerate(scores):
        control("/__test/seed-place-review", {
            "id": f"pb24-{place_id}-{attribute_id}-{prefix}-{idx}",
            "authorId": f"{prefix}-{idx + 1}",
            "placeId": place_id,
            "content": f"Đánh giá {attribute_id} #{idx + 1}",
            "authorScore": score,
            "publishStatus": "PUBLISHED",
            "publishedAt": f"2026-11-{idx + 1:02d}T10:00:00Z",
            "attributes": [{"attributeId": attribute_id, "score": score}],
        })


async def run(browser):
    await browser.send("Page.addScriptToEvaluateOnNewDocument", {"source": MAPS_DOUBLE})

    # --- AC1 & AC2: 50% threshold hidden -> adding 5 reaches 60% Advantage; [1,2,2,4] -> 75% Disadvantage ---
    control("/__test/seed-place", {
        "id": "place-pb24-threshold",
        "name": "Cà Phê Kiểm Chứng Ngưỡng PB-24",
        "primaryCategoryId": "cafe",
        "location": {"address": "268 Lý Thường Kiệt, Q10", "latitude": 10.7735, "longitude": 106.659},
    })
    # [5, 4, 2, 3] => 2/4 = 50% positive => unclassified, must be hidden!
    seed_reviews("place-pb24-threshold", "drink-quality", [5, 4, 2, 3], prefix="pos")
    # Older review by pos-1 (score 5) and DELETED review by pos-99 (score 5) must NOT push it over 50%.
    control("/__test/seed-place-review", {
        "id": "pb24-older-same-author",
        "authorId": "pos-1",
        "placeId": "place-pb24-threshold",
        "publishStatus": "PUBLISHED",
        "publishedAt": "2026-09-01T08:00:00Z",
        "attributes": [{"attributeId": "drink-quality", "score": 5}],
    })
    control("/__test/seed-place-review", {
        "id": "pb24-deleted-review",
        "authorId": "pos-99",
        "placeId": "place-pb24-threshold",
        "publishStatus": "DELETED",
        "publishedAt": "2026-11-20T08:00:00Z",
        "attributes": [{"attributeId": "drink-quality", "score": 5}],
    })

    await navigate(browser, "/places/place-pb24-threshold", "#place-attributes-empty")
    assert await browser.evaluate(
        "document.querySelectorAll('#place-attributes [data-attribute-id]').length === 0"
        " && !document.querySelector('#place-attributes-expand')"
        " && !document.querySelector('#place-attributes').textContent.includes('Chất lượng đồ uống')"
        " && window.pb13GpsReads === 0"
    ), "AC1/AC2: 50% attribute with duplicate-author and deleted reviews must remain hidden"
    print("PASS PB-24 AC1/AC2 (50% boundary): [5,4,2,3] + duplicate author + deleted review stays unclassified & hidden", flush=True)

    # Add 5th author with score 5 -> [5,4,2,3,5] => 60% Advantage (n=5, avg=3.8)
    # Add [1,2,2,4] on quiet-space => 75% Disadvantage (n=4, avg=2.25)
    # Add an older published review by neg-1 with quiet-space=5 that must be overridden by newer neg-1 score=1
    control("/__test/seed-place-review", {
        "id": "pb24-pos-5",
        "authorId": "pos-5",
        "placeId": "place-pb24-threshold",
        "publishStatus": "PUBLISHED",
        "publishedAt": "2026-11-15T10:00:00Z",
        "attributes": [{"attributeId": "drink-quality", "score": 5}],
    })
    control("/__test/seed-place-review", {
        "id": "pb24-neg-1-older",
        "authorId": "neg-1",
        "placeId": "place-pb24-threshold",
        "publishStatus": "PUBLISHED",
        "publishedAt": "2026-08-01T10:00:00Z",
        "attributes": [{"attributeId": "quiet-space", "score": 5}],
    })
    seed_reviews("place-pb24-threshold", "quiet-space", [1, 2, 2, 4], prefix="neg")

    await navigate(browser, "/places/place-pb24-threshold", '#place-advantages [data-attribute-id="drink-quality"]')
    await poll(
        browser,
        "document.querySelector('#place-advantages [data-attribute-id=\"drink-quality\"]')?.dataset.respondents === '5'"
        " && document.querySelector('#place-advantages [data-attribute-id=\"drink-quality\"]')?.dataset.averageScore === '3.8'"
        " && document.querySelector('#place-disadvantages [data-attribute-id=\"quiet-space\"]')?.dataset.respondents === '4'"
        " && document.querySelector('#place-disadvantages [data-attribute-id=\"quiet-space\"]')?.dataset.averageScore === '2.25'",
        "AC2 Advantage (60%, n=5, avg=3.8) and Disadvantage (75%, n=4, avg=2.25) rendered",
        20,
    )
    assert await browser.evaluate(
        "document.querySelector('#place-advantages [data-attribute-id=\"drink-quality\"]').textContent.includes('Chất lượng đồ uống')"
        " && document.querySelector('#place-advantages [data-attribute-id=\"drink-quality\"]').textContent.includes('3,8/5')"
        " && document.querySelector('#place-advantages [data-attribute-id=\"drink-quality\"]').textContent.includes('5 người phản hồi')"
        " && document.querySelector('#place-advantages [data-attribute-id=\"drink-quality\"]').textContent.includes('60% tích cực')"
        " && document.querySelector('#place-disadvantages [data-attribute-id=\"quiet-space\"]').textContent.includes('Không gian yên tĩnh')"
        " && document.querySelector('#place-disadvantages [data-attribute-id=\"quiet-space\"]').textContent.includes('2,25/5')"
        " && document.querySelector('#place-disadvantages [data-attribute-id=\"quiet-space\"]').textContent.includes('4 người phản hồi')"
        " && document.querySelector('#place-disadvantages [data-attribute-id=\"quiet-space\"]').textContent.includes('75% tiêu cực')"
        " && !document.querySelector('#place-attributes-expand')"
    ), "AC2 rendered labels, averageScore, respondents and ratios must match"
    print("PASS PB-24 AC1/AC2: 60% Advantage (n=5, 3,8/5) and 75% Disadvantage (n=4, 2,25/5) rendered accurately", flush=True)

    # --- AC3 & AC4: 7 Advantages + 3 Disadvantages + 2 Unclassified => default 5+2 with + button -> expand to 7+3 ---
    control("/__test/seed-place", {
        "id": "place-pb24-many",
        "name": "Tổ Hợp 12 Thuộc Tính PB-24",
        "primaryCategoryId": "cafe",
        "secondaryCategoryIds": ["restaurant-food", "fashion-store"],
        "location": {"address": "88 Nguyễn Huệ, Q1", "latitude": 10.7745, "longitude": 106.703},
        "attributeNames": {"parking-convenience": "Chỗ gửi xe thuận tiện"},
    })
    # 7 Advantages
    seed_reviews("place-pb24-many", "drink-quality", [5, 5, 5, 5, 4, 4], prefix="a1")         # +6/6
    seed_reviews("place-pb24-many", "food-quality", [5, 5, 5, 4, 4], prefix="a2")             # +5/5
    seed_reviews("place-pb24-many", "service-quality", [5, 5, 4, 4, 4, 2], prefix="a3")       # +5/6
    seed_reviews("place-pb24-many", "comfortable-space", [5, 5, 4, 4, 3], prefix="a4")        # +4/5
    seed_reviews("place-pb24-many", "hygiene", [5, 4, 4, 2], prefix="a5")                     # +3/4
    seed_reviews("place-pb24-many", "style-variety", [5, 4, 4, 3, 2], prefix="a6")            # +3/5
    seed_reviews("place-pb24-many", "value-for-money", [5, 4, 3], prefix="a7")                # +2/3
    # 3 Disadvantages
    seed_reviews("place-pb24-many", "quiet-space", [1, 1, 2, 2, 4], prefix="d1")              # -4/5
    seed_reviews("place-pb24-many", "fitting-room-experience", [1, 2, 2, 4], prefix="d2")     # -3/4
    seed_reviews("place-pb24-many", "study-work-friendly", [1, 2, 4], prefix="d3")            # -2/3
    # 2 Unclassified
    seed_reviews("place-pb24-many", "staff-attitude", [5, 4, 2, 3], prefix="u1")              # 50%
    seed_reviews("place-pb24-many", "parking-convenience", [3, 3, 4, 2], prefix="u2")         # 25%/25%

    await navigate(browser, "/places/place-pb24-many", "#place-attributes-expand")
    expected_default_adv = "drink-quality,food-quality,service-quality,comfortable-space,hygiene"
    expected_default_dis = "quiet-space,fitting-room-experience"
    await poll(
        browser,
        f"[...document.querySelectorAll('#place-advantages [data-attribute-id]')].map(e => e.dataset.attributeId).join() === {json.dumps(expected_default_adv)}"
        f" && [...document.querySelectorAll('#place-disadvantages [data-attribute-id]')].map(e => e.dataset.attributeId).join() === {json.dumps(expected_default_dis)}"
        " && document.querySelector('#place-attributes-expand')?.textContent.includes('+')",
        "AC4 default view shows top 5 advantages, top 2 disadvantages and + button",
        20,
    )
    # Confirm the API call used expanded=false as guest
    attr_reqs_before = [
        r for r in control("/__test/state")["requests"]
        if r["path"] == "/api/places/place-pb24-many/attributes"
    ]
    assert len(attr_reqs_before) == 1 and attr_reqs_before[0]["query"].get("expanded") == "false" and attr_reqs_before[0]["viewer"] == "guest", attr_reqs_before
    print("PASS PB-24 AC4: default view renders 5 ranked advantages + 2 disadvantages with + button (expanded=false, guest)", flush=True)

    # Click + button -> expanded=true -> renders all 7 advantages + 3 disadvantages, 0 unclassified, no neutral group
    await click(browser, "#place-attributes-expand")
    expected_all_adv = "drink-quality,food-quality,service-quality,comfortable-space,hygiene,style-variety,value-for-money"
    expected_all_dis = "quiet-space,fitting-room-experience,study-work-friendly"
    await poll(
        browser,
        "document.querySelector('#place-attributes')?.dataset.expanded === 'true'"
        f" && [...document.querySelectorAll('#place-advantages [data-attribute-id]')].map(e => e.dataset.attributeId).join() === {json.dumps(expected_all_adv)}"
        f" && [...document.querySelectorAll('#place-disadvantages [data-attribute-id]')].map(e => e.dataset.attributeId).join() === {json.dumps(expected_all_dis)}"
        " && !document.querySelector('#place-attributes-expand')"
        " && Boolean(document.querySelector('#place-attributes-collapse'))",
        "AC3 expanded view shows all 7 advantages + 3 disadvantages and hides + button",
        20,
    )
    assert await browser.evaluate(
        "document.querySelectorAll('#place-attributes [data-attribute-group]').length === 12"  # 2 group containers + 7 adv + 3 dis
        " && !document.querySelector('#place-attributes [data-attribute-id=\"staff-attitude\"]')"
        " && !document.querySelector('#place-attributes [data-attribute-id=\"parking-convenience\"]')"
        " && !document.querySelector('#place-attributes').textContent.includes('Thái độ nhân viên')"
        " && !document.querySelector('#place-attributes').textContent.includes('Chỗ gửi xe thuận tiện')"
        " && !document.querySelector('#place-attributes').textContent.toLowerCase().includes('trung tính')"
    ), "AC3: 2 unclassified attributes must remain hidden and no neutral group may appear"
    attr_reqs_after = [
        r for r in control("/__test/state")["requests"]
        if r["path"] == "/api/places/place-pb24-many/attributes"
    ]
    assert len(attr_reqs_after) == 2 and attr_reqs_after[1]["query"].get("expanded") == "true", attr_reqs_after
    print("PASS PB-24 AC3: clicking + loads expanded=true with 7 Advantages + 3 Disadvantages, 0 unclassified, no neutral group", flush=True)

    # Collapse smoothly back to 5 + 2
    await click(browser, "#place-attributes-collapse")
    await poll(
        browser,
        "document.querySelector('#place-attributes')?.dataset.expanded === 'false'"
        " && document.querySelectorAll('#place-advantages [data-attribute-id]').length === 5"
        " && document.querySelectorAll('#place-disadvantages [data-attribute-id]').length === 2"
        " && Boolean(document.querySelector('#place-attributes-expand'))",
        "collapse restores 5+2 and + button",
        20,
    )
    print("PASS PB-24 collapse toggle returns cleanly to 5+2 view", flush=True)

    # --- Resilience: transient attributes API failure preserves Place name, address, map, rating & reviews and recovers on retry ---
    control("/__test/fail-next", {
        "path": "/api/places/place-pb24-many/attributes",
        "method": "GET",
        "status": 503,
        "message": "Dịch vụ thuộc tính tạm bận",
    })
    await navigate(browser, "/places/place-pb24-many", "#place-attributes-error")
    await poll(
        browser,
        "document.querySelector('#place-name')?.textContent === 'Tổ Hợp 12 Thuộc Tính PB-24'"
        " && document.querySelector('#place-address')?.textContent.includes('88 Nguyễn Huệ')"
        " && document.querySelector('#place-rating')?.textContent.includes('/5')"
        " && Boolean(document.querySelector('#place-directions'))"
        " && document.querySelectorAll('#place-reviews li').length > 0"
        " && Boolean(document.querySelector('#place-attributes-retry'))",
        "attributes error preserves core Place detail and exposes retry",
        20,
    )
    await click(browser, "#place-attributes-retry")
    await poll(
        browser,
        "document.querySelectorAll('#place-advantages [data-attribute-id]').length === 5"
        " && document.querySelectorAll('#place-disadvantages [data-attribute-id]').length === 2"
        " && !document.querySelector('#place-attributes-error')",
        "retry recovers Place attributes cleanly",
        20,
    )
    print("PASS PB-24 resilience: attributes API error preserves Place content and recovers on retry", flush=True)
