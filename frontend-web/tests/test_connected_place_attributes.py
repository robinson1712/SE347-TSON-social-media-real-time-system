"""Connected Chrome E2E suite for SE214-34 (GitHub Issue #79): Place Pros/Cons Summary UI (AT-27/28/29)."""
import json
import os
import urllib.error
import urllib.request

from run_connected import control
from test_connected_places import FAKE_PLACE_MAPS_SCRIPT, GEO_COUNTER_SCRIPT
from test_connected_screens import navigate
from test_next import BASE_URL, check, click, input_text, poll, viewport

FIXTURE = os.environ.get("FIXTURE_URL", "http://127.0.0.1:3399")
USER1_TOKEN = "access-user-1"
USER2_TOKEN = "access-user-2"
USER3_TOKEN = "access-user-3"
USER4_TOKEN = "access-user-4"


def req(path, body=None, method="POST", token=None, idempotency_key=None):
    payload = None if body is None else json.dumps(body).encode()
    headers = {"Content-Type": "application/json", **({"Authorization": f"Bearer {token}"} if token else {})}
    if idempotency_key:
        headers["Idempotency-Key"] = idempotency_key
    request_obj = urllib.request.Request(FIXTURE + path, data=payload, headers=headers, method=method)
    try:
        with urllib.request.urlopen(request_obj, timeout=10) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as error:
        return error.code, json.load(error)


def seed_place(place):
    status, _ = req("/__test/seed-place", {"place": place})
    assert status == 200, (place["id"], status)


def post_review(place_id, token, attributes, key, score=4):
    status, envelope = req(
        "/api/posts",
        {
            "postType": "REVIEW",
            "visibility": "PUBLIC",
            "placeId": place_id,
            "content": f"Đánh giá {key}",
            "review": {"authorScore": score, "attributes": attributes},
        },
        token=token,
        idempotency_key=key,
    )
    assert status == 201, (status, envelope)
    return envelope["data"]["postId"]


async def login(browser, email):
    await browser.evaluate("if (location.origin && location.origin.startsWith('http')) sessionStorage.clear()")
    await navigate(browser, "/login", "#login-email")
    await input_text(browser, "#login-email", email)
    await input_text(browser, "#login-password", "Passw0rd!test")
    await click(browser, ".login-submit")
    await poll(browser, "location.pathname === '/' && document.querySelector('#composerToggle')", f"login {email}", timeout=30)


async def assert_no_overflow(browser, label):
    overflow = await browser.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
    assert overflow <= 1, f"horizontal overflow on {label}: {overflow}px"


