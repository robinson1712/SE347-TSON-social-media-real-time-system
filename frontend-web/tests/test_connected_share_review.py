"""Connected browser tests for SE214-27 (#35): SHARE/REVIEW composer, deep review, visibility upgrade, privacy."""
import json
import os
import urllib.error
import urllib.request

from test_connected_screens import navigate
from test_next import BASE_URL, check, click, escape, input_text, poll

FIXTURE = os.environ.get("FIXTURE_URL", "http://127.0.0.1:3399")
TOKEN = "access-user-1"
ADMIN_TOKEN = "access-admin-1"

PLACE = {
    "id": "place-1",
    "name": "Cà phê Góc Sân",
    "primaryCategoryId": "cafe",
    "secondaryCategoryIds": [],
    "businessStatus": "ACTIVE",
    "recordStatus": "ACTIVE",
    "location": {"address": "227 Nguyễn Văn Cừ", "latitude": 10.77, "longitude": 106.66},
}


def request(path, body=None, method="POST", token=None, idempotency_key=None):
    payload = None if body is None else json.dumps(body).encode()
    headers = {"Content-Type": "application/json", **({"Authorization": f"Bearer {token}"} if token else {})}
    if idempotency_key:
        headers["Idempotency-Key"] = idempotency_key
    req = urllib.request.Request(FIXTURE + path, data=payload, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=10) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as error:
        return error.code, json.load(error)


def api(path, token=TOKEN):
    status, envelope = request(path, method="GET", token=token)
    assert status == 200, (path, status, envelope)
    return envelope["data"]


def state():
    return request("/__test/state", method="GET")[1]


def requests():
    return state()["requests"]


def seed_place(payload=None):
    request("/__test/seed-place", {"place": payload or PLACE})


def seed_proposal(proposal_id="proposal-e2e-1", status="PENDING", category="cafe"):
    request("/__test/seed-proposal", {
        "proposal": {
            "id": proposal_id,
            "proposerId": "user-1",
            "status": status,
            "name": "Quán chờ duyệt",
            "primaryCategoryId": category,
            "secondaryCategoryIds": [],
            "imageIds": ["media-seed-1"],
            "address": "12 Lê Lợi",
            "latitude": 10.78,
            "longitude": 106.7,
            "createdAt": "2026-11-23T00:00:00Z",
        }
    })
    return proposal_id


async def login(browser, email):
    await navigate(browser, "/login", "#login-email")
    await input_text(browser, "#login-email", email)
    await input_text(browser, "#login-password", "Passw0rd!test")
    await click(browser, ".login-submit")
    await poll(browser, "location.pathname === '/' && document.querySelector('#composerToggle')", "feed after login", timeout=30)


async def open_composer(browser):
    if not await browser.evaluate("document.querySelector('#composerPanel')?.getClientRects().length"):
        await click(browser, "#composerToggle")
    await poll(browser, "document.querySelector('#composerPanel')?.getClientRects().length > 0", "composer opens")


async def select_place(browser, place_id="place-1"):
    await click(browser, "#placeTargetBtn")
    await poll(browser, "document.querySelector('#placeTargetSearch') !== null", "place picker opens")
    await input_text(browser, "#placeTargetSearch", "Góc Sân")
    await poll(browser, f"document.querySelector('[data-place-id=\"{place_id}\"]') !== null", "place search returns the seeded place", timeout=15)
    await click(browser, f'[data-place-id="{place_id}"]')
    await poll(browser, f"document.querySelector('[aria-label^=\"Đổi địa điểm\"]')?.textContent.includes('Góc Sân') === true", "composer shows the bound place")


async def select_audience(browser, label):
    await click(browser, "#privacySelectBtn")
    await poll(browser, "document.querySelector('[role=menuitemradio]') !== null", "audience menu opens")
    await browser.evaluate(
        "[...document.querySelectorAll('[role=menuitemradio]')].find(el => el.textContent.trim() === %s).click()" % json.dumps(label)
    )
    await poll(browser, f"document.querySelector('#privacyLabel').textContent.trim() === {json.dumps(label)}", f"audience set to {label}")


async def open_post_menu(browser, post_id):
    await click(browser, f"#post{post_id} .card-more-btn")
    await poll(browser, "document.querySelector('[role=menuitem]') !== null", "post menu opens")
    return await browser.evaluate("[...document.querySelectorAll('[role=menuitem]')].map(el => el.textContent.trim())")


