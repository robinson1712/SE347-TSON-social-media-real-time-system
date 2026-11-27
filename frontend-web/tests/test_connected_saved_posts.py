"""PB-66 connected browser regressions for Saved posts (AC1-AC5)."""
import json
import os
import urllib.error
import urllib.request

from test_next import BASE_URL, click, input_text, poll, submit

FIXTURE = os.environ.get("FIXTURE_URL", "http://127.0.0.1:3399").rstrip("/")


def api_call(path, method="GET", body=None, token=None, headers=None):
    req_headers = {"Content-Type": "application/json", **(headers or {})}
    if token:
        req_headers["Authorization"] = f"Bearer {token}"
    request = urllib.request.Request(
        FIXTURE + path,
        data=json.dumps(body).encode() if body is not None else None,
        headers=req_headers,
        method=method,
    )
    with urllib.request.urlopen(request, timeout=10) as response:
        return response.status, json.load(response)


def expect_http_error(path, method="GET", body=None, token=None, expected_statuses=(403, 404)):
    try:
        api_call(path, method=method, body=body, token=token)
        raise AssertionError(f"Expected HTTP {expected_statuses} for {method} {path}, but succeeded")
    except urllib.error.HTTPError as error:
        payload = json.loads(error.read().decode("utf-8"))
        assert error.code in expected_statuses, f"Unexpected HTTP {error.code} for {method} {path}: {payload}"
        return error.code, payload


async def login_as(browser, email, password="Passw0rd!test"):
    await browser.send("Page.navigate", {"url": BASE_URL + "/login"})
    await poll(browser, "document.querySelector('#login-email')", "login form loads", 30)
    await input_text(browser, "#login-email", email)
    await input_text(browser, "#login-password", password)
    await submit(browser, ".login-form")
    await poll(browser, "location.pathname === '/' && document.querySelector('#postpost-1')", f"login {email}", 30)


