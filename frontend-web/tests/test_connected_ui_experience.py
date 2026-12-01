"""PB-41 (Issue #84): Connected browser regressions for UI/UX fixes across AC1–AC5.

Covers:
- PB-37 UI2-5: F5 reload on /messages/{blockedUserId} preserves read-only chat history
  with blocked banner & locked composer without falling back to "Conversation not found"
  or leaking blocked profile details (Desktop 1280x800 & Mobile 390x844).
- AC2: SHARE/REVIEW form preserves draft across 400 (with fieldErrors), 403, 409,
  maps inline field errors, allows edit & resubmit with zero duplicate posts.
- AC3: Strict DTO permission enforcement for PERMANENTLY_CLOSED, TEMPORARILY_CLOSED,
  ANONYMOUS_READ_ONLY REVIEW FRIENDS, and direct URL access to 403/404 resources.
- AC4: Responsive Desktop 1280x800 & Mobile 390x844 layout (scrollWidth <= innerWidth)
  with long unbroken strings, no clipped composer/nav controls, and zero duplicate items on F5.
"""
import asyncio
import json

from run_connected import control
from test_connected_profile import api_call
from test_connected_screens import navigate
from test_next import check, click, escape, input_text, poll, submit


async def set_viewport(browser, width, height, mobile=False):
    await browser.send(
        "Emulation.setDeviceMetricsOverride",
        {
            "width": width,
            "height": height,
            "deviceScaleFactor": 1,
            "mobile": mobile,
        },
    )
    await asyncio.sleep(0.15)


async def assert_no_horizontal_overflow(browser, label):
    metrics = await browser.evaluate(
        """(() => ({
            innerWidth: window.innerWidth,
            innerHeight: window.innerHeight,
            scrollWidth: document.documentElement.scrollWidth,
        }))()"""
    )
    assert metrics["scrollWidth"] <= metrics["innerWidth"], (
        f"{label}: horizontal overflow detected: {metrics}"
    )


async def login_as(browser, email):
    await navigate(browser, "/login", "#login-email")
    await click(browser, '[aria-label="Hiện mật khẩu"]')
    await check(browser, 'document.querySelector("#login-password").type === "text"', "login hydrated")
    await input_text(browser, "#login-email", email)
    await input_text(browser, "#login-password", "Passw0rd!test")
    await submit(browser, ".login-form")
    await poll(browser, "location.pathname === '/' && document.querySelector('.nav-item')", "signed in", timeout=30)