async def run(browser):
    seed_place()
    await login(browser, "son@example.test")

    # AC1 / AT-05: REVIEW without an integer authorScore never reaches the server.
    await open_composer(browser)
    await input_text(browser, "#shareTextInput", "Đánh giá quán Góc Sân")
    await select_place(browser)
    await click(browser, "#postTypeTabREVIEW")
    await click(browser, "#sendPostBtn")
    await poll(browser, "Boolean(document.querySelector('#composerAuthorScoreError'))", "REVIEW without stars shows a field error")
    assert not [item for item in requests() if item["method"] == "POST" and item["path"] == "/api/posts"], "no POST without authorScore"
    await check(browser, "document.querySelector('#postTypeTabSHARE') !== null", "SHARE/REVIEW tabs are separate")

    # AC4 / BR-41: deep review collapsed, one suggested attribute, no pre-set score.
    await check(browser, "document.querySelector('#deepReviewToggle').getAttribute('aria-expanded') === 'false'", "deep review starts collapsed")
    await check(browser, "document.querySelectorAll('[data-attribute-id]').length === 0", "collapsed deep review exposes no attribute rows")
    await click(browser, "#deepReviewToggle")
    await poll(browser, "document.querySelectorAll('[data-attribute-id]').length === 1", "one suggested attribute on first open")
    await check(browser, "document.querySelector('[data-attribute-id=\"drink-quality\"]') !== null", "suggested attribute follows primaryCategoryId")
    await check(
        browser,
        "[...document.querySelectorAll('[data-attribute-id=\"drink-quality\"] [data-score]')].every(b => b.getAttribute('aria-pressed') === 'false')",
        "suggested attribute has no default score",
    )
    await click(browser, "#deepReviewAdd")
    await poll(browser, "document.querySelectorAll('[data-attribute-id]').length === 2", "second attribute can be added")
    await click(browser, '[aria-label="Bỏ Không gian yên tĩnh"]')
    await poll(browser, "document.querySelectorAll('[data-attribute-id]').length === 1", "attribute can be removed individually")
    await click(browser, '[aria-label="Chất lượng đồ uống 5 sao"]')
    await poll(browser, "document.querySelector('[aria-label=\"Chất lượng đồ uống 5 sao\"]').getAttribute('aria-pressed') === 'true'", "attribute score is selectable")
    await click(browser, '[data-author-score="4"]')
    await poll(browser, "[...document.querySelectorAll('[data-author-score]')].filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.dataset.authorScore).join() === '4'", "authorScore is an integer 1-5")
    await click(browser, "#sendPostBtn")
    await poll(browser, "document.querySelector('#shareTextInput').value === ''", "REVIEW publishes and clears the draft", timeout=15)

    review = next(post for post in state()["posts"] if post.get("postType") == "REVIEW")
    assert review["placeId"] == "place-1" and review["privacy"] == "PUBLIC", review
    assert review["review"]["authorScore"] == 4, review["review"]
    assert review["review"]["attributes"] == [{"attributeId": "drink-quality", "score": 5}], review["review"]
    review_menu = await open_post_menu(browser, review["id"])
    assert any(("Edit Post" in lbl or "Chỉnh sửa bài viết" in lbl) for lbl in review_menu), review_menu
    assert any(lbl in review_menu for lbl in ("Delete Post", "Xóa bài viết")), review_menu
    await escape(browser)
    await poll(browser, "getComputedStyle(document.body).pointerEvents !== 'none'", "menu closes and releases the page")
    print("PASS AC1/AC4 REVIEW: mandatory integer score, collapsed deep review, add/remove attributes", flush=True)

    # AC1 / AT-05: SHARE carries no review object and is bound to a real Place.
    await open_composer(browser)
    await input_text(browser, "#shareTextInput", "Chia sẻ quán Góc Sân")
    await select_place(browser)
    await check(browser, "document.querySelector('#postTypeTabSHARE').getAttribute('aria-selected') === 'true'", "SHARE is the default mode")
    created_before = len([item for item in requests() if item["method"] == "POST" and item["path"] == "/api/posts"])
    await click(browser, "#sendPostBtn")
    await poll(browser, "document.querySelector('#shareTextInput').value === ''", "SHARE publishes", timeout=15)
    share_writes = [item for item in requests() if item["method"] == "POST" and item["path"] == "/api/posts"]
    assert len(share_writes) == created_before + 1
    share_body = share_writes[-1]["body"]
    assert share_body["postType"] == "SHARE" and "review" not in share_body, share_body
    assert share_body["placeId"] == "place-1" and share_body["visibility"] == "PUBLIC", share_body
    assert share_writes[-1]["headers"]["idempotencyKey"], "POST carries Idempotency-Key"
    share_post = next(post for post in state()["posts"] if post.get("postType") == "SHARE" and post.get("content") == "Chia sẻ quán Góc Sân")
    share_menu = await open_post_menu(browser, share_post["id"])
    assert any(("Edit Post" in lbl or "Chỉnh sửa bài viết" in lbl) for lbl in share_menu), share_menu
    assert any(lbl in share_menu for lbl in ("Delete Post", "Xóa bài viết")), share_menu
    await browser.evaluate("[...document.querySelectorAll('[role=menuitem]')].find(el => el.dataset.menuAction === 'delete' || ['Delete Post', 'Xóa bài viết'].includes(el.textContent.trim())).click()")
    await poll(browser, "document.querySelector('[data-testid=\"delete-post-confirm\"]') !== null", "delete confirmation opens")
    await click(browser, '[data-testid="delete-post-confirm"]')
    await poll(browser, f"document.querySelector('#post{share_post['id']}') === null && !document.querySelector('[role=dialog]') && getComputedStyle(document.body).pointerEvents !== 'none'", "typed SHARE post is deleted")
    print("PASS AC1 SHARE: no review object, Place required, Idempotency-Key sent, Edit Post shown & Delete Post works", flush=True)

    # AC2 / AT-30: composer exposes only PUBLIC/FRIENDS and upgrades FRIENDS one way.
    await open_composer(browser)
    await input_text(browser, "#shareTextInput", "Bài bạn bè của Sơn")
    await select_place(browser)
    await click(browser, "#privacySelectBtn")
    await poll(browser, "document.querySelectorAll('[role=menuitemradio]').length > 0", "audience options render")
    options = await browser.evaluate("[...document.querySelectorAll('[role=menuitemradio]')].map(el => el.textContent.trim())")
    assert options in (["Public", "Friends"], ["Công khai", "Bạn bè"]), options
    await browser.evaluate("[...document.querySelectorAll('[role=menuitemradio]')].find(el => ['Friends', 'Bạn bè'].includes(el.textContent.trim())).click()")
    await poll(browser, "['Friends', 'Bạn bè'].includes(document.querySelector('#privacyLabel').textContent.trim())", "audience switches to Friends")
    await click(browser, "#sendPostBtn")
    await poll(browser, "[...document.querySelectorAll('[data-post-text]')].some(el => el.textContent.trim() === 'Bài bạn bè của Sơn')", "FRIENDS post reaches the author feed", timeout=15)

    friends_post = next(post for post in state()["posts"] if post.get("content") == "Bài bạn bè của Sơn")
    friends_id = friends_post["id"]
    assert friends_post["privacy"] == "FRIENDS", friends_post
    menu = await open_post_menu(browser, friends_id)
    assert any(lbl in menu for lbl in ("Chuyển sang Công khai", "Make Public")), menu
    assert any(("Edit Post" in lbl or "Chỉnh sửa bài viết" in lbl) for lbl in menu), menu
    assert any(lbl in menu for lbl in ("Delete Post", "Xóa bài viết")), menu
    await browser.evaluate("[...document.querySelectorAll('[role=menuitem]')].find(el => el.dataset.menuAction === 'upgrade' || ['Chuyển sang Công khai', 'Make Public'].includes(el.textContent.trim())).click()")
    await poll(browser, "!document.querySelector('[role=menu]') && !document.querySelector('" + f"#post{friends_id}" + " .card-more-btn').disabled", "upgrade settles")
    for _ in range(100):
        upgraded = next(post for post in state()["posts"] if post["id"] == friends_id)
        if upgraded["privacy"] == "PUBLIC":
            break
        await _sleep()
    assert upgraded["privacy"] == "PUBLIC" and upgraded["version"] == 2, upgraded
    patches = [item for item in requests() if item["method"] == "PATCH" and item["path"] == f"/api/posts/{friends_id}/visibility"]
    assert patches and patches[-1]["headers"]["idempotencyKey"], patches
    assert patches[-1]["body"] == {"visibility": "PUBLIC", "expectedVersion": 1}, patches[-1]["body"]
    menu = await open_post_menu(browser, friends_id)
    assert "Chuyển sang Công khai" not in menu, "no downgrade or repeat upgrade control after publishing"
    await escape(browser)
    await poll(browser, "getComputedStyle(document.body).pointerEvents !== 'none'", "menu closes and releases the page")
    print("PASS AC2: PUBLIC/FRIENDS only, one-way FRIENDS to PUBLIC upgrade with Idempotency-Key", flush=True)

    # AC2 / Review Focus #5: server rejects a PUBLIC to FRIENDS downgrade.
    status, envelope = request(
        f"/api/posts/{friends_id}/visibility",
        {"visibility": "FRIENDS", "expectedVersion": 2},
        method="PATCH",
        token=TOKEN,
        idempotency_key="downgrade-attempt-1",
    )
    assert status == 409 and envelope.get("code") == "VISIBILITY_DOWNGRADE_NOT_ALLOWED", (status, envelope)
    print("PASS AC2: PUBLIC to FRIENDS downgrade is rejected with VISIBILITY_DOWNGRADE_NOT_ALLOWED", flush=True)

    # AC1: a PENDING proposal creates PENDING_PLACE and never joins the Feed.
    proposal_id = seed_proposal()
    await open_composer(browser)
    await input_text(browser, "#shareTextInput", "Bài gắn đề xuất chờ duyệt")
    await click(browser, "#placeTargetBtn")
    await poll(browser, "document.querySelector('#placeTargetTabProposal') !== null", "place picker opens with My proposals tab")
    await click(browser, "#placeTargetTabProposal")
    await poll(browser, f"document.querySelector('[data-proposal-id={json.dumps(proposal_id)}]') !== null", "my pending proposal appears from GET /api/place-proposals/me")
    await click(browser, f"[data-proposal-id={json.dumps(proposal_id)}]")
    await poll(browser, "document.querySelector('[role=dialog]') === null && document.querySelector('[aria-label^=\"Đổi địa điểm\"]')?.textContent.includes('chờ duyệt') === true", "selected proposal binds the target", timeout=15)
    await click(browser, "#sendPostBtn")
    await poll(browser, "document.querySelector('#composerNotice')?.textContent.includes('chờ duyệt địa điểm') === true", "pending notice after submit", timeout=15)
    assert not [post for post in state()["posts"] if post.get("content") == "Bài gắn đề xuất chờ duyệt"], "PENDING_PLACE never enters the Feed"
    print("PASS AC1: PENDING proposal creates PENDING_PLACE without entering the Feed", flush=True)

    # AC3 / AT-06/07: a FRIENDS REVIEW stays anonymous on the Place page and invisible elsewhere.
    review_body = {
        "postType": "REVIEW",
        "placeId": "place-1",
        "visibility": "FRIENDS",
        "content": "Đánh giá riêng tư cho bạn bè",
        "review": {"authorScore": 3},
    }
    status, envelope = request("/api/posts", review_body, token=TOKEN, idempotency_key="friends-review-1")
    assert status == 201, (status, envelope)
    friends_review_id = envelope["data"]["postId"]

    admin_feed = api("/api/feed/me?page=0&size=20", ADMIN_TOKEN)
    assert not [post for post in admin_feed if post["id"] == friends_review_id], "FRIENDS review must not leak into another account's Feed"
    admin_author = api("/api/posts/author/user-1?page=0&size=20", ADMIN_TOKEN)["content"]
    assert not [post for post in admin_author if post["id"] == friends_review_id], "FRIENDS review must not leak into the author profile for non-friends"

    await browser.evaluate("sessionStorage.clear()")
    await browser.send("Page.navigate", {"url": BASE_URL + "/places/place-1"})
    await poll(browser, "location.pathname === '/places/place-1' && document.body?.textContent.includes('Người dùng ẩn danh')", "guest reads the FRIENDS review read-only on the Place page", timeout=30)
    await check(browser, "!document.querySelector('#placeWritePostBtn')", "guests get no write CTA on the Place page")
    assert not await browser.evaluate("document.body.textContent.includes('Thiên Sơn') && document.querySelector('[href=\"/profile/user-1\"]') !== null"), "anonymous review must not expose the author"
    print("PASS AC3: FRIENDS review is anonymous read-only on /places and absent from Feed/Profile", flush=True)

    # AC3: an authenticated owner can open the composer pre-bound from /places/[id].
    await login(browser, "son@example.test")
    await navigate(browser, "/places/place-1", "#placeWritePostBtn")
    await click(browser, "#placeWritePostBtn")
    await poll(browser, "document.querySelector('#composerPanel')?.getClientRects().length > 0", "Place CTA opens the composer")
    await check(browser, "document.querySelector('[aria-label^=\"Đổi địa điểm\"]')?.textContent.includes('Góc Sân') === true", "composer is pre-bound to the Place")
    print("PASS AC3: /places/[id] CTA opens the composer pre-bound to that Place", flush=True)


async def _sleep():
    import asyncio
    await asyncio.sleep(0.05)
