"""Connected screens regressions, invoked by test_backend_integration.py.

Uses actual forms, HTTP fixture mutations, and the existing CDP transport.
No React internals or browser session/storage seeding.
"""
import asyncio
import json
import os
import urllib.request

from test_next import BASE_URL, check, click, input_text, poll, submit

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


async def navigate(browser, route, selector):
    previous_document = await browser.evaluate("performance.timeOrigin")
    await browser.send("Page.navigate", {"url": BASE_URL + route})
    await poll(browser, f"performance.timeOrigin !== {json.dumps(previous_document)} && location.pathname === {json.dumps(route)} && document.querySelector({json.dumps(selector)}) !== null", "open " + route, timeout=30)


async def run(browser):
    await navigate(browser, "/login", "#login-email")
    await click(browser, '[aria-label="Hiện mật khẩu"]')
    await check(browser, 'document.querySelector("#login-password").type === "text"', "login controls hydrated")
    await input_text(browser, "#login-email", "son@example.test")
    await input_text(browser, "#login-password", "Passw0rd!test")
    await submit(browser, ".login-form")
    await poll(browser, "location.pathname === '/' && document.querySelector('.nav-item')", "real account login", timeout=30)

    await navigate(browser, "/settings", '[data-form="settings"]')
    previous_document = await browser.evaluate("performance.timeOrigin")
    await browser.send("Page.reload")
    await check(browser, f"performance.timeOrigin !== {json.dumps(previous_document)} && " + "document.querySelector('[name=\"name\"]')?.value === 'Thiên Sơn' && document.querySelector('[name=\"bio\"]')?.value === 'Hồ sơ từ backend' && document.querySelector('[name=\"location\"]')?.value === 'TP. Hồ Chí Minh'", "direct settings reload hydrates existing profile fields", timeout=30)
    await input_text(browser, '[name="name"]', "Thiên Sơn đã cập nhật")
    control("/__test/fail-next", {"path": "/api/users/me", "method": "PUT", "message": "Profile save failed"})
    await submit(browser, '[data-form="settings"]')
    await check(browser, "(() => { const t = document.querySelector('[data-form=\"settings\"] [role=\"alert\"]')?.textContent || ''; return t.includes('tạm gián đoạn') && !t.includes('Profile save failed'); })()", "user-safe profile API failure is visible")
    await check(browser, "document.querySelector('[name=\"name\"]').value === 'Thiên Sơn đã cập nhật'", "profile draft survives failed save")
    assert next(p for p in control("/__test/state")["profiles"] if p["id"] == "user-1")["fullName"] == "Thiên Sơn"
    await submit(browser, '[data-form="settings"]')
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
        await click(browser, '[data-form="message"] button[type="submit"]')
        await check(browser, "document.querySelector('[name=\"message\"]').value === ''", "message confirmed by STOMP echo")
        await server_check(lambda state, text=text: any(m["content"] == text for m in state["messages"]), "message text persisted by backend")
    await navigate(browser, "/messages/user-2", '[data-form="message"]')
    await check(browser, "Boolean(document.querySelector('.chat-history a[href=\"/post/post-1\"]'))", "shared post URL becomes clickable after history reload")
    await check(browser, "document.querySelectorAll('.chat-history a').length === 1 && !document.querySelector('.chat-history img') && " + json.dumps(chat_texts[1:]) + ".every(text => [...document.querySelectorAll('.message-bubble p')].some(el => el.textContent === text))", "external, javascript and HTML messages remain escaped plain text")
    await click(browser, '.chat-history a[href="/post/post-1"]')
    await check(browser, "location.pathname === '/post/post-1' && document.querySelector('#postpost-1 [data-post-text]')?.textContent.trim() === 'Bài viết từ backend'", "shared message opens loaded post detail", timeout=30)

    await navigate(browser, "/friends/requests", '[data-action="accept"][data-value="user-3"]')
    await click(browser, '[data-action="accept"][data-value="user-3"]')
    await server_check(lambda state: any(r["path"] == "/api/users/friend-requests/friendship-1/accept" and r["method"] == "PUT" and 200 <= r["status"] < 300 for r in state["requests"]), "accept request uses server friendship ID")

    await navigate(browser, "/notifications", '[data-notification="notification-1"]')
    await click(browser, "[data-notifications-read-all]")
    await server_check(lambda state: any(r["method"] == "PUT" and r["path"] in ("/api/notifications/read-all", "/api/notifications/notification-1/read") and 200 <= r["status"] < 300 for r in state["requests"]), "notification read persists server ID")

