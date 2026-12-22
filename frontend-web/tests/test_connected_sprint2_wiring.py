"""Connected browser E2E suite for SE214-51 Sprint 2 UI wiring:
- Community Rating (SE214-31) on /places/[id] and /post/[id]
- Typed 2-Edit SHARE & REVIEW (SE214-32, SE214-63)
- Place Closure Rules (SE214-60) across TEMPORARILY_CLOSED & PERMANENTLY_CLOSED,
  light/dark themes, VI/EN locales, desktop (1440x900) and mobile (375x812).
"""
import asyncio
import json
import os
import urllib.error
import urllib.request

from pathlib import Path

from connected_ui_helpers import set_theme
from test_connected_screens import navigate
from test_next import BASE_URL, check, click, escape, input_text, poll

FIXTURE = os.environ.get("FIXTURE_URL", "http://127.0.0.1:3399")
USER1_TOKEN = "access-user-1"
USER2_TOKEN = "access-user-2"

ACTIVE_PLACE = {
    "id": "place-s2-active",
    "name": "Cà phê Sprint 2",
    "primaryCategoryId": "cafe",
    "secondaryCategoryIds": [],
    "businessStatus": "ACTIVE",
    "recordStatus": "ACTIVE",
    "location": {"address": "227 Nguyễn Văn Cừ", "latitude": 10.77, "longitude": 106.66},
}

TEMP_CLOSED_PLACE = {
    "id": "place-s2-temp",
    "name": "Quán Tạm Đóng",
    "primaryCategoryId": "cafe",
    "secondaryCategoryIds": [],
    "businessStatus": "TEMPORARILY_CLOSED",
    "recordStatus": "ACTIVE",
    "location": {"address": "12 Lê Lợi", "latitude": 10.78, "longitude": 106.70},
}

PERM_CLOSED_PLACE = {
    "id": "place-s2-perm",
    "name": "Quán Đóng Vĩnh Viễn",
    "primaryCategoryId": "cafe",
    "secondaryCategoryIds": [],
    "businessStatus": "PERMANENTLY_CLOSED",
    "recordStatus": "ACTIVE",
    "location": {"address": "88 Đồng Khởi", "latitude": 10.775, "longitude": 106.705},
}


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


def state():
    return req("/__test/state", method="GET")[1]


def seed_place(place):
    status, _ = req("/__test/seed-place", {"place": place})
    assert status == 200, (place["id"], status)


def rating_puts():
    return [r for r in state()["requests"] if r["method"] == "PUT" and r["path"].endswith("/community-rating")]


DIALOG = '[data-testid="rating-confirm-dialog"]'


async def login(browser, email):
    await browser.evaluate("if (location.origin && location.origin.startsWith('http')) sessionStorage.clear()")
    await navigate(browser, "/login", "#login-email")
    await input_text(browser, "#login-email", email)
    await input_text(browser, "#login-password", "Passw0rd!test")
    await click(browser, ".login-submit")
    await poll(browser, "location.pathname === '/' && document.querySelector('#composerToggle')", f"login {email}", timeout=30)


async def open_menu_edit(browser, post_id):
    await click(browser, f"#post{post_id} .card-more-btn")
    await poll(browser, "document.querySelector('[role=menuitem][data-menu-action=\"edit\"]') !== null", "edit item visible")
    disabled = await browser.evaluate(
        "Boolean(document.querySelector('[role=menuitem][data-menu-action=\"edit\"]')?.getAttribute('data-disabled') !== null || document.querySelector('[role=menuitem][data-menu-action=\"edit\"]')?.getAttribute('aria-disabled') === 'true')"
    )
    label = await browser.evaluate(
        "document.querySelector('[role=menuitem][data-menu-action=\"edit\"]')?.textContent.trim() || ''"
    )
    return disabled, label


async def assert_no_overflow(browser, label):
    overflow = await browser.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
    assert overflow <= 1, f"horizontal overflow on {label}: {overflow}px"