async def run(browser):
    # 1. Guest AT-27 / AT-28 / AT-29 + AT-46 on multi-category place (7 Pros, 3 Cons, 2 exact-50% unclassified)
    seed_place({
        "id": "place-attr-multi",
        "name": "Tổ hợp Cà phê & Thời trang",
        "primaryCategoryId": "cafe",
        "secondaryCategoryIds": ["restaurant-food", "fashion-store"],
        "businessStatus": "ACTIVE",
        "recordStatus": "ACTIVE",
        "location": {"address": "227 Nguyễn Văn Cừ, Q.5", "latitude": 10.7735, "longitude": 106.659},
    })
    post_review(
        "place-attr-multi",
        USER1_TOKEN,
        [
            {"attributeId": "drink-quality", "score": 5},
            {"attributeId": "quiet-space", "score": 5},
            {"attributeId": "study-work-friendly", "score": 5},
            {"attributeId": "service-quality", "score": 4},
            {"attributeId": "food-quality", "score": 5},
            {"attributeId": "hygiene", "score": 4},
            {"attributeId": "comfortable-space", "score": 4},
            {"attributeId": "staff-attitude", "score": 1},
            {"attributeId": "style-variety", "score": 2},
            {"attributeId": "value-for-money", "score": 2},
            {"attributeId": "fitting-room", "score": 5},
            {"attributeId": "fashion-staff-attitude", "score": 5},
        ],
        "attr-multi-u1",
    )
    post_review(
        "place-attr-multi",
        USER2_TOKEN,
        [
            {"attributeId": "drink-quality", "score": 5},
            {"attributeId": "quiet-space", "score": 5},
            {"attributeId": "study-work-friendly", "score": 4},
            {"attributeId": "service-quality", "score": 4},
            {"attributeId": "food-quality", "score": 5},
            {"attributeId": "hygiene", "score": 4},
            {"attributeId": "comfortable-space", "score": 4},
            {"attributeId": "staff-attitude", "score": 1},
            {"attributeId": "style-variety", "score": 2},
            {"attributeId": "value-for-money", "score": 2},
            {"attributeId": "fitting-room", "score": 4},
            {"attributeId": "fashion-staff-attitude", "score": 4},
        ],
        "attr-multi-u2",
    )
    post_review(
        "place-attr-multi",
        USER3_TOKEN,
        [
            {"attributeId": "drink-quality", "score": 5},
            {"attributeId": "quiet-space", "score": 5},
            {"attributeId": "staff-attitude", "score": 1},
            {"attributeId": "fitting-room", "score": 2},
            {"attributeId": "fashion-staff-attitude", "score": 2},
        ],
        "attr-multi-u3",
    )
    post_review(
        "place-attr-multi",
        USER4_TOKEN,
        [
            {"attributeId": "fitting-room", "score": 3},
            {"attributeId": "fashion-staff-attitude", "score": 3},
        ],
        "attr-multi-u4",
    )

    await browser.send(
        "Page.addScriptToEvaluateOnNewDocument",
        {"source": GEO_COUNTER_SCRIPT + "\n" + FAKE_PLACE_MAPS_SCRIPT},
    )
    await navigate(browser, "/places/place-attr-multi", '[data-testid="place-pros-group"]')
    await check(browser, "location.pathname === '/places/place-attr-multi' && window.__geoCalls === 0", "AT-46 guest stays on place with zero geolocation")
    await check(
        browser,
        """(() => {
          const pros = document.querySelectorAll('[data-testid="place-pros-group"] [data-attribute-group="pro"]');
          const cons = document.querySelectorAll('[data-testid="place-cons-group"] [data-attribute-group="con"]');
          const text = document.querySelector('[data-testid="place-attributes-summary"]')?.textContent || '';
          return pros.length === 5 && cons.length === 2
            && text.includes('5.0/5')
            && text.includes('3 người phản hồi')
            && !document.querySelector('[data-testid="place-attributes-summary"] [data-attribute-id="fitting-room"]')
            && !document.querySelector('[data-testid="place-attributes-summary"] [data-attribute-id="fashion-staff-attitude"]');
        })()""",
        "AT-27/29 default collapsed view renders max 5 Pros / 2 Cons and excludes exact-50% attributes",
    )

    state_before_expand = control("/__test/state")
    guest_attr_reqs = [r for r in state_before_expand["requests"] if r["path"] == "/api/places/place-attr-multi/attributes"]
    assert guest_attr_reqs and all(r.get("actor") is None for r in guest_attr_reqs), guest_attr_reqs

    await click(browser, '[data-testid="place-attributes-expand-btn"]')
    await poll(
        browser,
        "document.querySelectorAll('[data-attribute-group=\"pro\"]').length === 7 && document.querySelectorAll('[data-attribute-group=\"con\"]').length === 3",
        "AT-28 expanded view renders all 7 Pros and 3 Cons",
        timeout=15,
    )
    await check(
        browser,
        """(() => {
          const summary = document.querySelector('[data-testid="place-attributes-summary"]');
          const groups = summary ? summary.querySelectorAll('[data-testid="place-pros-group"], [data-testid="place-cons-group"]') : [];
          const items = summary ? [...summary.querySelectorAll('[data-testid="place-attribute-item"]')] : [];
          return groups.length === 2
            && items.length === 10
            && items.every(el => ['pro', 'con'].includes(el.getAttribute('data-attribute-group')))
            && !summary?.querySelector('[data-attribute-id="fitting-room"]')
            && !summary?.querySelector('[data-attribute-id="fashion-staff-attitude"]')
            && document.querySelector('[data-testid="place-attributes-expand-btn"]')?.getAttribute('aria-expanded') === 'true';
        })()""",
        "AT-28 expanded view uses strictly 2 groups and excludes unclassified attributes",
    )
    state_after_expand = control("/__test/state")
    assert any(
        r["path"] == "/api/places/place-attr-multi/attributes" and r.get("query", {}).get("expanded") == "true"
        for r in state_after_expand["requests"]
    )

    await click(browser, '[data-testid="place-attributes-expand-btn"]')
    await poll(
        browser,
        "document.querySelectorAll('[data-attribute-group=\"pro\"]').length === 5 && document.querySelectorAll('[data-attribute-group=\"con\"]').length === 2",
        "collapse restores 5/2 summary mode",
        timeout=15,
    )

    # 2. Pre-#78 404 silent fallback
    seed_place({
        "id": "place-pre78",
        "name": "Quán Pre-78",
        "primaryCategoryId": "cafe",
        "secondaryCategoryIds": [],
        "businessStatus": "ACTIVE",
        "recordStatus": "ACTIVE",
        "location": {"address": "12 Lê Lợi", "latitude": 10.78, "longitude": 106.70},
    })
    control("/__test/fail-next", {"path": "/api/places/place-pre78/attributes", "method": "GET", "status": 404})
    await navigate(browser, "/places/place-pre78", '[data-testid="place-directions-link"]')
    await poll(
        browser,
        "document.body.textContent.includes('Quán Pre-78') && document.querySelector('[data-testid=\"place-attributes-summary\"]') === null && document.querySelector('[role=\"alert\"]') === null",
        "pre-#78 404 degrades silently without alert or hiding place info",
        timeout=15,
    )
    pre78_reqs = [r for r in control("/__test/state")["requests"] if r["path"] == "/api/places/place-pre78/attributes"]
    assert pre78_reqs and pre78_reqs[0]["status"] == 404, pre78_reqs

    # 3. Authenticated live mutation sync (AC 3) + VI/EN + Light/Dark + 1440x900 & 375x812 overflow
    seed_place({
        "id": "place-live-attr",
        "name": "Cà phê Live Sync",
        "primaryCategoryId": "cafe",
        "secondaryCategoryIds": [],
        "businessStatus": "ACTIVE",
        "recordStatus": "ACTIVE",
        "location": {"address": "88 Đồng Khởi", "latitude": 10.775, "longitude": 106.705},
    })
    post_review("place-live-attr", USER2_TOKEN, [{"attributeId": "drink-quality", "score": 5}], "live-u2")
    post_review("place-live-attr", USER3_TOKEN, [{"attributeId": "drink-quality", "score": 3}], "live-u3")

    await login(browser, "son@example.test")
    await navigate(browser, "/places/place-live-attr", '[data-testid="place-attributes-summary"][data-attributes-empty="true"]')
    await click(browser, "#placeWritePostBtn")
    await poll(browser, "document.querySelector('#composerPanel')?.getClientRects().length > 0", "composer opens from place CTA")
    await click(browser, "#postTypeTabREVIEW")
    await input_text(browser, "#shareTextInput", "Đánh giá live attributes")
    await click(browser, '[data-author-score="4"]')
    await click(browser, "#deepReviewToggle")
    await poll(browser, "document.querySelector('#deepReviewPanel [data-attribute-id=\"drink-quality\"]') !== null", "deep review drink-quality opens")
    await click(browser, '[aria-label="Chất lượng đồ uống 5 sao"]')
    await click(browser, "#sendPostBtn")

    await poll(
        browser,
        """(() => {
          const item = document.querySelector('[data-testid="place-pros-group"] [data-attribute-id="drink-quality"]');
          if (!item) return false;
          const text = item.textContent || '';
          return text.includes('Chất lượng đồ uống')
            && text.includes('67%')
            && text.includes('3 người phản hồi')
            && text.includes('4.3/5');
        })()""",
        "AC3 live mutation sync updates Pros/Cons card without page reload",
        timeout=20,
    )

    from connected_ui_helpers import set_theme, switch_locale
    await switch_locale(browser, "en")
    await poll(
        browser,
        """(() => {
          const summary = document.querySelector('[data-testid="place-attributes-summary"]');
          const text = summary?.textContent || '';
          return document.documentElement.lang === 'en'
            && text.includes('Community Pros & Cons')
            && text.includes('Drink quality')
            && text.includes('3 respondents')
            && text.includes('67% positive');
        })()""",
        "EN locale translates heading, attribute label, respondents, and %",
        timeout=15,
    )

    await set_theme(browser, "dark")

    try:
        for theme_name in ("light", "dark"):
            await browser.evaluate(f"document.documentElement.setAttribute('data-theme', {json.dumps(theme_name)})")
            for w, h in ((1440, 900), (375, 812)):
                await viewport(browser, w, h)
                await assert_no_overflow(browser, f"/places/place-live-attr {theme_name} {w}x{h}")
    finally:
        await viewport(browser, 1440, 900)
        await set_theme(browser, "light")
        await switch_locale(browser, "vi")

    await check(browser, "window.__geoCalls === 0", "zero navigator.geolocation calls across entire suite")
    print("PASS SE214-34: AT-27/28/29 Place Pros & Cons summary, pre-#78 fallback, AC3 live sync, i18n, and overflow checks", flush=True)