async def run(browser):
    long_token = "https://example.com/" + ("unbrokenpathsegment" * 8)

    # Seed Places & Reviews for AC3 and AC4 (long unbroken strings + closed lifecycle + FRIENDS review).
    control("/__test/seed-place", {
        "id": "place-closed-perm",
        "name": "QuanDongVinhVien_" + ("X" * 64),
        "primaryCategoryId": "cafe",
        "businessStatus": "PERMANENTLY_CLOSED",
        "recordStatus": "ACTIVE",
        "location": {
            "address": "DiaChiKhongKhoangTrang_" + ("Y" * 64),
            "latitude": 10.77,
            "longitude": 106.66,
        },
    })
    control("/__test/seed-place", {
        "id": "place-closed-temp",
        "name": "Quán Tạm Đóng PB-41",
        "primaryCategoryId": "cafe",
        "businessStatus": "TEMPORARILY_CLOSED",
        "recordStatus": "ACTIVE",
        "location": {"address": "99 Nguyễn Trãi, Q1", "latitude": 10.771, "longitude": 106.68},
    })
    control("/__test/seed-place-review", {
        "id": "review-closed-perm",
        "authorId": "user-1",
        "placeId": "place-closed-perm",
        "postType": "REVIEW",
        "privacy": "PUBLIC",
        "content": f"Đánh giá cũ tại quán đóng vĩnh viễn {long_token}",
        "authorScore": 4,
    })
    control("/__test/seed-place-review", {
        "id": "review-friends-stranger",
        "authorId": "user-3",
        "placeId": "place-closed-perm",
        "postType": "REVIEW",
        "privacy": "FRIENDS",
        "content": "Đánh giá FRIENDS của người lạ user-3",
        "authorScore": 5,
    })
    control("/__test/seed-legacy-post", {
        "authorId": "user-2",
        "content": f"Bài viết có chuỗi dài không khoảng trắng {long_token}",
        "privacy": "PUBLIC",
    })

    await set_viewport(browser, 1280, 800, mobile=False)
    await login_as(browser, "son@example.test")

    # ---- AC4: Desktop 1280x800 & Mobile 390x844 overflow checks on Feed + refresh dedup ----
    await poll(browser, "document.querySelectorAll('[data-post-text]').length >= 3", "feed loaded")
    await assert_no_horizontal_overflow(browser, "Desktop 1280x800 Feed")
    await set_viewport(browser, 390, 844, mobile=True)
    await assert_no_horizontal_overflow(browser, "Mobile 390x844 (mobile=True) Feed")
    assert await browser.evaluate("window.innerWidth === 390"), "Mobile viewport must not zoom out"
    await set_viewport(browser, 390, 844, mobile=False)
    await assert_no_horizontal_overflow(browser, "Mobile 390x844 Feed")

    # ---- AC2 + AC3 (Composer): 400/403/409 draft preservation + inline fieldErrors + CLOSED guards ----
    await browser.evaluate("document.querySelector('#composerToggle')?.click()")
    await poll(browser, "Boolean(document.querySelector('#postTypeREVIEW'))", "composer expanded")
    await click(browser, "#postTypeREVIEW")
    await click(browser, "#locationToolBtn")
    await poll(browser, "Boolean(document.querySelector('[data-place-id=\"place-closed-perm\"]'))", "closed place listed")
    assert await browser.evaluate(
        "document.querySelector('[data-place-id=\"place-closed-perm\"]')?.textContent.includes('Đã đóng cửa vĩnh viễn')"
    ), "LocationDialog must show PERMANENTLY_CLOSED status"
    await click(browser, '[data-place-id="place-closed-perm"]')
    await poll(
        browser,
        "Boolean(document.querySelector('#composerPlaceClosedNotice')) && document.querySelector('#sendPostBtn')?.disabled === true",
        "PERMANENTLY_CLOSED disables REVIEW submission",
    )
    await click(browser, "#postTypeSHARE")
    await poll(
        browser,
        "Boolean(document.querySelector('#composerPlaceClosedNotice')) && document.querySelector('#sendPostBtn')?.disabled === true",
        "PERMANENTLY_CLOSED also disables SHARE submission",
    )

    # TEMPORARILY_CLOSED blocks REVIEW but allows SHARE (PlaceWriteGuard alignment).
    await click(browser, "#postTypeREVIEW")
    await click(browser, "#locationToolBtn")
    await poll(browser, "Boolean(document.querySelector('[data-place-id=\"place-closed-temp\"]'))", "temp closed listed")
    await click(browser, '[data-place-id="place-closed-temp"]')
    await poll(
        browser,
        "document.querySelector('#composerPlaceClosedNotice')?.dataset.businessStatus === 'TEMPORARILY_CLOSED' && document.querySelector('#sendPostBtn')?.disabled === true",
        "TEMPORARILY_CLOSED blocks REVIEW",
    )
    await click(browser, "#postTypeSHARE")
    await poll(
        browser,
        "!document.querySelector('#composerPlaceClosedNotice') && document.querySelector('#sendPostBtn')?.disabled === false",
        "TEMPORARILY_CLOSED allows SHARE",
    )

    # Expanded REVIEW Composer on Mobile 390x844 must not clip above viewport or overflow horizontally.
    await click(browser, "#postTypeREVIEW")
    await click(browser, "#locationToolBtn")
    await poll(browser, "Boolean(document.querySelector('[data-place-id=\"place-test\"]'))", "active place listed")
    await click(browser, '[data-place-id="place-test"]')
    await click(browser, "#toggleReviewAttributes")
    await poll(browser, "Boolean(document.querySelector('[data-attribute-id=\"drink-quality\"]'))", "attributes loaded")
    await click(browser, '[data-attribute-id="drink-quality"] [data-attribute-score="5"]')
    await assert_no_horizontal_overflow(browser, "Mobile 390x844 Expanded REVIEW Composer")
    assert await browser.evaluate("document.querySelector('#shareDock').getBoundingClientRect().top >= 0"), (
        "Expanded REVIEW composer must stay inside Mobile 390x844 viewport"
    )

    # AC2: 400 (with fieldErrors), 403, 409 preserve full draft, show clear reason, then edit & submit once.
    await input_text(browser, "#shareTextInput", "Nháp REVIEW PB-41 ban đầu")
    await click(browser, '#reviewScore [data-score="4"]')
    posts_before = len([r for r in control("/__test/state")["requests"] if r["method"] == "POST" and r["path"] == "/api/posts"])

    control("/__test/fail-next", {
        "path": "/api/posts",
        "method": "POST",
        "status": 400,
        "code": "VALIDATION_ERROR",
        "message": "Invalid content",
        "errors": {"content": "Nội dung cần chỉnh sửa cho hợp lệ"},
    })
    await click(browser, "#sendPostBtn")
    await poll(
        browser,
        "document.querySelector('#composerSubmitError')?.dataset.errorStatus === '400'"
        " && document.querySelector('#composerContentError')?.textContent.includes('Nội dung cần chỉnh sửa')"
        " && !document.querySelector('#sendPostBtn').disabled",
        "400 VALIDATION_ERROR maps inline field error and keeps draft",
    )
    assert await browser.evaluate(
        "document.querySelector('#shareTextInput').value === 'Nháp REVIEW PB-41 ban đầu'"
        " && document.querySelector('#reviewScoreInput').value === '4'"
        " && document.querySelector('[data-attribute-id=\"drink-quality\"] [data-attribute-score=\"5\"]')?.getAttribute('aria-checked') === 'true'"
    ), "400 error must keep text, score and attribute score intact"

    control("/__test/fail-next", {
        "path": "/api/posts",
        "method": "POST",
        "status": 403,
        "code": "FORBIDDEN",
        "message": "Forbidden",
    })
    await click(browser, "#sendPostBtn")
    await poll(
        browser,
        "document.querySelector('#composerSubmitError')?.dataset.errorStatus === '403'"
        " && document.querySelector('#composerSubmitError')?.textContent.includes('FORBIDDEN')",
        "403 error displays clear permission reason",
    )
    assert await browser.evaluate("document.querySelector('#shareTextInput').value === 'Nháp REVIEW PB-41 ban đầu'")

    control("/__test/fail-next", {
        "path": "/api/posts",
        "method": "POST",
        "status": 409,
        "code": "REVIEW_COOLDOWN",
        "details": {"retryAt": "2026-12-30T10:00:00Z"},
        "message": "Cooldown",
    })
    await click(browser, "#sendPostBtn")
    await poll(
        browser,
        "document.querySelector('#composerSubmitError')?.dataset.errorStatus === '409'"
        " && document.querySelector('#composerSubmitError')?.textContent.includes('REVIEW_COOLDOWN')",
        "409 error displays clear conflict reason",
    )
    assert await browser.evaluate("document.querySelector('#shareTextInput').value === 'Nháp REVIEW PB-41 ban đầu'")

    # Fix the text field and submit once: exactly 1 post created on server.
    await input_text(browser, "#shareTextInput", "Nháp REVIEW PB-41 đã chỉnh hợp lệ")
    await click(browser, "#sendPostBtn")
    await poll(
        browser,
        "document.querySelector('#shareTextInput').value === ''"
        " && [...document.querySelectorAll('[data-post-text]')].some(el => el.textContent.trim() === 'Nháp REVIEW PB-41 đã chỉnh hợp lệ')",
        "edited draft publishes cleanly after 400/403/409",
    )
    created_posts = [p for p in control("/__test/state")["posts"] if p["content"] == "Nháp REVIEW PB-41 đã chỉnh hợp lệ"]
    assert len(created_posts) == 1, f"Expected exactly 1 published post, got {len(created_posts)}"
    all_attempts = [r for r in control("/__test/state")["requests"] if r["method"] == "POST" and r["path"] == "/api/posts"]
    assert len(all_attempts) == posts_before + 4, "3 rejected + 1 successful request"
    print("PASS PB-41 AC2: 400/403/409 preserve full draft, show inline/status reasons, and create 1 post after edit", flush=True)

    # Refresh Feed and verify 0 duplicate post IDs in DOM.
    prev = await browser.evaluate("performance.timeOrigin")
    await browser.send("Page.reload")
    await poll(
        browser,
        f"performance.timeOrigin !== {json.dumps(prev)} && document.querySelectorAll('.post-card').length >= 4",
        "feed reloads cleanly",
        timeout=30,
    )
    post_ids = await browser.evaluate("[...document.querySelectorAll('.post-card')].map(el => el.id)")
    assert len(post_ids) == len(set(post_ids)), f"Duplicate post cards after F5: {post_ids}"

    # ---- AC3 + AC4: PlaceSearch & PlaceDetail (PERMANENTLY_CLOSED + ANONYMOUS_READ_ONLY + overflow) ----
    await set_viewport(browser, 1280, 800, mobile=False)
    await navigate(browser, "/places", "#place-search-input")
    await input_text(browser, "#place-search-input", "QuanDongVinhVien")
    await click(browser, "#place-search-submit")
    await poll(browser, "Boolean(document.querySelector('[data-place-id=\"place-closed-perm\"]'))", "long closed place search result")
    await assert_no_horizontal_overflow(browser, "Desktop 1280x800 PlaceSearch long name")
    await set_viewport(browser, 390, 844, mobile=False)
    await assert_no_horizontal_overflow(browser, "Mobile 390x844 PlaceSearch long name")
    await poll(browser,
        "document.querySelector('#place-filter-area option[value=\"area-long\"]')"
        " && !document.querySelector('#place-filters [role=\"alert\"]')",
        "area and amenity catalogs loaded")
    assert await browser.evaluate("""(() => {
        const ids = ['place-filter-area', 'place-filter-price-min', 'place-filter-price-max'];
        return ids.every(id => {
            const el = document.getElementById(id);
            if (!el) return false;
            const rect = el.getBoundingClientRect();
            const label = el.closest('label')?.getBoundingClientRect();
            return rect.width > 0 && rect.left >= 0 && rect.right <= innerWidth
                && label && label.left >= 0 && label.right <= innerWidth;
        });
    })()"""), "PB-67 area/price controls and labels stay visible at mobile 390px"

    await set_viewport(browser, 1280, 800, mobile=False)
    await navigate(browser, "/places/place-closed-perm", "#place-business-status")
    await poll(browser, "document.querySelectorAll('#place-reviews li').length === 2", "place reviews loaded")
    assert await browser.evaluate(
        "document.querySelector('#place-business-status')?.dataset.businessStatus === 'PERMANENTLY_CLOSED'"
        " && document.querySelector('#place-business-status')?.textContent.includes('Đã đóng cửa vĩnh viễn')"
    ), "PlaceDetail must show PERMANENTLY_CLOSED status"
    assert await browser.evaluate("""(() => {
        const anon = document.querySelector('#place-reviews li[data-access-mode="ANONYMOUS_READ_ONLY"]');
        if (!anon) return false;
        const text = anon.textContent || '';
        return anon.dataset.canReact === 'false'
            && anon.dataset.canComment === 'false'
            && text.includes('Người dùng ẩn danh')
            && text.includes('Chỉ đọc')
            && !text.includes('Người gửi lời mời')
            && !anon.querySelector('a[href*="/profile/"]');
    })()"""), "ANONYMOUS_READ_ONLY review must not leak identity or profile link"
    await assert_no_horizontal_overflow(browser, "Desktop 1280x800 PlaceDetail long closed")
    await set_viewport(browser, 390, 844, mobile=False)
    await assert_no_horizontal_overflow(browser, "Mobile 390x844 PlaceDetail long closed")

    # ---- AC3: PostDetail on PERMANENTLY_CLOSED Place locks React/Comment/Edit/Visibility ----
    await set_viewport(browser, 1280, 800, mobile=False)
    await navigate(browser, "/post/review-closed-perm", "#postreview-closed-perm")
    await poll(
        browser,
        "Boolean(document.querySelector('#postreview-closed-perm [data-testid=\"post-readonly-notice\"]'))"
        " && document.querySelector('#postreview-closed-perm [data-testid=\"post-react\"]')?.disabled === true",
        "closed-place post disables React and shows read-only notice",
    )
    await click(browser, '#postreview-closed-perm .card-more-btn')
    await poll(browser, "Boolean(document.querySelector('[role=menuitem]'))", "post menu opens")
    menu_labels = await browser.evaluate("[...document.querySelectorAll('[role=menuitem]')].map(e => e.textContent.trim())")
    assert "Edit Post" not in menu_labels and "Đổi quyền hiển thị" not in menu_labels, (
        f"Edit/Visibility must be hidden on PERMANENTLY_CLOSED Place: {menu_labels}"
    )
    await escape(browser)
    await click(browser, '#postreview-closed-perm [data-testid="post-comment-trigger"]')
    await poll(
        browser,
        "Boolean(document.querySelector('[data-testid=\"comment-readonly-notice\"]'))"
        " && document.querySelector('.comment-input')?.disabled === true"
        " && document.querySelector('.comment-send-btn')?.disabled === true",
        "closed-place post locks new comments while allowing read-only inspection",
    )
    await escape(browser)
    await set_viewport(browser, 390, 844, mobile=False)
    await assert_no_horizontal_overflow(browser, "Mobile 390x844 PostDetail closed")

    # Direct URL to stranger's FRIENDS review must be blocked by backend (404) without leaking content.
    await navigate(browser, "/post/review-friends-stranger", '[data-testid="post-not-found"]')
    assert await browser.evaluate(
        "document.querySelector('[data-testid=\"post-not-found\"]')?.dataset.errorStatus === '404'"
        " && !document.body.innerText.includes('Đánh giá FRIENDS của người lạ')"
    ), "Direct URL to unreadable FRIENDS post must stay blocked"
    print("PASS PB-41 AC3: PERMANENTLY_CLOSED, ANONYMOUS_READ_ONLY, and direct URL 404 enforced in UI", flush=True)

    # ---- PB-37 UI2-5: Block + F5 reload on /messages/user-2 keeps read-only history & blocked banner ----
    await set_viewport(browser, 1280, 800, mobile=False)
    await navigate(browser, "/messages/user-2", '[data-form="message"]')
    await poll(browser, "document.querySelector('.chat-history')?.textContent.includes('Tin nhắn từ backend')", "history before block")
    status, _ = api_call("/api/users/user-1/block", method="POST", token="access-user-2")
    assert status == 200, status

    prev = await browser.evaluate("performance.timeOrigin")
    await browser.send("Page.reload")
    await poll(
        browser,
        f"performance.timeOrigin !== {json.dumps(prev)}"
        " && Boolean(document.querySelector('[data-testid=\"chat-access\"][data-access=\"blocked\"]'))"
        " && document.querySelector('.chat-history')?.textContent.includes('Tin nhắn từ backend')",
        "F5 on /messages/{blockedUser} keeps read-only history and blocked banner",
        timeout=30,
    )
    assert await browser.evaluate("""(() => {
        const form = document.querySelector('[data-form="message"]');
        const input = form?.querySelector('[name="message"]');
        const submit = form?.querySelector('button[type="submit"]');
        const header = document.querySelector('.chat-header');
        return !document.querySelector('.chat-placeholder')
            && form?.dataset.locked === 'true'
            && input?.disabled === true
            && submit?.disabled === true
            && header?.textContent.includes('Người dùng không khả dụng')
            && !header?.textContent.includes('Bạn Kiểm Thử')
            && !header?.textContent.includes('user-2')
            && !header?.querySelector('a[href*="/profile/"]');
    })()"""), "Blocked chat after F5 must lock composer and not leak blocker identity"
    await assert_no_horizontal_overflow(browser, "Desktop 1280x800 Blocked Chat F5")

    # Mobile 390x844 blocked chat F5 must also open read-only panel with back button & 0 overflow.
    await set_viewport(browser, 390, 844, mobile=False)
    assert await browser.evaluate(
        "document.querySelector('.messenger')?.classList.contains('chat-open')"
        " && Boolean(document.querySelector('.chat-back'))"
    ), "Mobile blocked chat must open the chat panel with back button"
    await assert_no_horizontal_overflow(browser, "Mobile 390x844 Blocked Chat F5")

    # Direct URL to blocked profile returns 403 -> [data-testid="profile-blocked"] with zero leak.
    await navigate(browser, "/profile/user-2", '[data-testid="profile-blocked"]')
    assert await browser.evaluate("!document.body.innerText.includes('Bạn Kiểm Thử')"), "Blocked profile must not leak name"

    # Direct URL to nonexistent chat ID still shows "Conversation not found".
    await navigate(browser, "/messages/nonexistent-user-xyz", ".chat-placeholder h2")
    await poll(
        browser,
        "document.querySelector('.chat-placeholder h2')?.textContent === 'Conversation not found'",
        "nonexistent conversation shows placeholder",
    )
    print("PASS PB-41 / PB-37 UI2-5: F5 on blocked chat keeps read-only history, blocked banner, locked composer on Desktop & Mobile", flush=True)