async def run(browser):
    seed_place(ACTIVE_PLACE)
    seed_place(TEMP_CLOSED_PLACE)
    seed_place(PERM_CLOSED_PLACE)

    # Seed published REVIEW + SHARE by user-1 on ACTIVE_PLACE
    s, env = req(
        "/api/posts",
        {
            "postType": "REVIEW",
            "placeId": ACTIVE_PLACE["id"],
            "visibility": "PUBLIC",
            "content": "Đánh giá ban đầu Sprint 2",
            "review": {"authorScore": 3, "attributes": [{"attributeId": "drink-quality", "score": 3}]},
        },
        token=USER1_TOKEN,
        idempotency_key="seed-s2-review-1",
    )
    assert s == 201, (s, env)
    review_id = env["data"]["postId"]

    s, env = req(
        "/api/posts",
        {
            "postType": "SHARE",
            "placeId": ACTIVE_PLACE["id"],
            "visibility": "PUBLIC",
            "content": "Chia sẻ ban đầu Sprint 2",
        },
        token=USER1_TOKEN,
        idempotency_key="seed-s2-share-1",
    )
    assert s == 201, (s, env)
    share_id = env["data"]["postId"]

    # Seed historical post + comment on PERMANENTLY_CLOSED place (seeded while ACTIVE, then closed)
    seed_place({**PERM_CLOSED_PLACE, "businessStatus": "ACTIVE"})
    s, env = req(
        "/api/posts",
        {
            "postType": "REVIEW",
            "placeId": PERM_CLOSED_PLACE["id"],
            "visibility": "PUBLIC",
            "content": "Bài đánh giá lịch sử trước khi đóng cửa",
            "review": {"authorScore": 5},
        },
        token=USER1_TOKEN,
        idempotency_key="seed-s2-perm-review",
    )
    assert s == 201, (s, env)
    perm_review_id = env["data"]["postId"]
    s, _ = req(
        "/api/comments",
        {"targetType": "POST", "targetId": perm_review_id, "content": "Bình luận lịch sử vẫn đọc được"},
        token=USER2_TOKEN,
    )
    assert s == 201, s
    seed_place(PERM_CLOSED_PLACE)

    # --- 1. Community Rating: author read-only, second user rates 3★ -> 5★, guest read-only ---
    await login(browser, "son@example.test")
    await navigate(browser, f"/places/{ACTIVE_PLACE['id']}", '[data-testid="review-community-rating"]')
    await poll(
        browser,
        "document.querySelector('[data-testid=\"rating-author-score\"]') !== null && document.querySelector('[data-testid=\"rating-readonly-hint\"]') === null && !document.querySelector('[data-testid=\"review-community-rating\"]').textContent.includes('tự chấm') && document.querySelectorAll('[data-community-rate-score]').length === 0",
        "author sees labelled scores, no self-rating prompt and no stars on own review",
    )
    print("PASS SE214-31: author cannot self-rate on /places/[id]", flush=True)

    await login(browser, "friend@example.test")
    await navigate(browser, f"/places/{ACTIVE_PLACE['id']}", '[data-community-rate-score="3"]')
    puts_before = len(rating_puts())
    # SE214 #275: choosing/changing stars, cancel and Esc never write.
    await click(browser, '[data-community-rate-score="3"]')
    await poll(browser, f"document.querySelector('{DIALOG}') !== null && document.querySelector('{DIALOG}').textContent.includes('Cà phê')", "confirm dialog shows place name")
    await click(browser, '[data-community-dialog-score="4"]')
    await poll(browser, f"document.querySelector('[data-testid=\"rating-confirm-selected\"]')?.textContent.includes('4/5')", "dialog shows changed selection")
    await click(browser, '[data-testid="rating-confirm-cancel"]')
    await poll(browser, f"document.querySelector('{DIALOG}') === null && document.activeElement?.getAttribute('data-community-rate-score') === '3'", "cancel closes dialog and returns focus to the star trigger")
    await click(browser, '[data-community-rate-score="3"]')
    await poll(browser, f"document.querySelector('{DIALOG}') !== null", "dialog reopens")
    await escape(browser)
    await poll(browser, f"document.querySelector('{DIALOG}') === null", "Esc closes dialog")
    assert len(rating_puts()) == puts_before, "cancel/Esc must not send PUT"
    await poll(browser, "document.querySelector('[data-community-rate-score=\"3\"]')?.getAttribute('aria-pressed') === 'false'", "displayed score unchanged after cancel")
    print("PASS SE214-275: choose/cancel/Esc send no PUT", flush=True)

    await click(browser, '[data-community-rate-score="3"]')
    await click(browser, '[data-testid="rating-confirm-submit"]')
    await poll(
        browser,
        "document.querySelector('[data-community-rate-score=\"3\"]')?.getAttribute('aria-pressed') === 'true' && document.querySelector('[data-testid=\"review-community-rating\"]')?.getAttribute('data-community-count') === '1'",
        "user-2 rates 3 stars and n=1",
        timeout=15,
    )
    assert len(rating_puts()) == puts_before + 1
    # 429 keeps the saved score, shows one readable error in the dialog and allows retry.
    await click(browser, '[data-community-rate-score="5"]')
    req("/__test/fail-next", {"path": f"/api/reviews/{review_id}/community-rating", "method": "PUT", "status": 429})
    await click(browser, '[data-testid="rating-confirm-submit"]')
    await poll(browser, f"document.querySelectorAll('{DIALOG} [role=\"alert\"]').length === 1 && document.querySelector('{DIALOG} [role=\"alert\"]').textContent.includes('nhanh')", "429 shows friendly error inside dialog", timeout=15)
    await poll(browser, "document.querySelector('[data-community-rate-score=\"3\"]')?.getAttribute('aria-pressed') === 'true'", "saved score kept after failure")
    # Double click on Confirm sends exactly one PUT.
    puts_before = len(rating_puts())
    await browser.evaluate("(() => { const b = document.querySelector('[data-testid=\"rating-confirm-submit\"]'); b.click(); b.click(); })()")
    await poll(browser, f"document.querySelector('{DIALOG}') === null", "dialog closes after successful retry", timeout=15)
    assert len(rating_puts()) == puts_before + 1, "double click sends one PUT"
    await poll(
        browser,
        "document.querySelector('[data-community-rate-score=\"5\"]')?.getAttribute('aria-pressed') === 'true' && document.querySelector('[data-testid=\"review-community-rating\"]')?.getAttribute('data-community-count') === '1' && document.querySelector('[data-testid=\"rating-effective-score\"]')?.textContent.includes('4.0')",
        "user-2 updates to 5 stars, n stays 1, P = 0.5*3 + 0.5*5 = 4.0",
        timeout=15,
    )
    await poll(
        browser,
        "document.body.textContent.includes('4.0 / 5')",
        "Place rating refreshes live to 4.0 / 5",
        timeout=15,
    )

    # Verify on /post/[id] too
    await navigate(browser, f"/post/{review_id}", '[data-testid="review-community-rating"]')
    await poll(
        browser,
        "document.querySelector('[data-community-rate-score=\"5\"]')?.getAttribute('aria-pressed') === 'true' && document.querySelector('[data-testid=\"rating-effective-score\"]')?.textContent.includes('4.0')",
        "post detail shows live effective score 4.0 and myScore 5",
        timeout=15,
    )

    # Guest sees read-only summary (no star buttons, no myScore)
    await browser.evaluate("sessionStorage.clear()")
    await browser.send("Page.navigate", {"url": BASE_URL + f"/places/{ACTIVE_PLACE['id']}"})
    await poll(
        browser,
        "document.querySelector('[data-testid=\"review-community-rating\"]') !== null && document.querySelectorAll('[data-community-rate-score]').length === 0",
        "guest sees read-only community rating",
        timeout=25,
    )
    print("PASS SE214-31: community rating create/update, live place refresh, and guest read-only", flush=True)

    # --- 2. Typed 2-Edit SHARE & REVIEW ---
    await login(browser, "son@example.test")
    await navigate(browser, f"/post/{share_id}", f"#post{share_id}")

    # SHARE edit 1/2 -> 1 remaining
    disabled, label = await open_menu_edit(browser, share_id)
    assert not disabled and "2/2" in label, (disabled, label)
    await click(browser, '[role="menuitem"][data-menu-action="edit"]')
    await poll(browser, "document.querySelector('[data-testid=\"typed-edit-dialog\"]') !== null", "SHARE edit dialog opens")
    await input_text(browser, '[data-testid="edit-post-textarea"]', "Chia sẻ đã sửa lần 1")
    await click(browser, '[data-testid="save-post-edit"]')
    await poll(
        browser,
        "document.querySelector('[data-testid=\"typed-edit-dialog\"]') === null && document.querySelector('[data-post-text]')?.textContent.includes('Chia sẻ đã sửa lần 1')",
        "SHARE edit 1 saved",
        timeout=15,
    )

    # SHARE edit 2/2 -> 0 remaining (disabled afterwards)
    disabled, label = await open_menu_edit(browser, share_id)
    assert not disabled and "1/2" in label, (disabled, label)
    await click(browser, '[role="menuitem"][data-menu-action="edit"]')
    await poll(browser, "document.querySelector('[data-testid=\"typed-edit-dialog\"]') !== null", "SHARE edit dialog 2 opens")
    await input_text(browser, '[data-testid="edit-post-textarea"]', "Chia sẻ đã sửa lần 2")
    await click(browser, '[data-testid="save-post-edit"]')
    await poll(
        browser,
        "document.querySelector('[data-testid=\"typed-edit-dialog\"]') === null && document.querySelector('[data-post-text]')?.textContent.includes('Chia sẻ đã sửa lần 2')",
        "SHARE edit 2 saved",
        timeout=15,
    )
    disabled, label = await open_menu_edit(browser, share_id)
    assert disabled, f"SHARE edit must be disabled after 2 edits: {label}"
    await escape(browser)
    await poll(browser, "getComputedStyle(document.body).pointerEvents !== 'none'", "menu closes")

    # REVIEW edit 1/2 + 2/2 (authorScore + content, never sending mediaIds)
    await navigate(browser, f"/post/{review_id}", f"#post{review_id}")
    for idx, (new_text, new_score) in enumerate([("Đánh giá sửa lần 1", 5), ("Đánh giá sửa lần 2", 4)], start=1):
        disabled, _ = await open_menu_edit(browser, review_id)
        assert not disabled, f"REVIEW edit {idx} should be enabled"
        await click(browser, '[role="menuitem"][data-menu-action="edit"]')
        await poll(browser, "document.querySelector('[data-testid=\"typed-edit-dialog\"]') !== null", f"REVIEW edit dialog {idx}")
        await input_text(browser, '[data-testid="edit-post-textarea"]', new_text)
        await click(browser, f'[data-edit-author-score="{new_score}"]')
        await click(browser, '[data-testid="save-post-edit"]')
        await poll(
            browser,
            f"document.querySelector('[data-testid=\"typed-edit-dialog\"]') === null && document.querySelector('[data-post-text]')?.textContent.includes({json.dumps(new_text)})",
            f"REVIEW edit {idx} saved",
            timeout=15,
        )
    disabled, label = await open_menu_edit(browser, review_id)
    assert disabled, f"REVIEW edit must be disabled after 2 edits: {label}"
    await escape(browser)
    await poll(browser, "getComputedStyle(document.body).pointerEvents !== 'none'", "menu closes")

    review_patches = [r for r in state()["requests"] if r["method"] == "PATCH" and r["path"] == f"/api/reviews/{review_id}"]
    assert len(review_patches) == 2, review_patches
    for patch in review_patches:
        assert "mediaIds" not in patch["body"], patch["body"]
        assert patch["headers"]["idempotencyKey"], patch
    print("PASS SE214-32/63: 2-edit cap enforced on SHARE and REVIEW without mediaIds on REVIEW", flush=True)

    # --- 3. Closure Rules: TEMPORARILY_CLOSED vs PERMANENTLY_CLOSED + VI/EN + Light/Dark + Desktop/Mobile ---
    await navigate(browser, f"/places/{TEMP_CLOSED_PLACE['id']}", '[data-testid="place-closure-banner"]')
    await check(
        browser,
        "document.querySelector('[data-testid=\"place-closure-banner\"]')?.dataset.closureStatus === 'TEMPORARILY_CLOSED'",
        "TEMPORARILY_CLOSED banner rendered",
    )
    await click(browser, "#placeWritePostBtn")
    await poll(
        browser,
        "document.querySelector('#composerPanel')?.getClientRects().length > 0 && document.querySelector('#postTypeTabREVIEW')?.disabled === true && document.querySelector('[data-testid=\"composer-closure-notice\"]')?.getAttribute('role') === 'status'",
        "TEMPORARILY_CLOSED disables REVIEW tab in Composer with status notice",
        timeout=15,
    )

    await navigate(browser, f"/places/{PERM_CLOSED_PLACE['id']}", '[data-testid="place-closure-banner"]')
    await check(
        browser,
        "document.querySelector('[data-testid=\"place-closure-banner\"]')?.dataset.closureStatus === 'PERMANENTLY_CLOSED' && !document.querySelector('#placeWritePostBtn')",
        "PERMANENTLY_CLOSED archive banner hides write CTA",
    )
    await check(
        browser,
        "document.body.textContent.includes('Bài đánh giá lịch sử trước khi đóng cửa') && document.querySelectorAll('[data-community-rate-score]').length === 0",
        "PERMANENTLY_CLOSED preserves historical posts and locks community rating",
    )

    # Check PostCard closure archive banner + locked interactions + preserved comment
    await navigate(browser, f"/post/{perm_review_id}", '[data-testid="post-closure-banner"]')
    await check(
        browser,
        "document.querySelector('[data-testid=\"post-closure-banner\"]')?.getAttribute('role') === 'status' && document.querySelector('[data-testid=\"post-react\"]')?.disabled === true",
        "PostCard shows archive banner and locks reactions",
    )
    await click(browser, '[data-testid="post-comment-trigger"]')
    await poll(
        browser,
        "document.querySelector('[data-testid=\"comment-dialog\"]')?.textContent.includes('Bình luận lịch sử vẫn đọc được') && !document.querySelector('.comment-input-wrap')",
        "historical comments stay readable while new comment form is hidden",
        timeout=15,
    )
    await escape(browser)
    await poll(browser, "document.querySelector('[data-testid=\"comment-dialog\"]') === null", "comments dialog closes")

    # Verify responsive + Light/Dark + VI/EN with zero horizontal overflow
    for locale_val, theme_val, width, height in [
        ("vi", "light", 1440, 900),
        ("en", "dark", 1440, 900),
        ("en", "dark", 375, 812),
        ("vi", "light", 375, 812),
    ]:
        await browser.send(
            "Emulation.setDeviceMetricsOverride",
            {"width": width, "height": height, "deviceScaleFactor": 1, "mobile": width < 500},
        )
        await browser.evaluate(
            f"localStorage.setItem('vibesocial.locale', {json.dumps(locale_val)}); localStorage.setItem('vibesocial_theme', {json.dumps(theme_val)});"
        )
        await browser.send("Page.navigate", {"url": BASE_URL + f"/places/{PERM_CLOSED_PLACE['id']}"})
        await poll(browser, "document.querySelector('[data-testid=\"place-closure-banner\"]') !== null", f"place {locale_val}/{theme_val}/{width}")
        await assert_no_overflow(browser, f"place {locale_val}/{theme_val}/{width}x{height}")

        await browser.send("Page.navigate", {"url": BASE_URL + f"/post/{perm_review_id}"})
        await poll(browser, "document.querySelector('[data-testid=\"post-closure-banner\"]') !== null", f"post {locale_val}/{theme_val}/{width}")
        await assert_no_overflow(browser, f"post {locale_val}/{theme_val}/{width}x{height}")

    # Restore desktop viewport & default VI/light preferences for subsequent tests
    await browser.send(
        "Emulation.setDeviceMetricsOverride",
        {"width": 1440, "height": 900, "deviceScaleFactor": 1, "mobile": False},
    )
    await browser.evaluate("localStorage.setItem('vibesocial.locale', 'vi'); localStorage.setItem('vibesocial_theme', 'light');")
    print("PASS SE214-60: closure rules verified across VI/EN, Light/Dark, Desktop/Mobile with 0 overflow", flush=True)
    await run_card_refresh(browser)


