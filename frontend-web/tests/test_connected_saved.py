"""Connected browser E2E suite for SE214-76 Saved Posts:
- AC1: Save/Unsave on Feed PostCard + PlaceDetail FULL cards, idempotency, reload persistence, newest-saved-first order
- AC2: Unfriend & Block revocation hides unauthorized posts from GET /api/saved/mine, GET /api/saved/me, GET /api/posts/batch, and Profile Saved tab
- AC3: Outsider FRIENDS REVIEW on PlaceDetail omits Save button and rejects direct PUT /api/saved with 404 (zero identity/media leak)
- SE214-60 Closed Place asymmetry: blocks new saves (409 PLACE_CLOSED / disabled UI) while keeping previously saved history readable & unsavable
- Craft: VI/EN copy, Light/Dark themes, cross-profile tab reset, and 0px horizontal overflow at 1440x900 & 375x812.
"""
import json
import os
import urllib.error
import urllib.request

from test_next import BASE_URL, check, click, input_text, poll

FIXTURE = os.environ.get("FIXTURE_URL", "http://127.0.0.1:3399")
USER1_TOKEN = "access-user-1"
USER2_TOKEN = "access-user-2"
USER3_TOKEN = "access-user-3"
USER4_TOKEN = "access-user-4"

ACTIVE_PLACE = {
    "id": "place-saved-active",
    "name": "Không Gian Lưu Bài",
    "primaryCategoryId": "cafe",
    "secondaryCategoryIds": [],
    "businessStatus": "ACTIVE",
    "recordStatus": "ACTIVE",
    "location": {"address": "10 Nguyễn Huệ", "latitude": 10.773, "longitude": 106.704},
}

CLOSED_PLACE = {
    "id": "place-saved-closed",
    "name": "Góc Cũ Đã Đóng",
    "primaryCategoryId": "cafe",
    "secondaryCategoryIds": [],
    "businessStatus": "PERMANENTLY_CLOSED",
    "recordStatus": "ACTIVE",
    "location": {"address": "22 Pasteur", "latitude": 10.776, "longitude": 106.701},
}


def req(path, body=None, method="POST", token=None, idempotency_key=None):
    payload = None if body is None else json.dumps(body).encode("utf-8")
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


async def navigate(browser, route, selector):
    previous_document = await browser.evaluate("performance.timeOrigin")
    await browser.send("Page.navigate", {"url": BASE_URL + route})
    loc_expr = "location.pathname + location.search" if "?" in route else "location.pathname"
    await poll(
        browser,
        f"performance.timeOrigin !== {json.dumps(previous_document)} && ({loc_expr}) === {json.dumps(route)} && document.querySelector({json.dumps(selector)}) !== null",
        "open " + route,
        timeout=30,
    )


async def login(browser, email):
    await browser.evaluate("if (location.origin && location.origin.startsWith('http')) sessionStorage.clear()")
    await navigate(browser, "/login", "#login-email")
    await input_text(browser, "#login-email", email)
    await input_text(browser, "#login-password", "Passw0rd!test")
    await click(browser, ".login-submit")
    await poll(
        browser,
        "location.pathname === '/' && document.querySelector('#composerToggle') !== null",
        f"login {email}",
        timeout=30,
    )


async def assert_no_overflow(browser, label):
    overflow = await browser.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
    assert overflow <= 1, f"horizontal overflow on {label}: {overflow}px"


