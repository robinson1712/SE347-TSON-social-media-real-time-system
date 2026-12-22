"""Real HTTP fixture regressions. Imported by the connected-browser runner."""
import asyncio
import json
import os
import urllib.error
import urllib.request

from test_next import BASE_URL, click, input_text, poll, escape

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


async def menu(browser, post_id, label):
    await click(browser, f'#post{post_id} .card-more-btn')
    await poll(browser, "document.querySelector('[role=menuitem]')", "post menu opens")
    await browser.evaluate(f"[...document.querySelectorAll('[role=menuitem]')].find(el => el.textContent.trim() === {json.dumps(label)}).click()")


async def run(browser):
    await browser.send("Page.navigate", {"url": BASE_URL + "/login"})
    await poll(browser, "document.querySelector('#login-email')", "login form loads", 30)
    await input_text(browser, "#login-email", "son@example.test")
    await input_text(browser, "#login-password", "Passw0rd!test")
    fail("/api/auth/login")
    await click(browser, ".login-submit")
    await poll(browser, "document.querySelector('#login-error')", "HTTP login error is shown")
    assert await browser.evaluate("document.querySelector('#login-password').value === 'Passw0rd!test' && location.pathname === '/login'")
    await click(browser, ".login-submit")
    await poll(browser, "document.querySelector('#postpost-1')", "server feed after login", 30)
    assert await browser.evaluate("document.querySelector('#postpost-1 [data-post-text]').textContent.trim() === 'Bài viết từ backend'")
    assert await browser.evaluate("document.querySelector('#postpost-1 .author-name').getAttribute('href') === '/profile/user-2'")
    print("PASS authenticated server feed, ID route and preserved failed-login form", flush=True)
    other_session = control("/api/auth/login", {"email": "friend@example.test", "password": "Passw0rd!test"})["data"]
    control("/api/comments", {"targetType": "POST", "targetId": "post-2", "targetOwnerId": "user-1", "content": "Comment by another author"}, other_session["accessToken"])
    await click(browser, '#postpost-2 [data-testid="post-comment-trigger"]')
    await poll(browser, "[...document.querySelectorAll('.comment-text')].some(el => el.textContent === 'Comment by another author')", "other author's comment loads")
    assert await browser.evaluate("!document.querySelector('[data-comment-author=\"Bạn Kiểm Thử\"] [data-action=delete-comment]')"), "post owner cannot delete another author's comment"
    await escape(browser)

    await click(browser, "#composerToggle")
    await input_text(browser, "#shareTextInput", "Fixture post draft")
    # PB-16 AC1: the composer refuses a Post without a Place and sends nothing.
    await click(browser, "#sendPostBtn")
    await poll(browser, "document.querySelector('.toast')?.textContent.includes('Chọn địa điểm')", "a Post without a Place is blocked")
    assert not any(r["method"] == "POST" and r["path"] == "/api/posts" for r in control("/__test/state")["requests"]), "no Post request without a Place"
    await click(browser, "#locationToolBtn")
    await poll(browser, "document.querySelector('[data-place-id=\"place-test\"]')", "Place search lists backend Places", 10)
    await click(browser, '[data-place-id="place-test"]')
    await poll(browser, "document.querySelector('#composerPlace')?.textContent.includes('Café từ SE347')", "selected Place is shown in the composer")
    fail("/api/posts")
    await click(browser, "#sendPostBtn")
    await poll(browser, "(() => { const t = document.querySelector('#composerSubmitError')?.textContent || ''; return t.includes('tạm gián đoạn') && !t.includes('Fixture: POST /api/posts failed') && !document.querySelector('#sendPostBtn').disabled; })()", "user-safe post error is visible")
    assert await browser.evaluate("document.querySelector('#shareTextInput').value === 'Fixture post draft'")
    await click(browser, "#sendPostBtn")
    await poll(browser, "document.querySelector('#shareTextInput').value === '' && [...document.querySelectorAll('[data-post-text]')].some(el => el.textContent.trim() === 'Fixture post draft')", "retry publishes draft")
    await poll(browser, "[...document.querySelectorAll('.post-location')].some(el => el.textContent.includes('Chia sẻ') && el.textContent.includes('Café từ SE347'))", "published SHARE shows its Place")
    attempts = [r for r in control("/__test/state")["requests"] if r["method"] == "POST" and r["path"] == "/api/posts"]
    assert len(attempts) == 2 and attempts[0]["idempotencyKey"] and attempts[0]["idempotencyKey"] == attempts[1]["idempotencyKey"], "a retry reuses the same Idempotency-Key"
    assert attempts[1]["body"] == {"postType": "SHARE", "placeId": "place-test", "visibility": "PUBLIC", "content": "Fixture post draft"}, attempts[1]["body"]
    print("PASS PB-16 SHARE requires a Place; HTTP failure preserves draft, retry reuses its key and publishes", flush=True)

    # PB-16 AC2/AC3: a REVIEW needs a 1-5 score; on a pending Proposal it is saved but stays out of the feed.
    seeded = control("/__test/seed-proposal", {"name": "Quán chờ duyệt"})["data"]
    await input_text(browser, "#shareTextInput", "Review chờ duyệt")
    await click(browser, "#postTypeREVIEW")
    await click(browser, "#locationToolBtn")
    await poll(browser, f"document.querySelector('[data-proposal-id=\"{seeded['id']}\"]')", "own pending Proposal is offered", 10)
    await click(browser, f'[data-proposal-id="{seeded["id"]}"]')
    await poll(browser, "document.querySelector('#composerPlace')?.textContent.includes('(chờ duyệt)') && Boolean(document.querySelector('#composerPendingNotice'))", "pending Proposal is marked in the composer")
    await click(browser, "#sendPostBtn")
    await poll(browser, "document.querySelector('#composerScoreError')?.textContent.includes('1 đến 5') && document.querySelector('.toast')?.textContent.includes('Chọn điểm đánh giá')", "a REVIEW without a score is blocked with field-level error")
    await click(browser, '#reviewScore [data-score="4"]')
    await click(browser, "#sendPostBtn")
    await poll(browser, "document.querySelector('#composerSubmitStatus')?.dataset.publishStatus === 'PENDING_PLACE' && document.querySelector('.toast')?.textContent.includes('được duyệt') && document.querySelector('#shareTextInput').value === ''", "pending REVIEW is saved and clearly marked pending")
    assert not await browser.evaluate("[...document.querySelectorAll('[data-post-text]')].some(el => el.textContent.trim() === 'Review chờ duyệt')"), "a pending REVIEW must not enter the feed"
    pending = next(p for p in control("/__test/state")["posts"] if p["content"] == "Review chờ duyệt")
    assert pending["publishStatus"] == "PENDING_PLACE" and pending["postType"] == "REVIEW" and pending["authorScore"] == 4 and pending["placeProposalId"] == seeded["id"] and pending["placeId"] is None, pending
    try:
        control(f"/api/posts/{pending['id']}", token=other_session["accessToken"])
        raise AssertionError("another account must not read a pending REVIEW")
    except urllib.error.HTTPError as error:
        assert error.code == 404, error.code
    print("PASS PB-16 REVIEW score required; REVIEW on a pending Proposal is owner-only and hidden from the feed", flush=True)

    # PB-17 AC1/AC2/AC3/AC4/AC5/AC6: form fields, field-level validation, pending SHARE, backend error codes,
    # one-way visibility PATCH, and progressive REVIEW attributes without auto-filling score 3.
    await click(browser, "#postTypeSHARE")
    assert await browser.evaluate("!document.querySelector('#reviewScore') && !document.querySelector('#reviewAttributesSection')"), "AC1: SHARE hides stars and review attributes"
    await input_text(browser, "#shareTextInput", "Share chờ duyệt PB-17")
    await click(browser, "#locationToolBtn")
    await poll(browser, f"document.querySelector('[data-proposal-id=\"{seeded['id']}\"]')", "pending proposal available for SHARE", 10)
    await click(browser, f'[data-proposal-id="{seeded["id"]}"]')
    await click(browser, "#sendPostBtn")
    await poll(browser, "document.querySelector('#composerSubmitStatus')?.dataset.publishStatus === 'PENDING_PLACE' && document.querySelector('#shareTextInput').value === ''", "AC3: pending SHARE displays pending notice")
    assert not await browser.evaluate("[...document.querySelectorAll('[data-post-text]')].some(el => el.textContent.trim() === 'Share chờ duyệt PB-17')"), "AC3: pending SHARE stays out of feed"

    await click(browser, "#postTypeREVIEW")
    await poll(browser, "document.querySelector('#reviewScore') && document.querySelector('#reviewAttributesSection') && document.querySelector('#toggleReviewAttributes')?.getAttribute('aria-expanded') === 'false' && !document.querySelector('#reviewAttributesPanel')", "AC1/AC6: REVIEW shows stars and collapsed attributes section")
    posts_before_invalid = len([r for r in control("/__test/state")["requests"] if r["method"] == "POST" and r["path"] == "/api/posts"])
    await input_text(browser, "#shareTextInput", "PB-17 review chi tiết")
    await input_text(browser, "#reviewScoreInput", "6")
    await click(browser, "#sendPostBtn")
    await poll(browser, "document.querySelector('#composerPlaceError') && document.querySelector('#composerScoreError')?.textContent.includes('1 đến 5')", "AC2: missing Place and out-of-range score show field-level errors")
    await input_text(browser, "#reviewScoreInput", "0")
    await click(browser, "#sendPostBtn")
    await poll(browser, "document.querySelector('#composerScoreError')?.textContent.includes('1 đến 5')", "AC2: score 0 blocked client-side")
    assert len([r for r in control("/__test/state")["requests"] if r["method"] == "POST" and r["path"] == "/api/posts"]) == posts_before_invalid, "AC2: invalid form sends zero POST requests"
    assert await browser.evaluate("document.querySelector('#shareTextInput').value === 'PB-17 review chi tiết'"), "AC2: draft text preserved after client validation failure"

    await click(browser, "#locationToolBtn")
    await poll(browser, "document.querySelector('[data-place-id=\"place-test\"]')", "Place picker opens for PB-17 review", 10)
    await click(browser, '[data-place-id="place-test"]')
    await poll(browser, "document.querySelector('#composerPlace')?.dataset.categoryId === 'cafe'", "Place carries primaryCategoryId")

    await click(browser, "#toggleReviewAttributes")
    await poll(browser, "document.querySelectorAll('#reviewAttributesList [data-attribute-id]').length === 1 && document.querySelector('#reviewAttributesList [data-attribute-id=\"drink-quality\"]')?.textContent.includes('Chưa chấm')", "AC6: opening attributes loads 1 suggested cafe attribute unrated (not 3)", 10)
    await click(browser, "#addReviewAttributeBtn")
    await poll(browser, "document.querySelectorAll('#reviewAttributesList [data-attribute-id]').length === 2", "AC6: user can add another attribute")
    await click(browser, '[data-remove-attribute="quiet-space"]')
    await click(browser, '[data-remove-attribute="drink-quality"]')
    await poll(browser, "Boolean(document.querySelector('#reviewAttributesEmpty')) && document.querySelectorAll('#reviewAttributesList [data-attribute-id]').length === 0", "AC6: user can remove all attributes (0 left)")
    await input_text(browser, "#reviewScoreInput", "")
    await click(browser, "#sendPostBtn")
    await poll(browser, "document.querySelector('#composerScoreError')?.textContent.includes('1 đến 5')", "AC6/AC2: overall score A remains mandatory even with attributes section open")
    assert len([r for r in control("/__test/state")["requests"] if r["method"] == "POST" and r["path"] == "/api/posts"]) == posts_before_invalid, "no POST without overall score A"

    await click(browser, "#addReviewAttributeBtn")
    await poll(browser, "Boolean(document.querySelector('[data-attribute-id=\"drink-quality\"]'))", "re-add suggested attribute")
    await click(browser, '[data-attribute-id="drink-quality"] [data-attribute-score="5"]')
    await click(browser, "#addReviewAttributeBtn")
    await poll(browser, "Boolean(document.querySelector('[data-attribute-id=\"quiet-space\"]'))", "add second attribute left unrated")
    await click(browser, '#reviewScore [data-score="4"]')

    # AC4: backend error codes PERMISSION_DENIED, PLACE_CLOSED, REVIEW_COOLDOWN preserve draft and reuse Idempotency-Key.
    for status_code, err_code, details in [
        (403, "PERMISSION_DENIED", {}),
        (409, "PLACE_CLOSED", {"businessStatus": "TEMPORARILY_CLOSED"}),
        (409, "REVIEW_COOLDOWN", {"retryAt": "2026-12-25T10:00:00Z"}),
    ]:
        control("/__test/fail-next", {"path": "/api/posts", "method": "POST", "status": status_code, "code": err_code, "details": details, "message": err_code})
        await click(browser, "#sendPostBtn")
        await poll(browser, f"document.querySelector('#composerSubmitError')?.dataset.errorCode === {json.dumps(err_code)} && document.querySelector('#composerSubmitError')?.textContent.includes({json.dumps(err_code)}) && !document.querySelector('#sendPostBtn').disabled", f"AC4: displays {err_code}")
        assert await browser.evaluate("document.querySelector('#shareTextInput').value === 'PB-17 review chi tiết'"), f"AC4: draft preserved after {err_code}"
    ac4_attempts = [r for r in control("/__test/state")["requests"] if r["method"] == "POST" and r["path"] == "/api/posts" and r["body"].get("content") == "PB-17 review chi tiết"]
    assert len(ac4_attempts) == 3 and len({r["idempotencyKey"] for r in ac4_attempts}) == 1, f"AC4: retries reuse the same Idempotency-Key: {ac4_attempts}"

    # AC5 + AC6: publish FRIENDS review with partial attributes; verify omitted attribute is NEVER defaulted to 3.
    await click(browser, "#privacySelectBtn")
    await poll(browser, "Boolean(document.querySelector('[data-visibility=\"FRIENDS\"].privacy-opt'))", "visibility menu opens")
    await click(browser, '[data-visibility="FRIENDS"].privacy-opt')
    await click(browser, "#sendPostBtn")
    await poll(browser, "document.querySelector('#shareTextInput').value === '' && [...document.querySelectorAll('[data-post-text]')].some(el => el.textContent.trim() === 'PB-17 review chi tiết')", "AC5/AC6: FRIENDS REVIEW published")
    pb17_post = next(p for p in control("/__test/state")["posts"] if p["content"] == "PB-17 review chi tiết")
    assert pb17_post["privacy"] == "FRIENDS" and pb17_post["authorScore"] == 4, pb17_post
    assert pb17_post["reviewAttributes"] == [{"attributeId": "drink-quality", "score": 5}], f"AC6: unrated attribute must not become 3: {pb17_post['reviewAttributes']}"

    stranger_session = control("/api/auth/login", {"email": "stranger@example.test", "password": "Passw0rd!test"})["data"]
    assert control(f"/api/posts/{pb17_post['id']}", token=other_session["accessToken"])["data"]["visibility"] == "FRIENDS"
    try:
        control(f"/api/posts/{pb17_post['id']}", token=stranger_session["accessToken"])
        raise AssertionError("AC5: stranger must not read FRIENDS post")
    except urllib.error.HTTPError as error:
        assert error.code == 404, error.code

    pb17_card = f"#post{pb17_post['id']}"
    assert await browser.evaluate(f"document.querySelector('{pb17_card} .post-time')?.dataset.postVisibility === 'FRIENDS'"), "AC5: card displays FRIENDS visibility"
    await menu(browser, pb17_post["id"], "Đổi quyền hiển thị")
    await poll(browser, "Boolean(document.querySelector('[data-visibility-option=\"PUBLIC\"]'))", "visibility dialog opens")
    await click(browser, '[data-visibility-option="PUBLIC"]')
    control("/__test/fail-next", {"path": f"/api/posts/{pb17_post['id']}/visibility", "method": "PATCH", "status": 409, "code": "PLACE_CLOSED", "details": {"businessStatus": "PERMANENTLY_CLOSED"}, "message": "Place closed"})
    await click(browser, '[data-testid="save-visibility"]')
    await poll(browser, "document.querySelector('[role=dialog] [role=alert]')?.dataset.errorCode === 'PLACE_CLOSED'", "AC5: failed visibility upgrade shows error")
    assert await browser.evaluate(f"document.querySelector('{pb17_card} .post-time')?.dataset.postVisibility === 'FRIENDS'"), "AC5: UI must not widen visibility when API rejects"
    await click(browser, '[data-testid="save-visibility"]')
    await poll(browser, f"!document.querySelector('[role=dialog]') && document.querySelector('{pb17_card} .post-time')?.dataset.postVisibility === 'PUBLIC'", "AC5: FRIENDS -> PUBLIC succeeds and updates card")
    assert control(f"/api/posts/{pb17_post['id']}", token=stranger_session["accessToken"])["data"]["visibility"] == "PUBLIC"

    await menu(browser, pb17_post["id"], "Đổi quyền hiển thị")
    await poll(browser, "Boolean(document.querySelector('[data-visibility-option=\"FRIENDS\"]'))", "reopen visibility dialog for downgrade check")
    await click(browser, '[data-visibility-option="FRIENDS"]')
    await click(browser, '[data-testid="save-visibility"]')
    await poll(browser, "document.querySelector('[role=dialog] [role=alert]')?.dataset.errorCode === 'VISIBILITY_DOWNGRADE_NOT_ALLOWED'", "AC5: PUBLIC -> FRIENDS rejected with VISIBILITY_DOWNGRADE_NOT_ALLOWED")
    assert await browser.evaluate(f"document.querySelector('{pb17_card} .post-time')?.dataset.postVisibility === 'PUBLIC'"), "AC5: card stays PUBLIC after rejected downgrade"
    await escape(browser)
    print("PASS PB-17 AC1-AC6: field toggles, client validation, pending SHARE/REVIEW, error codes + idempotency, one-way visibility PATCH, and optional attributes", flush=True)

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
    assert await browser.evaluate("document.querySelector('.comment-input').value === 'Fixture comment draft'")
    await click(browser, ".comment-send-btn")
    await poll(browser, "document.querySelector('.comment-input').value === '' && [...document.querySelectorAll('.comment-text')].some(el => el.textContent === 'Fixture comment draft')", "retry posts comment")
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

    # PB-64 AC6: the backend stores the comment but the response is lost on the way back.
    lost = "Comment whose response was lost"
    await input_text(browser, ".comment-input", lost)
    control("/__test/fail-next", {"path": "/api/comments", "method": "POST", "dropAfterCommit": True})
    await click(browser, ".comment-send-btn")
    await poll(browser, "document.querySelector('[role=dialog] [role=alert]')", "lost comment response is reported")
    await poll(browser, f"[...document.querySelectorAll('.comment-text')].filter(el => el.textContent === {json.dumps(lost)}).length === 1", "reloaded list shows the stored comment once")
    alert = await browser.evaluate("document.querySelector('[role=dialog] [role=alert]').textContent")
    assert "tải lại" in alert and "thành công" not in alert, f"lost response must ask to compare, not claim success: {alert}"
    await asyncio.sleep(1)
    state = control("/__test/state")
    lost_writes = [item for item in state["requests"] if item["method"] == "POST" and item["path"] == "/api/comments" and item["body"]["content"] == lost]
    assert len(lost_writes) == 1 and lost_writes[0].get("dropped") is True, "the UI must not resend the comment POST on its own"
    index = state["requests"].index(lost_writes[0])
    assert any(item["method"] == "GET" and item["path"] == "/api/comments" for item in state["requests"][index + 1:]), "the comment list must be reloaded to reconcile"
    assert len([c for c in state["comments"] if c["content"] == lost]) == 1, "exactly one comment is stored"
    print("PASS PB-64 AC6 lost comment response reloads the list without a fake success or a duplicate POST", flush=True)
    await input_text(browser, ".comment-input", "")
    await escape(browser)
    print("PASS comment HTTP failure/retry, committed-write refresh failure and author-only delete control", flush=True)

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
    await input_text(browser, '[aria-label="Edit post text"]', "Fixture edited post")
    fail("/api/posts/post-2", "PUT")
    await click(browser, '[data-testid="save-post-edit"]')
    await poll(browser, "document.querySelector('[role=dialog] [role=alert]')", "edit error is visible")
    assert await browser.evaluate("document.querySelector('[aria-label=\"Edit post text\"]').value === 'Fixture edited post'")
    await click(browser, '[data-testid="save-post-edit"]')
    await poll(browser, "!document.querySelector('[role=dialog]') && document.querySelector('#postpost-2 [data-post-text]').textContent === 'Fixture edited post'", "edit succeeds after retry")
    await menu(browser, "post-2", "Delete Post")
    await click(browser, '[data-testid="delete-post-confirm"]')
    await poll(browser, "!document.querySelector('#postpost-2')", "server delete removes post")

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
    print("PASS edit failure/retry, delete and direct post fetch; HTTP request audit", flush=True)

    published = next(p for p in control("/__test/state")["posts"] if p["content"] == "Fixture post draft")
    post_url = f"{BASE_URL}/post/{published['id']}"
    card = f"#post{published['id']}"
    await browser.send("Page.navigate", {"url": post_url})
    await poll(browser, f"document.querySelector('{card} [data-post-text]')?.textContent.trim() === 'Fixture post draft'", "open the newly published post")
    await asyncio.wait_for(browser.send("Page.reload"), 10)
    await poll(browser, f"document.querySelector('{card} .author-name')?.getAttribute('href') === '/profile/user-1'", "reload keeps the post and the author", 20)
    await asyncio.wait_for(browser.send("Runtime.evaluate", {
        "expression": f"setTimeout(() => window.pb09Tab = window.open({json.dumps(post_url)}, 'pb09-test'), 0)",
        "userGesture": True,
    }), 10)
    await poll(browser, f"window.pb09Tab?.document.querySelector('{card}')", "second tab restores the copied session", 20)
    await browser.send("Page.bringToFront")
    await click(browser, '[aria-label="Sign out"]')
    await poll(browser, "document.querySelector('#login-email') && window.pb09Tab?.document.querySelector('#login-email')", "both tabs sign out", 20)
    await input_text(browser, "#login-email", "friend@example.test")
    await input_text(browser, "#login-password", "Passw0rd!test")
    await click(browser, ".login-submit")
    await poll(browser, "document.querySelector('.profile-name')?.textContent === 'Bạn Kiểm Thử'", "the next account has its own profile", 20)
    assert await browser.evaluate("window.pb09Tab.location.pathname === '/login' && !window.pb09Tab.document.querySelector('.profile-name')")
    await browser.evaluate("window.pb09Tab.close()")
    print("PASS PB-09 saved post reload, copied session across two tabs, logout and account switch", flush=True)