CARD_PLACE = {
    "id": "place-card-cover",
    "name": "Quán Có Ảnh Bìa",
    "primaryCategoryId": "cafe",
    "secondaryCategoryIds": [],
    "businessStatus": "ACTIVE",
    "recordStatus": "ACTIVE",
    "location": {"address": "1 Nguyễn Huệ", "latitude": 10.77, "longitude": 106.70},
    "coverImageUrl": BASE_URL + "/icon.svg",
}
CARD_PLAIN_PLACE = {**CARD_PLACE, "id": "place-card-plain", "name": "Quán Không Ảnh", "coverImageUrl": None}
CARD_CLOSED_PLACE = {**CARD_PLACE, "id": "place-card-closed", "name": "Quán Sắp Đóng", "coverImageUrl": None}


def make_post(token, payload, key):
    s, env = req("/api/posts", payload, token=token, idempotency_key=key)
    assert s == 201, (s, env)
    return env["data"]["postId"]


async def run_card_refresh(browser):
    """SE214 #274: refreshed REVIEW/SHARE cards (order, scores, counts, lazy preview, overflow, themes)."""
    seed_place(CARD_PLACE)
    seed_place(CARD_PLAIN_PLACE)
    seed_place(CARD_CLOSED_PLACE)
    req("/__test/seed-place", {"place": CARD_PLACE, "rating": {"placeId": CARD_PLACE["id"], "rating": 4.0, "nReview": 5, "summaryVersion": 1}})
    own_review = make_post(USER1_TOKEN, {"postType": "REVIEW", "placeId": CARD_PLACE["id"], "visibility": "PUBLIC", "content": "Review của tôi", "review": {"authorScore": 4, "attributes": [{"attributeId": "drink-quality", "score": 4}]}}, "card-own-review")
    other_review = make_post(USER2_TOKEN, {"postType": "REVIEW", "placeId": CARD_PLAIN_PLACE["id"], "visibility": "PUBLIC", "content": "Review của bạn", "review": {"authorScore": 5, "attributes": [{"attributeId": "drink-quality", "score": 5}]}}, "card-other-review")
    long_share = make_post(USER1_TOKEN, {"postType": "SHARE", "placeId": CARD_PLACE["id"], "visibility": "PUBLIC", "content": "Dòng văn bản rất dài. " * 80}, "card-long-share")
    busy_share = make_post(USER1_TOKEN, {"postType": "SHARE", "placeId": CARD_PLAIN_PLACE["id"], "visibility": "PUBLIC", "content": "Nhiều bình luận"}, "card-busy-share")
    quiet_share = make_post(USER1_TOKEN, {"postType": "SHARE", "placeId": CARD_PLAIN_PLACE["id"], "visibility": "PUBLIC", "content": "Chưa có tương tác"}, "card-quiet-share")
    closed_share = make_post(USER1_TOKEN, {"postType": "SHARE", "placeId": CARD_CLOSED_PLACE["id"], "visibility": "PUBLIC", "content": "Bài ở quán đã đóng"}, "card-closed-share")
    for index in range(25):
        status, _ = req("/api/comments", {"targetType": "POST", "targetId": busy_share, "content": f"Bình luận số {index + 1} " + ("rất dài " * 40 if index == 24 else "")}, token=USER2_TOKEN)
        assert status == 201
    status, body = req("/api/comments", {"targetType": "POST", "targetId": closed_share, "content": "Bình luận cũ vẫn đọc được"}, token=USER2_TOKEN)
    assert status == 201, (status, body)
    req("/api/reactions", {"targetType": "POST", "targetId": busy_share, "type": "LOVE"}, method="PUT", token=USER2_TOKEN)
    seed_place({**CARD_CLOSED_PLACE, "businessStatus": "PERMANENTLY_CLOSED"})

    def comment_gets(post_id):
        return [r for r in state()["requests"] if r["method"] == "GET" and r["path"] == "/api/comments" and post_id in json.dumps(r.get("query"))]

    await browser.send("Emulation.setDeviceMetricsOverride", {"width": 1440, "height": 900, "deviceScaleFactor": 1, "mobile": False})
    await login(browser, "son@example.test")
    await poll(browser, f"document.querySelector('#post{busy_share}') !== null && document.querySelector('#post{own_review}') !== null", "new cards in feed", timeout=20)

    # Own REVIEW: labelled author/place scores, no self-rating prompt, no stars.
    await poll(browser, f"(() => {{ const c = document.querySelector('#post{own_review}'); return c?.querySelector('[data-testid=\"rating-author-score\"]') && c.querySelector('[data-testid=\"rating-place-score\"]')?.textContent.includes('4.0') && !c.querySelector('[data-community-rate-score]') && !c.textContent.includes('tự chấm') && !c.querySelector('[data-testid=\"rating-effective-score\"]'); }})()", "own REVIEW shows author + place scores only", timeout=15)
    # SHARE has no rating area; plain place shows the labelled default visual, cover place shows the labelled cover.
    await check(browser, f"!document.querySelector('#post{busy_share} [data-testid=\"review-community-rating\"]') && document.querySelector('#post{busy_share} [data-testid=\"post-place-default-visual\"]')", "SHARE without photo or cover gets a default visual and no rating area")
    await check(browser, f"document.querySelector('#post{long_share} [data-testid=\"post-place-cover\"] figcaption')?.textContent.includes('không phải ảnh người đăng')", "place cover is labelled as the place's photo")
    # Reading order inside a card.
    await check(browser, f"""(() => {{ const c = document.querySelector('#post{long_share}'); const order = ['.author-name', '[data-post-text]', '[data-testid=\"post-place-cover\"]', '[data-testid=\"post-place-link\"]', '[data-testid=\"post-engagement\"]', '.post-actions-footer'].map(s => c.querySelector(s));
        return order.every(Boolean) && order.every((el, i) => i === 0 || (order[i - 1].compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)); }})()""", "reading order: author, caption, photo, place, interactions")
    # Long caption toggle only on the long post.
    await check(browser, f"document.querySelector('#post{long_share} [data-testid=\"post-text-toggle\"]')?.textContent === 'Xem thêm' && !document.querySelector('#post{quiet_share} [data-testid=\"post-text-toggle\"]')", "Xem thêm only when the caption is long")
    await click(browser, f"#post{long_share} [data-testid=\"post-text-toggle\"]")
    await check(browser, f"document.querySelector('#post{long_share} [data-testid=\"post-text-toggle\"]')?.textContent === 'Thu gọn' && document.querySelector('#post{long_share} [data-post-text]').getBoundingClientRect().height > 200", "caption expands and offers Thu gọn")
    # No interactions: no stats, no preview, no lazy requests for that card.
    await check(browser, f"!document.querySelector('#post{quiet_share} [data-testid=\"post-stats\"]') && !document.querySelector('#post{quiet_share} [data-testid=\"post-comment-preview\"]')", "post with no interactions hides zero counts")
    assert not comment_gets(quiet_share), "no comment request for a post with zero comments"
    # Many comments: counts, at most 2 preview items, one small request, no reply branches.
    await browser.evaluate(f"document.querySelector('#post{busy_share}').scrollIntoView({{block:'center'}})")
    await poll(browser, f"document.querySelectorAll('#post{busy_share} [data-testid=\"post-preview-comment\"]').length === 2", "two preview comments", timeout=15)
    await check(browser, f"document.querySelector('#post{busy_share} [data-testid=\"post-comment-count\"]')?.textContent.includes('25') && document.querySelector('#post{busy_share} [data-testid=\"post-reaction-summary\"]')?.getAttribute('aria-label').includes('1 ') && document.querySelector('#post{busy_share} .post-stat-emoji')?.children.length === 1", "counts and top reaction types come from real data")
    gets = [r for r in comment_gets(busy_share)]
    assert len(gets) == 1 and gets[0]["query"]["size"] == "2", gets
    assert not [r for r in state()["requests"] if "/replies" in r["path"]], "feed cards never load reply branches"
    # Own reaction keeps the summary right (and rolls back on failure).
    await click(browser, f"#post{busy_share} [data-testid=\"post-react\"]")
    await poll(browser, f"document.querySelector('#post{busy_share} [data-testid=post-react]').dataset.reaction === 'love' && document.querySelector('#post{busy_share} [data-testid=\"post-reaction-summary\"]').getAttribute('aria-label').includes('2 ') && document.querySelector('#post{busy_share} .post-stat-emoji')?.children.length === 1", "own reaction raises the total and keeps the top types consistent", timeout=15)
    # Open the full discussion and reply directly from the preview.
    await click(browser, f"#post{busy_share} [data-testid=\"post-view-all-comments\"]")
    await poll(browser, "document.querySelector('[data-testid=\"comment-dialog\"]')", "full discussion opens from the preview", timeout=15)
    await escape(browser)
    await click(browser, f"#post{busy_share} .post-preview-reply")
    await poll(browser, "document.querySelector('[data-testid=\"comment-dialog\"]')?.textContent.includes('Đang trả lời')", "reply from the preview targets that comment", timeout=15)
    await escape(browser)
    # Direct write.
    await input_text(browser, f"#post{busy_share} [data-testid=\"post-preview-composer\"] input", "Viết từ bản xem trước")
    await click(browser, f"#post{busy_share} [data-testid=\"post-preview-composer\"] button")
    await poll(browser, f"document.querySelector('#post{busy_share} [data-testid=\"post-preview-comment\"] .post-preview-text')?.textContent.includes('Viết từ bản xem trước')", "inline comment appears in the preview", timeout=15)
    # Other user's REVIEW can be rated (prompt present), own is not.
    await check(browser, f"document.querySelector('#post{other_review} [data-community-rate-score]') !== null", "someone else's REVIEW still offers rating (#278 confirm flow lives behind it)")

    # Failure of each lazy request is silent.
    req("/__test/fail-next", {"path": "/api/reactions/summary", "method": "GET", "status": 500})
    req("/__test/fail-next", {"path": "/api/comments", "method": "GET", "status": 500})
    await browser.send("Page.navigate", {"url": BASE_URL + "/"})
    await poll(browser, f"document.querySelector('#post{busy_share}') !== null", "feed reloads", timeout=20)
    await browser.evaluate(f"document.querySelector('#post{busy_share}').scrollIntoView({{block:'center'}})")
    await poll(browser, f"document.querySelector('#post{busy_share} [data-testid=\"post-view-all-comments\"]') && document.querySelector('#post{busy_share} [data-testid=\"post-reaction-summary\"]')", "card main content survives failed lazy requests", timeout=20)
    assert not await browser.evaluate("Boolean(document.querySelector('.toast, [role=alert]'))"), "failed lazy requests never raise a toast"

    # Read-only viewer on a closed place: sees the historical preview but has no composer or reply.
    await login(browser, "friend@example.test")
    await navigate(browser, f"/post/{closed_share}", '[data-testid="post-closure-banner"]')
    await poll(browser, "document.querySelector('[data-testid=\"post-preview-comment\"]') !== null", "read-only viewer sees the preview", timeout=15)
    await check(browser, "!document.querySelector('[data-testid=\"post-preview-composer\"]') && !document.querySelector('.post-preview-reply')", "read-only viewer has no composer or reply")

    # Layout: no overflow and the action row stays inside the card at all required widths.
    await login(browser, "son@example.test")
    shots = os.environ.get("CARD_SHOTS_DIR")
    for width, height in [(1440, 900), (1024, 768), (390, 844), (320, 640)]:
        await browser.send("Emulation.setDeviceMetricsOverride", {"width": width, "height": height, "deviceScaleFactor": 1, "mobile": width < 700})
        await browser.send("Page.navigate", {"url": BASE_URL + "/"})
        await poll(browser, f"document.querySelector('#post{busy_share}') !== null", f"feed at {width}", timeout=20)
        await browser.evaluate(f"document.querySelector('#post{busy_share}').scrollIntoView({{block:'center'}})")
        await poll(browser, f"document.querySelectorAll('#post{busy_share} [data-testid=\"post-preview-comment\"]').length === 2", f"preview at {width}", timeout=15)
        await assert_no_overflow(browser, f"feed {width}")
        bad = await browser.evaluate("""(() => [...document.querySelectorAll('.post-card')].flatMap(card => {
          const row = card.querySelector('.post-actions-footer'); if (!row) return [];
          const edge = card.getBoundingClientRect().right + 1;
          return [...row.querySelectorAll(':scope > *')].filter(el => el.getBoundingClientRect().right > edge || el.getBoundingClientRect().left < card.getBoundingClientRect().left - 1).map(el => el.className);
        }))()""")
        assert not bad, f"action row overflows the card at {width}: {bad}"
        save_visible = await browser.evaluate(f"(() => {{ const b = document.querySelector('#post{busy_share} [data-testid=\"post-save-btn\"]'); const r = b.getBoundingClientRect(); return r.width > 0 && r.right <= innerWidth + 1; }})()")
        assert save_visible, f"Lưu stays reachable at {width}"
        if shots and width in (1440, 390):
            for theme in ("light", "dark"):
                await set_theme(browser, theme)
                for name, pid in (("review", own_review), ("busy", busy_share)):
                    await browser.evaluate(f"document.querySelector('#post{pid}').scrollIntoView({{block:'start'}})")
                    await asyncio.sleep(1)
                    await browser.capture(Path(shots) / f"feed-{width}-{theme}-{name}.png")
            await set_theme(browser, "light")
    await browser.send("Emulation.setDeviceMetricsOverride", {"width": 1440, "height": 900, "deviceScaleFactor": 1, "mobile": False})
    print("PASS #274: refreshed REVIEW/SHARE cards verified (order, scores, counts, lazy preview, silent failures, overflow)", flush=True)
