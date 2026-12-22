"""Real HTTP fixture regressions. Imported by the connected-browser runner."""
import asyncio
import json
import os
import urllib.request

from test_next import BASE_URL, click, input_text, poll, escape
from connected_ui_helpers import expect_single_safe_error, offline, settle_toasts, switch_locale

FIXTURE = os.environ.get("FIXTURE_URL", "http://127.0.0.1:3399")


def control(path, body=None, token=None):
    request = urllib.request.Request(FIXTURE + path,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"Content-Type": "application/json", **({"Authorization": f"Bearer {token}"} if token else {})})
    with urllib.request.urlopen(request, timeout=10) as response:
        return json.load(response)


def fail(path, method="POST"):
    control("/__test/fail-next", {"path": path, "method": method,
        "status": 500, "message": f"Fixture: {method} {path} failed"})


MENU_ACTION_MAP = {
    "Save Post": "save",
    "Report": "report",
    "Edit Post": "edit",
    "Delete Post": "delete",
}


async def menu(browser, post_id, label):
    await click(browser, f'#post{post_id} .card-more-btn')
    await poll(browser, "document.querySelector('[role=menuitem]')", "post menu opens")
    action = MENU_ACTION_MAP.get(label, "")
    await browser.evaluate(
        f"([...document.querySelectorAll('[role=menuitem]')].find(el => "
        f"(el.dataset.menuAction && el.dataset.menuAction === {json.dumps(action)}) || "
        f"el.textContent.trim() === {json.dumps(label)})).click()"
    )