async def run(browser):
    seed_place(ACTIVE_PLACE)
    seed_place({**CLOSED_PLACE, "businessStatus": "ACTIVE"})

    # Seed historical posts on CLOSED_PLACE while ACTIVE, save one as user-1, then close the place
    s, env = req(
        "/api/posts",
        {
            "postType": "SHARE",
            "placeId": CLOSED_PLACE["id"],
            "visibility": "PUBLIC",
            "content": "Kỷ niệm đã lưu trước khi quán đóng cửa",
        },
        token=USER2_TOKEN,
        idempotency_key="saved-closed-hist-1",
    )
    assert s == 201, (s, env)
    closed_saved_id = env["data"]["postId"]

    s, env = req(
        "/api/posts",
        {
            "postType": "SHARE",
            "placeId": CLOSED_PLACE["id"],
            "visibility": "PUBLIC",
            "content": "Bài lịch sử chưa lưu tại quán đóng cửa",
        },
        token=USER2_TOKEN,
        idempotency_key="saved-closed-hist-2",
    )
    assert s == 201, (s, env)
    closed_unsaved_id = env["data"]["postId"]

    s, saved_closed_env = req(
        "/api/saved",
        {"targetType": "POST", "targetId": closed_saved_id},
        method="PUT",
        token=USER1_TOKEN,
    )
    assert s == 200, (s, saved_closed_env)
    seed_place(CLOSED_PLACE)

    # Seed ACTIVE_PLACE posts:
    # 1) PUBLIC SHARE by user-2
    s, env = req(
        "/api/posts",
        {
            "postType": "SHARE",
            "placeId": ACTIVE_PLACE["id"],
            "visibility": "PUBLIC",
            "content": "Khoảnh khắc công khai lưu thử",
        },
        token=USER2_TOKEN,
        idempotency_key="saved-pub-share-1",
    )
    assert s == 201, (s, env)
    pub_share_id = env["data"]["postId"]

    # 2) PUBLIC REVIEW by user-3 (survives user-2 unfriend/block)
    s, env = req(
        "/api/posts",
        {
            "postType": "REVIEW",
            "placeId": ACTIVE_PLACE["id"],
            "visibility": "PUBLIC",
            "content": "Đánh giá công khai lưu từ trang địa điểm",
            "review": {"authorScore": 5},
        },
        token=USER3_TOKEN,
        idempotency_key="saved-pub-review-1",
    )
    assert s == 201, (s, env)
    pub_review_id = env["data"]["postId"]

    # 3) FRIENDS SHARE + FRIENDS REVIEW by user-2 (friend of user-1, stranger to user-4)
    s, env = req(
        "/api/posts",
        {
            "postType": "SHARE",
            "placeId": ACTIVE_PLACE["id"],
            "visibility": "FRIENDS",
            "content": "Chia sẻ riêng bạn bè sẽ thu hồi quyền",
        },
        token=USER2_TOKEN,
        idempotency_key="saved-fr-share-1",
    )
    assert s == 201, (s, env)
    friends_share_id = env["data"]["postId"]

    s, env = req(
        "/api/posts",
        {
            "postType": "REVIEW",
            "placeId": ACTIVE_PLACE["id"],
            "visibility": "FRIENDS",
            "content": "Đánh giá bạn bè ẩn danh với người lạ",
            "review": {"authorScore": 4},
        },
        token=USER2_TOKEN,
        idempotency_key="saved-fr-review-1",
    )
    assert s == 201, (s, env)
    friends_review_id = env["data"]["postId"]

    # --- 0. Blank parameter guard & 401 unauthenticated contract checks ---
    s, _ = req("/api/saved", {"targetType": "POST", "targetId": pub_share_id}, method="PUT")
    assert s == 401, f"Unauthenticated PUT /api/saved expected 401, got {s}"
    s, _ = req("/api/saved", {"targetType": "POST", "targetId": "   "}, method="PUT", token=USER1_TOKEN)
    assert s == 400, f"Blank targetId PUT /api/saved expected 400, got {s}"
    s, _ = req("/api/saved/me?targetType=POST&targetId=", method="GET", token=USER1_TOKEN)
    assert s == 400, f"Blank targetId GET /api/saved/me expected 400, got {s}"

    # --- 1. AC1: Save on Feed PostCard + Save on PlaceDetail + Idempotent PUT + Order + Unsave ---
    await login(browser, "son@example.test")
    await poll(
        browser,
        f"document.querySelector('#post{pub_share_id} [data-testid=\"post-save-btn\"]') !== null",
        "Feed renders post-save-btn on public share",
    )
    await click(browser, f'#post{pub_share_id} [data-testid="post-save-btn"]')
    await poll(
        browser,
        f"document.querySelector('#post{pub_share_id} [data-testid=\"post-save-btn\"]')?.getAttribute('aria-pressed') === 'true' && Boolean(document.body?.textContent?.includes('Đã lưu bài viết'))",
        "PostCard save button toggles aria-pressed=true and shows toast",
        timeout=15,
    )

    # Idempotent duplicate PUT creates zero duplicates
    s, dup_env = req("/api/saved", {"targetType": "POST", "targetId": pub_share_id}, method="PUT", token=USER1_TOKEN)
    assert s == 200, (s, dup_env)
    s, mine_env = req("/api/saved/mine?size=50", method="GET", token=USER1_TOKEN)
    assert s == 200, (s, mine_env)
    assert [item["targetId"] for item in mine_env["data"]["content"]].count(pub_share_id) == 1

    # Save pub_review_id from /places/[id]
    await navigate(
        browser,
        f"/places/{ACTIVE_PLACE['id']}",
        f'[data-testid="place-post-save-btn"][data-post-id="{pub_review_id}"]',
    )
    await click(browser, f'[data-testid="place-post-save-btn"][data-post-id="{pub_review_id}"]')
    await poll(
        browser,
        f"document.querySelector('[data-testid=\"place-post-save-btn\"][data-post-id=\"{pub_review_id}\"]')?.getAttribute('aria-pressed') === 'true'",
        "PlaceDetail save button toggles aria-pressed=true",
        timeout=15,
    )

    # Full navigation to /profile?tab=saved -> newest-saved-first order: [pub_review_id, pub_share_id, closed_saved_id]
    await navigate(browser, "/profile?tab=saved", '[data-testid="saved-posts-list"]')
    await poll(
        browser,
        f"""(() => {{
          const ids = Array.from(document.querySelectorAll('[data-testid="saved-posts-list"] article.post-card')).map(el => el.id.replace(/^post/, ''));
          return JSON.stringify(ids) === JSON.stringify([{json.dumps(pub_review_id)}, {json.dumps(pub_share_id)}, {json.dumps(closed_saved_id)}]);
        }})()""",
        "Saved tab renders posts in newest-saved-first order after reload",
        timeout=20,
    )

    # Unsave pub_share_id from Saved tab -> toast + immediate removal + persists across reload
    await click(browser, f'#post{pub_share_id} [data-testid="post-save-btn"]')
    await poll(
        browser,
        f"!document.querySelector('#post{pub_share_id}') && Boolean(document.body?.textContent?.includes('Đã bỏ lưu bài viết'))",
        "Unsave removes card immediately and shows unsave toast",
        timeout=15,
    )
    await navigate(browser, "/profile?tab=saved", '[data-testid="saved-posts-list"]')
    await check(
        browser,
        f"!document.querySelector('#post{pub_share_id}') && document.querySelector('#post{pub_review_id}') !== null",
        "Unsaved post stays absent after full reload",
    )
    print("PASS AC1: Save/Unsave on Feed + PlaceDetail, idempotency, recency order, and reload persistence", flush=True)

    # --- 2. AC2: Unfriend & Block revocation (API + UI) ---
    for pid in (pub_share_id, friends_share_id, friends_review_id):
        s, _ = req("/api/saved", {"targetType": "POST", "targetId": pid}, method="PUT", token=USER1_TOKEN)
        assert s == 200, (pid, s)

    await navigate(browser, "/profile?tab=saved", f"#post{friends_review_id}")
    await check(
        browser,
        f"document.querySelector('#post{friends_share_id}') !== null && document.querySelector('#post{friends_review_id}') !== null",
        "Friend-only saved SHARE and REVIEW visible while friends",
    )

    # Remote unfriend by user-2
    s, _ = req("/api/users/friends/user-1", method="DELETE", token=USER2_TOKEN)
    assert s == 200, s

    # Direct API checks: /api/saved/mine, /api/saved/me, /api/posts/batch must hide revoked FRIENDS posts
    s, mine_after_unfriend = req("/api/saved/mine?size=50", method="GET", token=USER1_TOKEN)
    assert s == 200, s
    mine_ids = [item["targetId"] for item in mine_after_unfriend["data"]["content"]]
    assert friends_share_id not in mine_ids and friends_review_id not in mine_ids, mine_ids
    assert pub_share_id in mine_ids and pub_review_id in mine_ids, mine_ids
    assert mine_after_unfriend["data"]["totalElements"] == len(mine_ids), mine_after_unfriend["data"]

    s, _ = req(f"/api/saved/me?targetType=POST&targetId={friends_review_id}", method="GET", token=USER1_TOKEN)
    assert s == 404, f"Revoked FRIENDS review GET /api/saved/me expected 404, got {s}"

    s, batch_after_unfriend = req(
        f"/api/posts/batch?ids={friends_share_id},{friends_review_id},{pub_share_id}",
        method="GET",
        token=USER1_TOKEN,
    )
    assert s == 200, s
    assert [p["id"] for p in batch_after_unfriend["data"]] == [pub_share_id], batch_after_unfriend["data"]

    # UI tab re-entry triggers refreshSaved() and drops revoked FRIENDS posts without reload
    await click(browser, '[data-action="profile-tab"][data-value="posts"]')
    await click(browser, '[data-action="profile-tab"][data-value="saved"]')
    await poll(
        browser,
        f"!document.querySelector('#post{friends_share_id}') && !document.querySelector('#post{friends_review_id}') && document.querySelector('#post{pub_share_id}') !== null",
        "Saved tab drops revoked FRIENDS posts upon refreshSaved",
        timeout=15,
    )

    # Remote block by user-2 -> hides even PUBLIC saved posts of user-2
    s, _ = req("/api/users/user-1/block", method="POST", token=USER2_TOKEN)
    assert s == 200, s
    s, mine_after_block = req("/api/saved/mine?size=50", method="GET", token=USER1_TOKEN)
    assert s == 200, s
    blocked_ids = [item["targetId"] for item in mine_after_block["data"]["content"]]
    assert pub_share_id not in blocked_ids and closed_saved_id not in blocked_ids, blocked_ids
    assert pub_review_id in blocked_ids, blocked_ids

    await click(browser, '[data-action="profile-tab"][data-value="posts"]')
    await click(browser, '[data-action="profile-tab"][data-value="saved"]')
    await poll(
        browser,
        f"!document.querySelector('#post{pub_share_id}') && !document.querySelector('#post{closed_saved_id}') && document.querySelector('#post{pub_review_id}') !== null",
        "Saved tab drops blocked author's public posts immediately",
        timeout=15,
    )

    # Unblock user-1 so closed_saved_id is visible again for Step 4
    s, _ = req("/api/users/user-1/block", method="DELETE", token=USER2_TOKEN)
    assert s == 200, s
    print("PASS AC2: Unfriend & Block revoke Saved visibility across API and UI", flush=True)

    # --- 3. AC3: Outsider FRIENDS REVIEW anonymous read-only zero-leak ---
    await login(browser, "stranger@example.test")
    await navigate(
        browser,
        f"/places/{ACTIVE_PLACE['id']}",
        f'[data-testid="place-post-save-btn"][data-post-id="{pub_review_id}"]',
    )
    await check(
        browser,
        f"""Boolean(document.body?.textContent?.includes('Đánh giá bạn bè ẩn danh với người lạ'))
        && Boolean(document.body?.textContent?.includes('Người dùng ẩn danh'))
        && document.querySelector('[data-testid="place-post-save-btn"][data-post-id="{friends_review_id}"]') === null
        && document.querySelector('[data-testid="place-post-save-btn"][data-post-id="{pub_review_id}"]') !== null""",
        "Outsider sees anonymous read-only review with ZERO save button and zero author leak",
    )
    s, _ = req("/api/saved", {"targetType": "POST", "targetId": friends_review_id}, method="PUT", token=USER4_TOKEN)
    assert s == 404, f"Outsider PUT /api/saved on FRIENDS REVIEW expected 404, got {s}"
    print("PASS AC3: Outsider FRIENDS REVIEW hides Save button and returns 404 on direct PUT", flush=True)

    # --- 4. SE214-60 Closed Place asymmetry + Cross-profile guard + VI/EN + Light/Dark + Responsive ---
    await login(browser, "son@example.test")
    await navigate(browser, f"/places/{CLOSED_PLACE['id']}", '[data-testid="place-closure-banner"]')
    await check(
        browser,
        f"""document.querySelector('[data-testid="place-post-save-btn"][data-post-id="{closed_unsaved_id}"]')?.disabled === true
        && document.querySelector('[data-testid="place-post-save-btn"][data-post-id="{closed_saved_id}"]')?.disabled === false""",
        "Closed Place disables new Save while keeping Unsave enabled on previously saved post",
    )
    s, closed_err = req("/api/saved", {"targetType": "POST", "targetId": closed_unsaved_id}, method="PUT", token=USER1_TOKEN)
    assert s == 409 and closed_err.get("code") == "PLACE_CLOSED", (s, closed_err)

    # Saved tab displays historical closed-place post and allows unsaving it cleanly
    await navigate(browser, "/profile?tab=saved", f"#post{closed_saved_id}")
    await check(
        browser,
        f"document.querySelector('#post{closed_saved_id} [data-testid=\"post-save-btn\"]')?.disabled === false",
        "Saved tab renders historical closed-place post with Unsave enabled",
    )
    await click(browser, f'#post{closed_saved_id} [data-testid="post-save-btn"]')
    await poll(
        browser,
        f"!document.querySelector('#post{closed_saved_id}')",
        "Historical closed-place post can be unsaved cleanly",
        timeout=15,
    )

    # Cross-profile guard: SPA <Link> navigation from /profile?tab=saved to /profile/user-3 resets effectiveTab to posts
    await poll(
        browser,
        f"document.querySelector('#post{pub_review_id} a[href=\"/profile/user-3\"]') !== null",
        "Saved review card renders author profile link",
    )
    await click(browser, f'#post{pub_review_id} a[href="/profile/user-3"]')
    await poll(
        browser,
        f"location.pathname === '/profile/user-3' && document.querySelector('#post{pub_review_id}') !== null",
        "Navigated from /profile?tab=saved to /profile/user-3",
        timeout=20,
    )
    await check(
        browser,
        """document.querySelector('[data-action="profile-tab"][data-value="saved"]') === null
        && document.querySelector('[data-testid="saved-posts-list"]') === null
        && document.querySelector('[data-action="profile-tab"][data-value="posts"]')?.getAttribute('aria-pressed') === 'true'""",
        "Other user profile hides Saved tab and forces effectiveTab=posts",
    )

    # Responsive + VI/EN + Light/Dark zero horizontal overflow on /profile?tab=saved & /places/[id]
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
        await browser.send("Page.navigate", {"url": BASE_URL + "/profile?tab=saved"})
        await poll(
            browser,
            "document.querySelector('[data-testid=\"saved-posts-list\"]') !== null",
            f"saved tab {locale_val}/{theme_val}/{width}",
            timeout=20,
        )
        expected_tab = "Saved" if locale_val == "en" else "Đã lưu"
        await check(
            browser,
            f"document.querySelector('[data-action=\"profile-tab\"][data-value=\"saved\"]')?.textContent?.trim() === {json.dumps(expected_tab)}",
            f"Saved tab label localized for {locale_val}",
        )
        await assert_no_overflow(browser, f"/profile?tab=saved {locale_val}/{theme_val}/{width}x{height}")

        await browser.send("Page.navigate", {"url": BASE_URL + f"/places/{ACTIVE_PLACE['id']}"})
        await poll(
            browser,
            f"document.querySelector('[data-testid=\"place-post-save-btn\"][data-post-id=\"{pub_review_id}\"]') !== null",
            f"place detail {locale_val}/{theme_val}/{width}",
            timeout=20,
        )
        await assert_no_overflow(browser, f"/places/{ACTIVE_PLACE['id']} {locale_val}/{theme_val}/{width}x{height}")

    await browser.send(
        "Emulation.setDeviceMetricsOverride",
        {"width": 1440, "height": 900, "deviceScaleFactor": 1, "mobile": False},
    )
    await browser.evaluate("localStorage.setItem('vibesocial.locale', 'vi'); localStorage.setItem('vibesocial_theme', 'light');")
    print("PASS SE214-76: Closed Place parity, cross-profile reset, VI/EN, Light/Dark, and 0 overflow verified", flush=True)