async def run(browser):
    _, user1_login = api_call("/api/auth/login", "POST", {"email": "son@example.test", "password": "Passw0rd!test"})
    _, user2_login = api_call("/api/auth/login", "POST", {"email": "friend@example.test", "password": "Passw0rd!test"})
    _, user3_login = api_call("/api/auth/login", "POST", {"email": "stranger@example.test", "password": "Passw0rd!test"})
    user1_token = user1_login["data"]["accessToken"]
    user2_token = user2_login["data"]["accessToken"]
    user3_token = user3_login["data"]["accessToken"]

    # Seed a SHARE FRIENDS post authored by user-2 (friend of user-1, not friend of user-3)
    # and a REVIEW by user-2 that will be deleted to verify AC3.
    _, created_friends = api_call(
        "/api/posts",
        "POST",
        {
            "postType": "SHARE",
            "placeId": "place-test",
            "visibility": "FRIENDS",
            "content": "PB-66 SHARE FRIENDS của Bạn Kiểm Thử",
        },
        token=user2_token,
        headers={"Idempotency-Key": "pb66-seed-friends-share"},
    )
    friends_post_id = created_friends["data"]["postId"]

    _, created_deleted = api_call(
        "/api/posts",
        "POST",
        {
            "postType": "REVIEW",
            "placeId": "place-test",
            "visibility": "PUBLIC",
            "content": "PB-66 REVIEW sẽ bị gỡ",
            "review": {"authorScore": 5},
        },
        token=user2_token,
        headers={"Idempotency-Key": "pb66-seed-deleted-review"},
    )
    deleted_review_id = created_deleted["data"]["postId"]
    api_call(f"/api/posts/{deleted_review_id}", "DELETE", token=user2_token)

    # AC3: Stranger (user-3) cannot save or inspect unauthorized SHARE FRIENDS or deleted REVIEW.
    code, err = expect_http_error(
        "/api/saved",
        method="POST",
        body={"targetType": "POST", "targetId": friends_post_id},
        token=user3_token,
        expected_statuses=(403,),
    )
    assert err.get("code") == "PERMISSION_DENIED", (code, err)
    expect_http_error(
        "/api/saved",
        method="PUT",
        body={"targetType": "POST", "targetId": friends_post_id},
        token=user3_token,
        expected_statuses=(403,),
    )
    expect_http_error(
        f"/api/saved/me?targetType=POST&targetId={friends_post_id}",
        method="GET",
        token=user3_token,
        expected_statuses=(403,),
    )
    expect_http_error(
        "/api/saved",
        method="POST",
        body={"targetType": "POST", "targetId": deleted_review_id},
        token=user3_token,
        expected_statuses=(404,),
    )
    _, stranger_saved = api_call("/api/saved/mine", "GET", token=user3_token)
    assert stranger_saved["data"]["content"] == [], stranger_saved
    expect_http_error(f"/api/posts/{friends_post_id}", "GET", token=user3_token, expected_statuses=(404,))
    expect_http_error(f"/api/posts/{deleted_review_id}", "GET", token=user3_token, expected_statuses=(404,))
    print("PASS PB-66 AC3: Stranger cannot save or unlock SHARE FRIENDS or deleted REVIEW", flush=True)

    # AC1: Logged-in user-1 saves a readable post via UI, sees it once on /saved, persists after reload.
    await login_as(browser, "son@example.test")
    await click(browser, '#postpost-1 [data-testid="post-save-btn"]')
    await poll(
        browser,
        "document.querySelector('#postpost-1 [data-testid=\"post-save-btn\"]')?.dataset.saved === 'true' && document.querySelector('#postpost-1 [data-testid=\"post-save-btn\"]')?.getAttribute('aria-pressed') === 'true'",
        "AC1: Save button updates after server confirmation",
    )

    await click(browser, '#navMenu a[href="/saved"]')
    await poll(
        browser,
        "location.pathname === '/saved' && document.querySelectorAll('#savedPosts #postpost-1').length === 1",
        "AC1: Saved post appears exactly once on /saved",
        20,
    )
    previous_doc = await browser.evaluate("performance.timeOrigin")
    await browser.send("Page.reload")
    await poll(
        browser,
        f"performance.timeOrigin !== {json.dumps(previous_doc)} && document.querySelectorAll('#savedPosts #postpost-1').length === 1 && document.querySelector('#postpost-1 [data-testid=\"post-save-btn\"]')?.dataset.saved === 'true'",
        "AC1: Saved post and saved state persist after full page refresh",
        30,
    )
    _, user2_saved = api_call("/api/saved/mine", "GET", token=user2_token)
    assert user2_saved["data"]["content"] == [], "AC1: Saved list is isolated per user"
    print("PASS PB-66 AC1: Save readable post, visible once on /saved, persists after refresh", flush=True)

    # AC2: Unsave removes from /saved; repeated save/unsave requests are idempotent without duplicates or negative counts.
    await click(browser, '#postpost-1 [data-testid="post-save-btn"]')
    await poll(
        browser,
        "!document.querySelector('#savedPosts #postpost-1') && document.querySelector('[data-testid=\"saved-count\"]')?.textContent.includes('0 bài viết đã lưu')",
        "AC2: Unsave removes post from /saved",
        15,
    )
    api_call("/api/saved", "PUT", {"targetType": "POST", "targetId": "post-1"}, token=user1_token)
    api_call("/api/saved", "POST", {"targetType": "POST", "targetId": "post-1"}, token=user1_token)
    _, state_after_repeat_save = api_call("/__test/state")
    user1_post1_rows = [row for row in state_after_repeat_save["saved"] if row["userId"] == "user-1" and row["targetId"] == "post-1"]
    assert len(user1_post1_rows) == 1, f"AC2: Repeat save must not create duplicates: {user1_post1_rows}"

    api_call("/api/saved?targetType=POST&targetId=post-1", "DELETE", token=user1_token)
    api_call("/api/saved?targetType=POST&targetId=post-1", "DELETE", token=user1_token)
    _, state_after_repeat_unsave = api_call("/__test/state")
    assert not any(row["userId"] == "user-1" and row["targetId"] == "post-1" for row in state_after_repeat_unsave["saved"])
    print("PASS PB-66 AC2: Unsave removes item and repeat save/unsave stay idempotent", flush=True)

    # AC4: Friend A saves user-2's SHARE FRIENDS + public post-1, then user-2 unfriends user-1.
    # Saved list & Profile saved tab omit the revoked post; detail route blocks consistently.
    await click(browser, '#navMenu a[href="/"]')
    await poll(browser, f"Boolean(document.querySelector('#post{friends_post_id}'))", "AC4: Friend sees SHARE FRIENDS in feed", 20)
    await click(browser, f'#post{friends_post_id} [data-testid="post-save-btn"]')
    await poll(
        browser,
        f"document.querySelector('#post{friends_post_id} [data-testid=\"post-save-btn\"]')?.dataset.saved === 'true'",
        "AC4: Friend saves SHARE FRIENDS",
    )
    await click(browser, '#postpost-1 [data-testid="post-save-btn"]')
    await poll(
        browser,
        "document.querySelector('#postpost-1 [data-testid=\"post-save-btn\"]')?.dataset.saved === 'true'",
        "AC4: Friend also saves public post-1",
    )
    await click(browser, '#navMenu a[href="/saved"]')
    await poll(
        browser,
        f"Boolean(document.querySelector('#savedPosts #post{friends_post_id}')) && Boolean(document.querySelector('#savedPosts #postpost-1'))",
        "AC4: Both saved posts visible while still friends",
        20,
    )

    # Unfriend user-1 on backend (simulating relationship revoked externally).
    api_call("/api/users/friends/user-1", "DELETE", token=user2_token)
    await click(browser, '[data-testid="saved-refresh"]')
    await poll(
        browser,
        f"!document.querySelector('#savedPosts #post{friends_post_id}') && Boolean(document.querySelector('#savedPosts #postpost-1')) && document.querySelector('[data-testid=\"saved-count\"]')?.textContent.includes('1 bài viết đã lưu')",
        "AC4: Revoked SHARE FRIENDS disappears from /saved while public saved post stays",
        20,
    )
    expect_http_error(
        f"/api/saved/me?targetType=POST&targetId={friends_post_id}",
        method="GET",
        token=user1_token,
        expected_statuses=(403,),
    )
    await browser.send("Page.navigate", {"url": f"{BASE_URL}/post/{friends_post_id}"})
    await poll(
        browser,
        f"!document.querySelector('#post{friends_post_id}') && Boolean(document.querySelector('#screenContent [role=\"alert\"]'))",
        "AC4: Direct detail route for revoked saved post is blocked consistently",
        20,
    )
    print("PASS PB-66 AC4: Unfriend revokes saved SHARE FRIENDS in /saved, /api/saved/me, and /post/{id}", flush=True)

    # AC5: Network/API failure must NOT show fake success or write conflicting localStorage state; retry & reload stay synced.
    await browser.send("Page.navigate", {"url": BASE_URL + "/"})
    await poll(browser, "Boolean(document.querySelector('#postpost-2'))", "AC5: Return to feed", 20)

    # 5a. PUT /api/saved fails with 500 -> button remains unsaved, error shown, retry succeeds.
    api_call("/__test/fail-next", "POST", {"path": "/api/saved", "method": "PUT", "status": 500, "message": "Lỗi lưu tạm thời"})
    await click(browser, '#postpost-2 [data-testid="post-save-btn"]')
    await poll(
        browser,
        "document.querySelector('#postpost-2 [data-testid=\"post-action-error\"]')?.textContent.includes('Lỗi lưu tạm thời') && document.querySelector('#postpost-2 [data-testid=\"post-save-btn\"]')?.dataset.saved === 'false'",
        "AC5: Failed save keeps button unsaved and shows inline alert",
        15,
    )
    assert await browser.evaluate("!Object.keys(localStorage).some(k => /saved/i.test(k))"), "AC5: No conflicting localStorage saved cache"
    await click(browser, '#postpost-2 [data-testid="post-save-btn"]')
    await poll(
        browser,
        "document.querySelector('#postpost-2 [data-testid=\"post-save-btn\"]')?.dataset.saved === 'true' && !document.querySelector('#postpost-2 [data-testid=\"post-action-error\"]')",
        "AC5: Retry save succeeds and updates button",
        15,
    )

    # 5b. DELETE /api/saved fails with 503 -> button stays saved, refresh matches backend.
    api_call("/__test/fail-next", "POST", {"path": "/api/saved", "method": "DELETE", "status": 503, "message": "Mạng gián đoạn khi bỏ lưu"})
    await click(browser, '#postpost-2 [data-testid="post-save-btn"]')
    await poll(
        browser,
        "document.querySelector('#postpost-2 [data-testid=\"post-action-error\"]')?.textContent.includes('Mạng gián đoạn khi bỏ lưu') && document.querySelector('#postpost-2 [data-testid=\"post-save-btn\"]')?.dataset.saved === 'true'",
        "AC5: Failed unsave keeps button saved and shows inline alert",
        15,
    )
    previous_doc = await browser.evaluate("performance.timeOrigin")
    await browser.send("Page.reload")
    await poll(
        browser,
        f"performance.timeOrigin !== {json.dumps(previous_doc)} && document.querySelector('#postpost-2 [data-testid=\"post-save-btn\"]')?.dataset.saved === 'true'",
        "AC5: Refresh preserves server-confirmed saved state",
        30,
    )

    # 5c. Connection drops after server commits DELETE -> reports network error (no fake success) and reconciles to server truth.
    api_call("/__test/fail-next", "POST", {"path": "/api/saved", "method": "DELETE", "dropAfterCommit": True})
    await click(browser, '#postpost-2 [data-testid="post-save-btn"]')
    await poll(
        browser,
        "document.querySelector('#postpost-2 [data-testid=\"post-action-error\"]')?.textContent.includes('Mất kết nối') && document.querySelector('#postpost-2 [data-testid=\"post-save-btn\"]')?.dataset.saved === 'false'",
        "AC5: Lost response reports error without fake success and reconciles with server truth",
        15,
    )
    alert_text = await browser.evaluate("document.querySelector('#postpost-2 [data-testid=\"post-action-error\"]').textContent")
    assert "thành công" not in alert_text.lower(), alert_text
    print("PASS PB-66 AC5: Network failures never fake success or desync from backend across retry and refresh", flush=True)

    # 5d. GET /api/saved/mine returns 503 -> /saved shows retryable error (never fake empty state), retry loads saved list.
    api_call(
        "/__test/fail-next",
        "POST",
        {
            "path": "/api/saved/mine",
            "method": "GET",
            "status": 503,
            "message": "Unable to verify saved item visibility right now; please retry",
        },
    )
    await click(browser, '#navMenu a[href="/saved"]')
    await poll(
        browser,
        "location.pathname === '/saved' && Boolean(document.querySelector('[data-testid=\"saved-error\"]')) && Boolean(document.querySelector('[data-testid=\"saved-retry\"]'))",
        "PB-66 503: /saved shows retryable error banner instead of empty state",
        20,
    )
    error_text = await browser.evaluate("document.querySelector('[data-testid=\"saved-error\"]').textContent")
    count_text = await browser.evaluate("document.querySelector('[data-testid=\"saved-count\"]').textContent")
    body_text = await browser.evaluate("document.body.textContent")
    assert "Chưa tải được danh sách đã lưu" in error_text, error_text
    assert "0 bài viết đã lưu" not in count_text, count_text
    assert "Chưa có bài viết nào được lưu" not in body_text, "503 must not render empty saved state"

    await click(browser, '[data-testid="saved-retry"]')
    await poll(
        browser,
        "!document.querySelector('[data-testid=\"saved-error\"]') && document.querySelectorAll('#savedPosts #postpost-1').length === 1 && document.querySelector('[data-testid=\"saved-count\"]')?.textContent.includes('1 bài viết đã lưu')",
        "PB-66 503: Retry recovers and renders saved posts",
        20,
    )
    print("PASS PB-66 503: /saved shows retryable error instead of empty list and recovers on retry", flush=True)

    # 5e. Multi-page /saved pagination ("Xem thêm") + 503 retry on next page without dropping page 0.
    for index in range(1, 22):
        _, created_extra = api_call(
            "/api/posts",
            "POST",
            {
                "postType": "SHARE",
                "placeId": "place-test",
                "visibility": "PUBLIC",
                "content": f"PB-66 bài lưu phân trang #{index:02d}",
            },
            token=user2_token,
            headers={"Idempotency-Key": f"pb66-page-seed-{index:02d}"},
        )
        api_call(
            "/api/saved",
            "PUT",
            {"targetType": "POST", "targetId": created_extra["data"]["postId"]},
            token=user1_token,
        )

    await click(browser, '[data-testid="saved-refresh"]')
    await poll(
        browser,
        "document.querySelectorAll('#savedPosts article').length === 20 && Boolean(document.querySelector('[data-testid=\"saved-load-more\"]'))",
        "PB-66 pagination: page 0 renders 20 items and Xem thêm button",
        30,
    )
    paged_count_text = await browser.evaluate("document.querySelector('[data-testid=\"saved-count\"]').textContent")
    assert "Đang hiển thị 20 bài viết đã lưu" in paged_count_text, paged_count_text

    api_call(
        "/__test/fail-next",
        "POST",
        {"path": "/api/saved/mine", "method": "GET", "status": 503, "message": "post-service unavailable"},
    )
    await click(browser, '[data-testid="saved-load-more"]')
    await poll(
        browser,
        "Boolean(document.querySelector('[data-testid=\"saved-load-more-error\"]')) && document.querySelectorAll('#savedPosts article').length === 20",
        "PB-66 pagination: 503 on load more keeps page 0 items and shows inline error",
        20,
    )

    await click(browser, '[data-testid="saved-load-more"]')
    await poll(
        browser,
        "document.querySelectorAll('#savedPosts article').length === 22 && !document.querySelector('[data-testid=\"saved-load-more\"]') && !document.querySelector('[data-testid=\"saved-load-more-error\"]') && document.querySelector('[data-testid=\"saved-count\"]')?.textContent.includes('22 bài viết đã lưu')",
        "PB-66 pagination: retry loads remaining items and finishes cleanly",
        30,
    )
    print("PASS PB-66 pagination: Xem thêm loads subsequent pages and retries cleanly after 503", flush=True)