async def run(browser):
    await browser.send("Page.navigate", {"url": BASE_URL + "/login"})
    await poll(browser, "document.querySelector('#login-email')", "login form loads", 30)

    async def reload_login(lang):
        previous = await browser.evaluate("performance.timeOrigin")
        await browser.evaluate(f"localStorage.setItem('vibesocial.locale', '{lang}')")
        await browser.send("Page.reload")
        await poll(browser, f"performance.timeOrigin !== {json.dumps(previous)} && "
                   f"document.readyState === 'complete' && document.documentElement?.lang === '{lang}' && "
                   "document.querySelector('#login-email') && document.querySelector('#login-password')",
                   f"login page in {lang}", timeout=30)
        await input_text(browser, "#login-email", "son@example.test")
        await input_text(browser, "#login-password", "Passw0rd!test")

    # #271: no connection at login reads as such, once, in the chosen language, with no technical words.
    for lang, pattern in (("vi", "kết nối mạng"), ("en", "No connection")):
        await reload_login(lang)
        async with offline(browser):
            await click(browser, ".login-submit")
            await expect_single_safe_error(browser, f"offline login ({lang})", pattern)
    await reload_login("vi")
    fail("/api/auth/login")
    await click(browser, ".login-submit")
    await poll(browser, "document.querySelector('#login-error')", "HTTP login error is shown")
    await expect_single_safe_error(browser, "login 500 (vi)", "tạm gián đoạn")
    assert await browser.evaluate("document.querySelector('#login-password').value === 'Passw0rd!test' && location.pathname === '/login'")
    await click(browser, ".login-submit")
    await poll(browser, "document.querySelector('#postpost-1')", "server feed after login", 30)
    assert await browser.evaluate("document.querySelector('#postpost-1 [data-post-text]').textContent.trim() === 'Bài viết từ backend'")
    assert await browser.evaluate("document.querySelector('#postpost-1 .author-name').getAttribute('href') === '/profile/user-2'")
    print("PASS authenticated server feed, ID route and preserved failed-login form", flush=True)
    other_session = control("/api/auth/login", {"email": "friend@example.test", "password": "Passw0rd!test"})["data"]
    control("/api/comments", {"targetType": "POST", "targetId": "post-2", "content": "Comment by another author"}, other_session["accessToken"])
    await click(browser, '#postpost-2 [data-testid="post-comment-trigger"]')
    await poll(browser, "[...document.querySelectorAll('.comment-text')].some(el => el.textContent === 'Comment by another author')", "other author's comment loads")
    assert await browser.evaluate("!document.querySelector('[data-comment-author=\"Bạn Kiểm Thử\"] [data-action=delete-comment]')"), "post owner cannot delete another author's comment"
    await escape(browser)

    # #269: comments load page by page and replies only when a branch is opened.
    token = other_session["accessToken"]
    first = control("/api/comments", {"targetType": "POST", "targetId": "post-2", "content": "Seeded parent"}, token)
    parent_id = (first.get("data") or first)["id"]
    control("/api/comments", {"targetType": "POST", "targetId": "post-2", "content": "Seeded reply", "parentCommentId": parent_id}, token)
    for index in range(24):
        control("/api/comments", {"targetType": "POST", "targetId": "post-2", "content": f"Seeded bulk {index}"}, token)
    await click(browser, '#postpost-2 [data-testid="post-comment-trigger"]')
    await poll(browser, "document.querySelectorAll('[data-testid=comment-list] > [data-testid=comment-item]').length >= 20 && !!document.querySelector('[data-testid=comment-load-more]')", "first page of top-level comments with a load-more control")
    state = control("/__test/state")
    assert not any("/replies" in item["path"] for item in state["requests"][-60:]), "opening the dialog must not fetch replies"
    await click(browser, '[data-testid=comment-load-more]')
    await poll(browser, "document.querySelectorAll('[data-testid=comment-list] > [data-testid=comment-item]').length === 26", "load more shows the remaining comments")
    control("/__test/fail-next", {"path": f"/api/comments/{parent_id}/replies", "method": "GET", "status": 500, "message": "Fixture: replies failed"})
    await click(browser, f'[data-comment-id="{parent_id}"] [data-testid=comment-show-replies]')
    await poll(browser, f"document.querySelector('[data-comment-id=\"{parent_id}\"] [data-testid=comment-replies-error]')", "branch error is shown")
    assert await browser.evaluate("document.querySelectorAll('[data-testid=comment-list] > [data-testid=comment-item]').length === 26 && !document.querySelector('[data-testid=comment-list-error]') && !document.querySelector('.comment-empty')"), "a failed branch keeps loaded comments"
    await click(browser, f'[data-comment-id="{parent_id}"] [data-testid=comment-replies-error] button')
    await poll(browser, f"[...document.querySelectorAll('[data-comment-id=\"{parent_id}\"] .comment-text')].some(el => el.textContent === 'Seeded reply')", "branch retry loads the reply")
    shots = os.environ.get("COMMENT_SCREENSHOT_DIR")
    if shots:
        from pathlib import Path
        from connected_ui_helpers import set_theme
        Path(shots).mkdir(parents=True, exist_ok=True)
        for width, height, mobile in ((1440, 900, False), (390, 844, True)):
            await browser.send("Emulation.setDeviceMetricsOverride", {"width": width, "height": height, "deviceScaleFactor": 1, "mobile": mobile})
            for theme in ("light", "dark"):
                await set_theme(browser, theme)
                await browser.capture(Path(shots) / f"comments-{theme}-{width}.png")
        await set_theme(browser, "light")
        await browser.send("Emulation.setDeviceMetricsOverride", {"width": 1440, "height": 900, "deviceScaleFactor": 1, "mobile": False})
    await escape(browser)
    print("PASS comments paged, replies on demand, branch retry", flush=True)

    control("/__test/seed-place", {"place": {
        "id": "place-1", "name": "Cà phê Góc Sân", "primaryCategoryId": "cafe", "secondaryCategoryIds": [],
        "businessStatus": "ACTIVE", "recordStatus": "ACTIVE",
        "location": {"address": "227 Nguyễn Văn Cừ", "latitude": 10.77, "longitude": 106.66},
    }})
    await click(browser, "#composerToggle")
    await poll(browser, "document.querySelector('#composerPanel')?.getClientRects().length > 0", "composer opens")
    await click(browser, "#placeTargetBtn")
    await poll(browser, "document.querySelector('#placeTargetSearch') !== null", "place picker opens")
    await input_text(browser, "#placeTargetSearch", "Góc Sân")
    await poll(browser, "document.querySelector('[data-place-id=\"place-1\"]') !== null", "seeded place is searchable", 15)
    await click(browser, '[data-place-id="place-1"]')
    await poll(browser, "document.querySelector('[aria-label^=\"Đổi địa điểm\"]') !== null", "composer binds the place", 15)
    await input_text(browser, "#shareTextInput", "Line one")
    await browser.evaluate("document.querySelector('#shareTextInput').focus()")
    for event_type in ("keyDown", "keyUp"):
        await browser.send("Input.dispatchKeyEvent", {
            "type": event_type, "key": "Enter", "code": "Enter", "windowsVirtualKeyCode": 13,
            **({"text": "\r", "unmodifiedText": "\r"} if event_type == "keyDown" else {}),
        })
    await poll(browser, "document.querySelector('#shareTextInput').value.includes('\\n')", "plain Enter inserts newline without submitting")
    await input_text(browser, "#shareTextInput", "Fixture post draft")
    fail("/api/posts")
    await click(browser, "#sendPostBtn")
    await poll(browser, "document.querySelector('#composerSubmitError')?.textContent.trim() && !document.querySelector('#sendPostBtn').disabled", "post error is visible")
    await expect_single_safe_error(browser, "post 500 (vi)", "tạm gián đoạn")
    assert await browser.evaluate("document.querySelector('#shareTextInput').value === 'Fixture post draft'")
    await click(browser, "#sendPostBtn")
    await poll(browser, "document.querySelector('#shareTextInput').value === '' && [...document.querySelectorAll('[data-post-text]')].some(el => el.textContent.trim() === 'Fixture post draft')", "retry publishes draft")
    print("PASS create-post HTTP failure preserves draft, successful retry clears it", flush=True)

    control("/__test/fail-next", {"path": "/api/feed/me", "method": "GET", "status": 401, "message": "expired access token"})
    control("/__test/fail-next", {"path": "/api/auth/refresh", "method": "POST", "status": 503, "message": "temporary auth outage"})
    await browser.send("Page.reload")
    await poll(browser, "document.readyState === 'complete'", "reload completes")
    await poll(browser, "Boolean(sessionStorage.getItem('vibesocial.session.v1'))", "temporary refresh outage preserves persisted session")
    for _ in range(100):
        state = control("/__test/state")
        if any(item["path"] == "/api/auth/refresh" and item["status"] == 503 for item in state["requests"]):
            break
        await asyncio.sleep(.05)
    assert any(item["path"] == "/api/auth/refresh" and item["status"] == 503 for item in state["requests"]), "refresh outage must be exercised after reload"
    await browser.send("Page.reload")
    await poll(browser, "document.readyState === 'complete' && [...document.querySelectorAll('[data-post-text]')].some(el => el.textContent.trim() === 'Fixture post draft')", "persisted session reloads feed and previously created post")
    assert await browser.evaluate("Boolean(sessionStorage.getItem('vibesocial.session.v1'))")
    print("PASS login, create post, reload through temporary refresh outage, then reload successfully", flush=True)

    await click(browser, '#postpost-1 [data-testid="post-comment-trigger"]')
    await poll(browser, "document.querySelector('.comment-input') && !document.querySelector('.comment-input').disabled", "comments load")
    await input_text(browser, ".comment-input", "Fixture comment draft")
    fail("/api/comments")
    await click(browser, ".comment-send-btn")
    await poll(browser, "document.querySelector('[role=dialog] [role=alert]')", "comment error is visible")
    await expect_single_safe_error(browser, "comment 500 (vi)", "tạm gián đoạn")
    assert await browser.evaluate("document.querySelector('.comment-input').value === 'Fixture comment draft'")
    await click(browser, "[role=dialog] [role=alert] button")
    await poll(browser, "document.querySelector('.comment-input').value === '' && [...document.querySelectorAll('.comment-text')].some(el => el.textContent === 'Fixture comment draft')", "Retry button resends the failed comment")
    # #271: sending a comment with no connection shows one clear message and keeps the draft for retry.
    await input_text(browser, ".comment-input", "Offline comment draft")
    async with offline(browser):
        await click(browser, ".comment-send-btn")
        await expect_single_safe_error(browser, "offline comment (vi)", "kết nối mạng")
    assert await browser.evaluate("document.querySelector('.comment-input').value === 'Offline comment draft'"), "offline send keeps the draft"
    await click(browser, "[role=dialog] [role=alert] button")
    await poll(browser, "document.querySelector('.comment-input').value === '' && [...document.querySelectorAll('.comment-text')].some(el => el.textContent === 'Offline comment draft')", "retry after reconnecting sends the comment")
    state = control("/__test/state")
    assert len([i for i in state["requests"] if i["method"] == "POST" and i["path"] == "/api/comments" and i["body"]["content"] == "Fixture comment draft" and i["status"] == 201]) == 1, "retry commits exactly once"
    await input_text(browser, ".comment-input", "Committed comment despite refresh failure")
    fail("/api/comments", "GET")
    await click(browser, ".comment-send-btn")
    await poll(browser, "document.querySelector('.comment-input').value === '' || (!document.querySelector('.comment-send-btn').disabled && document.querySelector('[role=dialog] [role=alert]'))", "committed comment submission settles after refresh failure")
    for _ in range(100):
        state = control("/__test/state")
        if any(item["method"] == "GET" and item["path"] == "/api/comments" and item["status"] == 500 for item in state["requests"]):
            break
        await asyncio.sleep(.05)
    writes = [item for item in state["requests"] if item["method"] == "POST" and item["path"] == "/api/comments" and item["body"]["content"] == "Committed comment despite refresh failure"]
    assert len(writes) == 1 and writes[0]["status"] == 201, "comment must be committed exactly once"
    assert any(item["method"] == "GET" and item["path"] == "/api/comments" and item["status"] == 500 for item in state["requests"]), "follow-up comments GET must exercise refresh failure"
    assert await browser.evaluate("document.querySelector('.comment-input').value === ''"), "committed comment must clear the draft even when follow-up GET fails; retaining it invites a duplicate retry"
    assert await browser.evaluate("[...document.querySelectorAll('.comment-text')].filter(el => el.textContent === 'Committed comment despite refresh failure').length === 1"), "POST response must remain visible after refresh failure"
    assert not await browser.evaluate("Boolean(document.querySelector('[role=dialog] [role=alert]'))"), "a committed comment must not be reported as a failed save"
    await escape(browser)
    print("PASS comment HTTP failure/retry, committed-write refresh failure and author-only delete control", flush=True)

    await switch_locale(browser, "en")
    await click(browser, '#postpost-1 [data-testid="post-comment-trigger"]')
    await poll(browser, "document.querySelector('.comment-input') && !document.querySelector('.comment-input').disabled", "comments load (en)")
    await input_text(browser, ".comment-input", "Offline comment in English")
    async with offline(browser):
        await click(browser, ".comment-send-btn")
        await expect_single_safe_error(browser, "offline comment (en)", "No connection")
    await click(browser, "[role=dialog] [role=alert] button")
    await poll(browser, "document.querySelector('.comment-input').value === ''", "retry sends the English comment")
    await input_text(browser, ".comment-input", "Comment 500 in English")
    fail("/api/comments")
    await click(browser, ".comment-send-btn")
    await expect_single_safe_error(browser, "comment 500 (en)", "temporarily unavailable")
    await click(browser, "[role=dialog] [role=alert] button")
    await poll(browser, "document.querySelector('.comment-input').value === ''", "retry sends the second English comment")
    await escape(browser)
    await switch_locale(browser, "vi")
    await poll(browser, "document.documentElement.lang === 'vi' && document.querySelector('#postpost-1 [data-testid=post-react]')", "feed is back in Vietnamese", 30)

    before = int(await browser.evaluate("document.querySelector('#postpost-1 [data-testid=post-react]').dataset.likes"))
    await click(browser, "#postpost-1 [data-testid=post-react]")
    await poll(browser, "document.querySelector('#postpost-1 [data-testid=post-react]').dataset.reaction === 'love'", "server reaction saved")
    assert int(await browser.evaluate("document.querySelector('#postpost-1 [data-testid=post-react]').dataset.likes")) == before + 1
    await click(browser, "#postpost-1 [data-testid=post-react]")
    await poll(browser, "document.querySelector('#postpost-1 [data-testid=post-react]').dataset.reaction === ''", "same reaction removes it")
    assert int(await browser.evaluate("document.querySelector('#postpost-1 [data-testid=post-react]').dataset.likes")) == before
    fail("/api/reactions/summary", "GET")
    await click(browser, "#postpost-1 [data-testid=post-react]")
    await poll(browser, "document.querySelector('#postpost-1 [data-testid=post-react]').dataset.reaction === 'love' || document.querySelector('.toast')?.textContent.includes('Fixture: GET /api/reactions/summary failed')", "committed reaction settles after summary failure")
    for _ in range(100):
        state = control("/__test/state")
        if any(item["method"] == "GET" and item["path"] == "/api/reactions/summary" and item["status"] == 500 for item in state["requests"]):
            break
        await asyncio.sleep(.05)
    assert len([item for item in state["reactions"] if item["targetType"] == "POST" and item["targetId"] == "post-1" and item["userId"] == "user-1"]) == 1, "successful reaction must exist once on server"
    assert any(item["method"] == "GET" and item["path"] == "/api/reactions/summary" and item["status"] == 500 for item in state["requests"]), "summary GET failure must be exercised"
    assert await browser.evaluate("document.querySelector('#postpost-1 [data-testid=post-react]').dataset.reaction === 'love'"), "successful reaction PUT must remain selected when summary GET fails"
    assert int(await browser.evaluate("document.querySelector('#postpost-1 [data-testid=post-react]').dataset.likes")) == before + 1
    assert not await browser.evaluate("document.querySelector('.toast')?.textContent.includes('Fixture: GET /api/reactions/summary failed')"), "a committed reaction must not be reported as a failed save"
    await menu(browser, "post-1", "Save Post")
    await poll(browser, "!document.querySelector('[role=menu]') && !document.querySelector('#postpost-1 .card-more-btn').disabled", "save finishes and menu closes")
    await menu(browser, "post-1", "Report")
    await input_text(browser, 'select[name="reason"]', "SPAM")
    await input_text(browser, 'textarea[name="details"]', "Fixture report")
    await click(browser, '[role="dialog"] button[type="submit"]')
    await poll(browser, "!document.querySelector('[role=dialog]')", "successful report closes")
    print("PASS reaction server counts, reaction removal, saved/report requests", flush=True)

    await menu(browser, "post-2", "Edit Post")
    edit_selector = '[data-testid="edit-post-textarea"], [aria-label="Chỉnh sửa nội dung bài viết"], [aria-label="Edit post text"]'
    await input_text(browser, edit_selector, "Fixture edited post")
    await settle_toasts(browser)
    fail("/api/posts/post-2", "PUT")
    await click(browser, '[data-testid="save-post-edit"]')
    await poll(browser, "document.querySelector('[role=dialog] [role=alert]')", "edit error is visible")
    await expect_single_safe_error(browser, "edit post 500 (vi)", "tạm gián đoạn")
    assert await browser.evaluate(f"document.querySelector({json.dumps(edit_selector)}).value === 'Fixture edited post'")
    await click(browser, '[data-testid="save-post-edit"]')
    await poll(browser, "!document.querySelector('[role=dialog]') && document.querySelector('#postpost-2 [data-post-text]').textContent === 'Fixture edited post'", "edit succeeds after retry")
    await menu(browser, "post-2", "Delete Post")
    await settle_toasts(browser)
    fail("/api/posts/post-2", "DELETE")
    await click(browser, '[data-testid="delete-post-confirm"]')
    await expect_single_safe_error(browser, "delete post 500 (vi)", "tạm gián đoạn")
    await click(browser, '[data-testid="delete-post-confirm"]')
    await poll(browser, "!document.querySelector('#postpost-2')", "server delete removes post")

    # #270: a failed feed load is an error with Retry, not "no posts match".
    before = sum(r["path"] == "/api/feed/me" and r["status"] >= 500 for r in control("/__test/state")["requests"])
    fail("/api/feed/me", "GET")
    fail("/api/feed/me", "GET")
    await browser.send("Page.navigate", {"url": BASE_URL + "/"})
    await poll(browser, "document.querySelector('[data-testid=\"feed-load-error\"]')", "failed feed load shows an error", 30)
    deadline = asyncio.get_running_loop().time() + 8
    while sum(r["path"] == "/api/feed/me" and r["status"] >= 500 for r in control("/__test/state")["requests"]) < before + 2:
        assert asyncio.get_running_loop().time() < deadline, "feed failed twice"
        await asyncio.sleep(.1)
    assert await browser.evaluate("!document.querySelector('[data-feed-empty]') && !document.body.textContent.includes('Chưa có bài viết nào phù hợp')"), "failed feed is not shown as empty"
    await click(browser, '[data-testid="feed-load-error-retry"]')
    await poll(browser, "!document.querySelector('[data-testid=\"feed-load-error\"]') && document.querySelector('[data-feed-post-id]')", "feed retry loads the posts", 15)

    await browser.send("Page.navigate", {"url": BASE_URL + "/post/post-1"})
    await poll(browser, "document.querySelector('#postpost-1')", "deep link loads through API", 30)
    requests = control("/__test/state")["requests"]
    expected = [("POST", "/api/posts"), ("POST", "/api/comments"),
        ("PUT", "/api/reactions"), ("DELETE", "/api/reactions"),
        ("PUT", "/api/saved"), ("POST", "/api/moderation/reports"),
        ("PUT", "/api/posts/post-2"), ("DELETE", "/api/posts/post-2"),
        ("GET", "/api/posts/post-1")]
    for method, path in expected:
        assert any(item["method"] == method and item["path"] == path and 200 <= item["status"] < 300 for item in requests), (method, path)
    report = next(item for item in reversed(requests) if item["path"] == "/api/moderation/reports")
    assert report["body"]["targetId"] == "post-1" and report["body"]["reason"] == "SPAM"
    comment_writes = [item for item in requests if item["method"] == "POST" and item["path"] == "/api/comments"]
    assert comment_writes and all("targetOwnerId" not in item["body"] for item in comment_writes), "comment writes must not send the post owner"
    print("PASS edit failure/retry, delete and direct post fetch; HTTP request audit", flush=True)
