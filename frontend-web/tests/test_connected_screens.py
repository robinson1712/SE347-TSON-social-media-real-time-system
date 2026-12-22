"""Connected screens regressions, invoked by test_backend_integration.py.

Uses actual forms, HTTP fixture mutations, and the existing CDP transport.
No React internals or browser session/storage seeding.
"""
import asyncio
import json
import os
import urllib.request
from pathlib import Path

from test_next import BASE_URL, check, click, escape, input_text, poll, submit, viewport
from connected_ui_helpers import expect_single_safe_error, set_theme, switch_locale

FIXTURE_URL = os.environ.get("FIXTURE_URL", "http://127.0.0.1:3399").rstrip("/")


def control(path, body=None):
    request = urllib.request.Request(
        FIXTURE_URL + path,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(request, timeout=5) as response:
        return json.load(response)


async def server_check(predicate, label, timeout=8):
    deadline = asyncio.get_running_loop().time() + timeout
    while True:
        state = control("/__test/state")
        if predicate(state):
            print("  PASS " + label, flush=True)
            return state
        if asyncio.get_running_loop().time() >= deadline:
            raise AssertionError(label + ": fixture state did not match")
        await asyncio.sleep(.1)


def arm_failures(path, times=2, method="GET"):
    """The first load fails and so does the one automatic background retry, so the error state is stable."""
    for _ in range(times):
        control("/__test/fail-next", {"path": path, "method": method, "status": 500, "message": "Fixture load failure"})


def failed_count(path):
    return sum(r["path"] == path and r["status"] >= 500 for r in control("/__test/state")["requests"])


async def wait_failed(path, before, times=2):
    await server_check(lambda state: sum(r["path"] == path and r["status"] >= 500 for r in state["requests"]) >= before + times, f"{path} failed {times} times")


async def navigate(browser, route, selector):
    previous_document = await browser.evaluate("performance.timeOrigin")
    await browser.send("Page.navigate", {"url": BASE_URL + route})
    await poll(browser, f"performance.timeOrigin !== {json.dumps(previous_document)} && location.pathname === {json.dumps(route)} && document.querySelector({json.dumps(selector)}) !== null", "open " + route, timeout=30)


LONG_NAME = "Nguyễn Thị Hoàng Kim Phương Thảo Nguyên Anh Thư Trần Lê Phạm Đặng Võ"
LONG_ADDR = "Số 1234/56/78 Đường Nguyễn Văn Linh Nhị Thiên Đường Phường Tân Phong Quận 7 Thành phố Hồ Chí Minh Việt Nam"


async def friends_layout(browser, route):
    """SE214-273: long name and address in a friends tab at 1440 / 390 / 320 px."""
    await navigate(browser, route, ".bento-core")
    await poll(browser, "document.querySelector('.friend-row') || document.querySelector('.empty-state')", "friends tab settles")
    if not await browser.evaluate("Boolean(document.querySelector('.friend-row'))"):
        print(f"  SKIP {route}: fixture has no rows", flush=True)
        return
    await browser.evaluate(f"""(() => {{
        for (const row of document.querySelectorAll('.friend-row')) {{
            row.querySelector('.row-copy .text-link').textContent = {json.dumps(LONG_NAME)};
            row.querySelector('.row-copy p').textContent = {json.dumps(LONG_ADDR)};
        }}
    }})()""")
    for width in (1440, 390, 320):
        await viewport(browser, width, 900)
        ok = await browser.evaluate("""(() => {
            const doc = document.documentElement;
            if (doc.scrollWidth > window.innerWidth) return 'overflow';
            for (const row of document.querySelectorAll('.friend-row')) {
                const copy = row.querySelector('.row-copy').getBoundingClientRect();
                const name = row.querySelector('.row-copy .text-link');
                const lines = name.getBoundingClientRect().height / parseFloat(getComputedStyle(name).lineHeight || 20);
                if (lines > 2.6 || copy.width < 120) return 'copy squeezed ' + copy.width + ' lines ' + lines;
                const boxes = [...row.querySelectorAll('.row-actions :is(button, a)')].map(e => e.getBoundingClientRect());
                if (boxes.some(b => b.height < 43.5)) return 'small target';
                for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
                    const a = boxes[i], b = boxes[j];
                    if (a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5) return 'buttons overlap';
                }
                if (boxes.some(b => b.right > window.innerWidth + 0.5)) return 'button off screen';
            }
            return 'ok';
        })()""")
        assert ok == "ok", f"{route} @ {width}: {ok}"
        print(f"  PASS friends rows {route} @ {width}", flush=True)
    await viewport(browser, 1440, 900)


async def user_safe_errors(browser):
    """#271: an already handled friend request and a failed profile save, once each, in vi and en."""
    for lang, handled, service in (("vi", "đã được xử lý", "tạm gián đoạn"), ("en", "already been handled", "temporarily unavailable")):
        await switch_locale(browser, lang)
        await navigate(browser, "/friends/requests", '[data-action="accept"]')
        control("/__test/fail-next", {"path": "/api/users/friend-requests/friendship-1/accept", "method": "PUT",
                                      "status": 409, "message": "Friend request is not pending: ACCEPTED"})
        await click(browser, '[data-action="accept"]')
        await expect_single_safe_error(browser, f"handled friend request ({lang})", handled)
        await check(browser, 'document.querySelector(\'[role=alert] [data-action="refresh-requests"]\')', f"refresh control is offered ({lang})")
        await click(browser, '[data-action="refresh-requests"]')
        await poll(browser, "!document.querySelector('[role=alert]')", f"refreshing clears the message ({lang})")

        await navigate(browser, "/profile/edit", '[data-form="profile-edit"]')
        control("/__test/fail-next", {"path": "/api/users/me", "method": "PUT", "status": 500, "message": "Fixture: profile save failed"})
        await submit(browser, '[data-form="profile-edit"]')
        await expect_single_safe_error(browser, f"profile save 500 ({lang})", service)
    await switch_locale(browser, "vi")
    await navigate(browser, "/", '[data-testid="spatial-map-rail"]')



async def run(browser):
    await navigate(browser, "/login", "#login-email")
    await click(browser, '[aria-label="Hiện mật khẩu"]')
    await check(browser, 'document.querySelector("#login-password").type === "text"', "login controls hydrated")
    await input_text(browser, "#login-email", "son@example.test")
    await input_text(browser, "#login-password", "Passw0rd!test")
    await submit(browser, ".login-form")
    await poll(browser, "location.pathname === '/' && document.querySelector('.nav-item')", "real account login", timeout=30)
    await user_safe_errors(browser)

    # Verify live VI <-> EN toggle, reload persistence, and zero horizontal overflow across 1440 / 390 / 320 in light & dark themes.
    await check(browser, 'document.documentElement.lang === "vi" && Boolean(document.querySelector(\'[data-testid="spatial-map-rail"]\'))', "default Vietnamese locale and Spatial Map Rail active on /")
    await check(browser, '''(() => {
        const tabs = [...document.querySelectorAll(".ant-segmented-item-label")].map(n => n.textContent.trim());
        return tabs.includes("Đề xuất") && !tabs.includes("Mới nhất");
    })()''', "#272 default feed tab is named Đề xuất, not Mới nhất")
    await switch_locale(browser, "en")
    await poll(browser, 'document.documentElement.lang === "en" && localStorage.getItem("vibesocial.locale") === "en"', "live switch to English updates document lang and storage")
    await browser.send("Page.reload")
    await poll(browser, 'document.readyState === "complete" && document.documentElement.lang === "en" && Boolean(document.querySelector(".nav-item"))', "English locale persists across reload", timeout=30)
    await switch_locale(browser, "vi")
    await poll(browser, 'document.documentElement.lang === "vi" && localStorage.getItem("vibesocial.locale") === "vi"', "live switch back to Vietnamese works")

    # Verify Dark theme toggle persists across full reload (no mount useEffect clobber)
    await set_theme(browser, "light")
    await set_theme(browser, "dark")
    await poll(browser, 'document.documentElement.dataset.theme === "dark" && localStorage.getItem("vibesocial.theme.mode") === "dark"', "dark theme activates cleanly")
    await browser.send("Page.reload")
    await poll(browser, 'document.readyState === "complete" && document.documentElement.dataset.theme === "dark" && document.documentElement.classList.contains("dark")', "dark theme persists across full page reload", timeout=30)
    await set_theme(browser, "light")
    await poll(browser, 'document.documentElement.dataset.theme === "light"', "light theme restores cleanly")

    try:
        for theme_name in ("light", "dark"):
            await browser.evaluate(f"document.documentElement.setAttribute('data-theme', {json.dumps(theme_name)})")
            for width, height, mobile in ((1440, 900, False), (1024, 768, False), (768, 1024, True), (390, 844, True), (320, 640, True)):
                await browser.send("Emulation.setDeviceMetricsOverride", {
                    "width": width, "height": height, "deviceScaleFactor": 1, "mobile": mobile,
                })
                profile_sel = '.pill-dock [data-testid="account-menu-trigger"]'
                await check(
                    browser,
                    f"window.innerWidth === {width} && document.documentElement.scrollWidth <= window.innerWidth && (document.querySelector({json.dumps(profile_sel)})?.getBoundingClientRect().width || 0) > 0",
                    f"zero horizontal overflow and visible profile dock at {width}x{height} in {theme_name} theme",
                )
                if not mobile:
                    await check(
                        browser,
                        """(() => {
                            const nav = document.querySelector('#navMenu');
                            const rail = document.querySelector('.social-left-rail');
                            const items = [...nav.querySelectorAll('.nav-item')];
                            const create = document.querySelector('.left-rail-create').getBoundingClientRect();
                            return nav.scrollWidth <= nav.clientWidth && rail.scrollWidth <= rail.clientWidth
                                && items.length >= 6
                                && items.every(el => el.getBoundingClientRect().height >= 44 && getComputedStyle(el).fontSize === '15px')
                                && nav.getBoundingClientRect().bottom <= create.top && create.bottom <= innerHeight;
                        })()""",
                        f"left rail nav is 44px+ and unclipped with the create button in view at {width}x{height} in {theme_name} theme",
                    )
                    await check(
                        browser,
                        """(() => {
                            const rail = document.querySelector('[data-testid="spatial-map-rail"]');
                            return !rail.querySelector('.leaflet-container, [data-testid="spatial-write-review-btn"]')
                                && Boolean(rail.querySelector('[data-testid="rail-assistant-link"][href="/assistant"]'))
                                && [...rail.querySelectorAll('*')].every(el => el.getBoundingClientRect().right <= rail.getBoundingClientRect().right + 1);
                        })()""",
                        f"right rail has no embedded map and no overflow at {width}x{height} in {theme_name} theme",
                    )
                if screenshot_dir := os.environ.get("RAIL_SCREENSHOT_DIR"):
                    Path(screenshot_dir).mkdir(parents=True, exist_ok=True)
                    await browser.capture(Path(screenshot_dir) / f"feed_{width}_{theme_name}.png")
    finally:
        await browser.evaluate("document.documentElement.setAttribute('data-theme', 'light')")
        await browser.send("Emulation.setDeviceMetricsOverride", {
            "width": 1440, "height": 900, "deviceScaleFactor": 1, "mobile": False,
        })

    await navigate(browser, "/profile/edit", '[data-form="profile-edit"]')
    previous_document = await browser.evaluate("performance.timeOrigin")
    await browser.send("Page.reload")
    await check(browser, f"performance.timeOrigin !== {json.dumps(previous_document)} && " + "document.querySelector('[name=\"name\"]')?.value === 'Thiên Sơn' && document.querySelector('[name=\"bio\"]')?.value === 'Hồ sơ từ backend' && document.querySelector('[name=\"location\"]')?.value === 'TP. Hồ Chí Minh'", "direct profile edit reload hydrates existing profile fields", timeout=30)
    await input_text(browser, '[name="name"]', "Thiên Sơn đã cập nhật")
    control("/__test/fail-next", {"path": "/api/users/me", "method": "PUT", "message": "Profile save failed"})
    await submit(browser, '[data-form="profile-edit"]')
    await check(browser, "document.querySelector('[data-form=\"profile-edit\"] [role=\"alert\"]')?.textContent.includes('tạm gián đoạn') && !document.body.textContent.includes('Profile save failed')", "profile API failure is visible without the raw server text")
    await check(browser, "document.querySelector('[name=\"name\"]').value === 'Thiên Sơn đã cập nhật'", "profile draft survives failed save")
    assert next(p for p in control("/__test/state")["profiles"] if p["id"] == "user-1")["fullName"] == "Thiên Sơn"
    await submit(browser, '[data-form="profile-edit"]')
    await server_check(lambda state: next(p for p in state["profiles"] if p["id"] == "user-1")["fullName"] == "Thiên Sơn đã cập nhật", "profile saved to backend")
    await server_check(lambda state: next(p for p in state["profiles"] if p["id"] == "user-1")["bio"] == "Hồ sơ từ backend" and next(p for p in state["profiles"] if p["id"] == "user-1")["location"] == "TP. Hồ Chí Minh", "editing name preserves existing bio and location")

    await navigate(browser, "/profile/user-2", ".profile-heading")
    await check(browser, "document.querySelector('.profile-heading h2').textContent === 'Bạn Kiểm Thử'", "profile resolves backend ID")
    await check(browser, "Boolean(document.querySelector('.profile-heading a[href=\"/messages/user-2\"]'))", "profile message link uses user ID")
    await server_check(lambda state: any(r["path"] == "/api/posts/author/user-2" for r in state["requests"]), "deep profile loads author posts")

    # The Java message DTO carries shared posts as URL text, without sharedPost metadata.
    await navigate(browser, "/messages/user-2", '[data-form="message"]')
    await check(browser, "[...document.querySelectorAll('.message-bubble')].some(el => el.textContent.includes('Tin nhắn từ backend'))", "chat history loaded from backend")
    chat_texts = [BASE_URL + "/post/post-1", "javascript:alert('chat-link')", "https://example.test/post/post-1", '<img src=x onerror="alert(1)">']
    for text in chat_texts:
        await poll(browser, "!document.querySelector('[name=\"message\"]').disabled", "message sender ready")
        await input_text(browser, '[name="message"]', text)
        await submit(browser, '[data-form="message"]')
        await check(browser, "document.querySelector('[name=\"message\"]').value === ''", "message confirmed by STOMP echo")
        await server_check(lambda state, text=text: any(m["content"] == text for m in state["messages"]), "message text persisted by backend")
    await navigate(browser, "/messages/user-2", '[data-form="message"]')
    await check(browser, "Boolean(document.querySelector('.chat-history a[href=\"/post/post-1\"]'))", "shared post URL becomes clickable after history reload")
    await check(browser, "document.querySelectorAll('.chat-history a').length === 1 && !document.querySelector('.chat-history img') && " + json.dumps(chat_texts[1:]) + ".every(text => [...document.querySelectorAll('.message-bubble p')].some(el => el.textContent === text))", "external, javascript and HTML messages remain escaped plain text")
    await click(browser, '.chat-history a[href="/post/post-1"]')
    await check(browser, "location.pathname === '/post/post-1' && document.querySelector('#postpost-1 [data-post-text]')?.textContent.trim() === 'Bài viết từ backend'", "shared message opens loaded post detail", timeout=30)

    await navigate(browser, "/friends/requests", '[data-action="accept"][data-value="user-3"]')
    await friends_layout(browser, "/friends/requests")
    await navigate(browser, "/friends/requests", '[data-action="accept"][data-value="user-3"]')
    await click(browser, '[data-action="accept"][data-value="user-3"]')
    await server_check(lambda state: any(r["path"] == "/api/users/friend-requests/friendship-1/accept" and r["method"] == "PUT" and 200 <= r["status"] < 300 for r in state["requests"]), "accept request uses server friendship ID")

    await navigate(browser, "/notifications", '[data-notification="notification-1"]')
    await click(browser, "[data-notifications-read-all]")
    await server_check(lambda state: any(r["method"] == "PUT" and r["path"] in ("/api/notifications/read-all", "/api/notifications/notification-1/read") and 200 <= r["status"] < 300 for r in state["requests"]), "notification read persists server ID")

    # #270: a failed load is not an empty list. Each region reports its own failure and can be retried alone.
    empty_copy = "(document.querySelector('.person-list')?.textContent || '')"
    before = failed_count("/api/users/me/friends")
    arm_failures("/api/users/me/friends")
    await navigate(browser, "/friends", '[data-testid="friends-load-error"]')
    await wait_failed("/api/users/me/friends", before)
    await check(browser, f"!{empty_copy}.includes('Danh sách hiện đang trống') && document.querySelector('[data-testid=\"friends-load-error\"]').textContent.includes('Chưa tải được danh sách bạn bè')", "failed friends load shows an error, not the empty list")
    await set_theme(browser, "dark")
    await set_theme(browser, "light")
    await click(browser, 'a[href="/friends/requests"]')
    await check(browser, "location.pathname === '/friends/requests' && !document.querySelector('[data-testid=\"friends-load-error\"]') && document.querySelector('.person-list').textContent.includes('Không có lời mời mới')", "friends failure leaves the loaded requests region intact")
    await click(browser, 'a[href="/friends"]')
    await click(browser, '[data-testid="friends-load-error-retry"]')
    await check(browser, "!document.querySelector('[data-testid=\"friends-load-error\"]') && document.querySelector('.person-list').textContent.includes('Bạn Kiểm Thử')", "retry reloads the friends region only")

    before = failed_count("/api/users/me/friend-requests")
    arm_failures("/api/users/me/friend-requests")
    await navigate(browser, "/friends/requests", '[data-testid="friends-load-error"]')
    await wait_failed("/api/users/me/friend-requests", before)
    await check(browser, f"!{empty_copy}.includes('Không có lời mời mới')", "failed requests load does not claim there are no requests")
    await click(browser, '[data-testid="friends-load-error-retry"]')
    await check(browser, f"!document.querySelector('[data-testid=\"friends-load-error\"]') && {empty_copy}.includes('Không có lời mời mới')", "retry that returns an empty list shows the real empty state")

    await navigate(browser, "/friends/suggestions", '[data-search]')
    arm_failures("/api/users/search", 1)
    await input_text(browser, "[data-search]", "Bạn")
    await check(browser, "document.querySelector('[data-testid=\"friends-search-error\"]') !== null && !document.body.textContent.includes('Không tìm thấy kết quả')", "failed people search is not reported as no results")
    searches = sum(r["path"] == "/api/users/search" for r in control("/__test/state")["requests"])
    await click(browser, '[data-testid="friends-search-error-retry"]')
    await server_check(lambda state: [r["query"].get("q") for r in state["requests"] if r["path"] == "/api/users/search"][-2:] == ["Bạn", "Bạn"] and sum(r["path"] == "/api/users/search" for r in state["requests"]) == searches + 1, "search retry repeats the same keyword")
    await check(browser, "!document.querySelector('[data-testid=\"friends-search-error\"]') && document.querySelector('[data-search]').value === 'Bạn'", "search retry clears the error and keeps the keyword")

    before = failed_count("/api/notifications/me")
    arm_failures("/api/notifications/me")
    await navigate(browser, "/notifications", '[data-testid="notifications-load-error"]')
    await wait_failed("/api/notifications/me", before)
    await check(browser, "!document.body.textContent.includes('Bạn đã xem hết thông báo') && !document.body.textContent.includes('Bạn chưa có thông báo nào')", "failed notifications load never says everything is read")
    await click(browser, '[data-notification-filter="unread"]')
    await click(browser, '[data-testid="notifications-load-error-retry"]')
    await check(browser, "!document.querySelector('[data-testid=\"notifications-load-error\"]') && document.querySelector('[data-notification-filter=\"unread\"]').getAttribute('aria-pressed') === 'true'", "notifications retry keeps the selected filter")
    for theme_name in ("light", "dark"):
        await set_theme(browser, theme_name)

    # Composer modal outside feed: PlaceTargetPicker must stack above AntModal and receive real pointer events.
    control("/__test/seed-place", {
        "place": {
            "id": "place-modal-1",
            "name": "Cà phê Modal Test",
            "primaryCategoryId": "cafe",
            "secondaryCategoryIds": [],
            "businessStatus": "ACTIVE",
            "recordStatus": "ACTIVE",
            "location": {
                "address": "10 Lê Lợi, Q.1, TP.HCM",
                "latitude": 10.7769,
                "longitude": 106.7009,
            },
        }
    })
    await navigate(browser, "/settings", '[data-form="settings"]')
    await check(browser, '''document.documentElement.scrollWidth <= window.innerWidth && !document.querySelector('[data-form="settings"]').textContent.includes("Áp dụng ngay trên trình duyệt này")''', "#272 settings has no horizontal overflow and dropped repeated hints")
    await click(browser, '[data-testid="dock-new-experience"]')
    await poll(browser, 'document.querySelector(\'[data-testid="composer-modal"] #shareTextInput\') !== null', "composer modal opens from dock outside feed")
    await click(browser, '[data-testid="composer-modal"] button[aria-label^="Chọn địa điểm"], [data-testid="composer-modal"] button[aria-label^="Choose place"]')
    await poll(browser, 'document.querySelector(".place-target-dialog #placeTargetSearch") !== null', "place picker opens from composer modal")
    await check(
        browser,
        """(() => {
            const input = document.querySelector(".place-target-dialog #placeTargetSearch");
            if (!input) return false;
            const rect = input.getBoundingClientRect();
            const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
            return Boolean(hit && hit.closest(".place-target-dialog"));
        })()""",
        "place picker stacks above composer modal and receives pointer events",
    )
    await input_text(browser, ".place-target-dialog #placeTargetSearch", "Cà phê")
    await poll(browser, 'document.querySelector(".place-target-dialog button[data-place-id]") !== null', "place picker lists matching places")
    await click(browser, ".place-target-dialog button[data-place-id]")
    await poll(browser, 'document.querySelector(".place-target-dialog") === null && document.querySelector(\'[data-testid="composer-modal"] .preview-open-btn\') !== null', "selected place attaches back into composer modal")
    # SE214-273: unfriend from /friends asks first, sends one DELETE, and a failure is retryable.
    await friends_layout(browser, "/friends")
    def deletes(state):
        return [r for r in state["requests"] if r["path"] == "/api/users/friends/user-2" and r["method"] == "DELETE"]
    ROW = '[data-action="unfriend"][data-value="user-2"]'
    DLG = '[data-testid="friends-unfriend-dialog"]'
    await navigate(browser, "/friends", ROW)
    await click(browser, ROW)
    await poll(browser, f'document.querySelector({json.dumps(DLG)})?.textContent.includes("Bạn Kiểm Thử")', "unfriend confirmation names the person")
    await click(browser, DLG + ' button.secondary-btn')
    await poll(browser, f'!document.querySelector({json.dumps(DLG)}) && document.activeElement === document.querySelector({json.dumps(ROW)})', "cancel closes and returns focus to the row button")
    await click(browser, ROW)
    await poll(browser, f'document.querySelector({json.dumps(DLG)})', "confirmation reopens")
    await escape(browser)
    await poll(browser, f'!document.querySelector({json.dumps(DLG)})', "Esc closes the confirmation")
    await check(browser, "true", "cancel and Esc send no DELETE")
    assert not deletes(control("/__test/state")), "no DELETE after cancel/Esc"
    # Failure keeps the friend, shows one error, and retry succeeds.
    control("/__test/fail-next", {"path": "/api/users/friends/user-2", "method": "DELETE", "message": "Lỗi thử nghiệm"})
    await click(browser, ROW)
    await click(browser, DLG + ' [data-action="confirm-unfriend"]')
    await poll(browser, f'document.querySelectorAll({json.dumps(DLG)} + " [role=alert]").length === 1', "failed unfriend shows one error in the dialog")
    await check(browser, f'document.querySelector({json.dumps(ROW)}) !== null && document.querySelector({json.dumps(DLG)}) !== null', "failed unfriend keeps the friend and the dialog")
    # Fast double click on confirm: one DELETE only.
    await browser.evaluate(f'(() => {{ const b = document.querySelector({json.dumps(DLG + " [data-action=confirm-unfriend]")}); b.click(); b.click(); }})()')
    await poll(browser, f'document.querySelector({json.dumps(ROW)}) === null && !document.querySelector({json.dumps(DLG)})', "retry succeeds, friend leaves the list")
    state = await server_check(lambda st: len(deletes(st)) >= 2, "failed attempt and retry both reached the Backend")
    assert len(deletes(state)) == 2, "double click sent exactly one DELETE for the retry"
    await navigate(browser, "/profile/user-2", '[data-action="friend-request"]')
    await check(browser, 'document.querySelector(\'[data-action="unfriend"]\') === null', "profile shows the new relationship")
    for route in ("/friends/suggestions", "/friends/following", "/friends/blocked"):
        await friends_layout(browser, route)
