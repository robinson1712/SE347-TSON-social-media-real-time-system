"""Connected 6-role browser E2E for SE214-73 (#50): Profile View/Update & Access Matrix.

Covers Owner, Friend, Follow-only, Stranger, Blocked, and Guest against the local test
HTTP/STOMP fixture (not live Java), plus responsive/theme craft checks at 1440x900 and 375x812.
"""
import base64
import json
import os
from pathlib import Path
import tempfile
import urllib.error
import urllib.request

from test_connected_screens import navigate, server_check
from test_next import BASE_URL, check, click, input_text, poll, submit, viewport

FIXTURE = os.environ.get("FIXTURE_URL", "http://127.0.0.1:3399").rstrip("/")
PNG_BYTES = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII="
)

UPDATED_NAME = "Thiên Sơn Hồ Sơ"
UPDATED_BIO = "Kỹ sư hệ thống mạng xã hội thời gian thực"
UPDATED_LOCATION = "Đà Nẵng"
UPDATED_WORKPLACE = "Phòng Lab SE214"
UPDATED_DOB = "2001-08-19"
UPDATED_DOB_DISPLAY = "19/08/2001"
UPDATED_GENDER = "MALE"
UPDATED_GENDER_DISPLAY = "Nam"

PUBLIC_POST_TEXT = "Bài công khai SE214-73 của chủ hồ sơ"
FRIENDS_SHARE_TEXT = "Chia sẻ chế độ bạn bè tại Góc Sân SE214-73"
FRIENDS_REVIEW_TEXT = "Đánh giá chế độ bạn bè tại Góc Sân SE214-73"
DENIED_MESSAGE = "Bài viết không tồn tại hoặc bạn không có quyền xem."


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


def state():
    return request("/__test/state", method="GET")[1]


def seed_content():
    status, envelope = request(
        "/__test/seed-place",
        {
            "place": {
                "id": "place-1",
                "name": "Cà phê Góc Sân",
                "primaryCategoryId": "cafe",
                "secondaryCategoryIds": [],
                "businessStatus": "ACTIVE",
                "recordStatus": "ACTIVE",
                "location": {
                    "address": "227 Nguyễn Văn Cừ, Q.5, TP.HCM",
                    "latitude": 10.7735,
                    "longitude": 106.659,
                },
            },
            "rating": {"placeId": "place-1", "rating": 5.0, "nReview": 1, "summaryVersion": 1},
        },
    )
    assert status == 200, (status, envelope)

    status, pub = request(
        "/api/posts",
        {"content": PUBLIC_POST_TEXT, "privacy": "PUBLIC"},
        token="access-user-1",
    )
    assert status == 201, (status, pub)

    status, share = request(
        "/api/posts",
        {
            "postType": "SHARE",
            "visibility": "FRIENDS",
            "placeId": "place-1",
            "content": FRIENDS_SHARE_TEXT,
        },
        token="access-user-1",
        idempotency_key="se214-73-friends-share",
    )
    assert status == 201, (status, share)

    status, review = request(
        "/api/posts",
        {
            "postType": "REVIEW",
            "visibility": "FRIENDS",
            "placeId": "place-1",
            "content": FRIENDS_REVIEW_TEXT,
            "review": {"authorScore": 5},
        },
        token="access-user-1",
        idempotency_key="se214-73-friends-review",
    )
    assert status == 201, (status, review)

    return {
        "public_id": pub["data"]["id"],
        "friends_share_id": share["data"]["postId"],
        "friends_review_id": review["data"]["postId"],
    }


async def hit(browser, selector):
    """Settle the screen wrapper animation before clicking to prevent mid-motion pointer misses."""
    await poll(browser, f"Boolean(document.querySelector({json.dumps(selector)}))", f"find {selector}")
    await browser.evaluate(f"""
      new Promise(resolve => {{
        const element = document.querySelector({json.dumps(selector)});
        let previous = element.getBoundingClientRect();
        const step = () => {{
          const current = element.getBoundingClientRect();
          if (current.x === previous.x && current.y === previous.y && current.width === previous.width) return resolve(true);
          previous = current;
          requestAnimationFrame(step);
        }};
        requestAnimationFrame(step);
      }})
    """)
    await click(browser, selector)


async def login(browser, email):
    await navigate(browser, "/login", "#login-email")
    await input_text(browser, "#login-email", email)
    await input_text(browser, "#login-password", "Passw0rd!test")
    await submit(browser, ".login-form")
    await poll(
        browser,
        "location.pathname === '/' && document.querySelector('.nav-item')",
        f"signed in as {email} through login form",
        timeout=30,
    )


async def logout(browser):
    from connected_ui_helpers import sign_out_via_settings
    await sign_out_via_settings(browser)


async def upload_profile_image(browser, input_selector, file_path, expected_status_text):
    document = await browser.send("DOM.getDocument")
    node = await browser.send(
        "DOM.querySelector",
        {"nodeId": document["root"]["nodeId"], "selector": input_selector},
    )
    assert node["nodeId"], f"missing file input {input_selector}"
    await browser.send("DOM.setFileInputFiles", {"nodeId": node["nodeId"], "files": [str(file_path)]})
    await browser.evaluate(f"""(() => {{
      const el = document.querySelector({json.dumps(input_selector)});
      if (el && el.files && el.files.length > 0) {{
        el.dispatchEvent(new Event('input', {{ bubbles: true }}));
        el.dispatchEvent(new Event('change', {{ bubbles: true }}));
      }}
    }})()""")
    await poll(
        browser,
        f"document.querySelector('.profile-media-feedback[role=\"status\"]')?.textContent.includes({json.dumps(expected_status_text)}) && !document.querySelector({json.dumps(input_selector)})?.disabled",
        f"upload completed: {expected_status_text}",
        timeout=15,
    )


async def assert_post_denied(browser, post_id, forbidden_text, label):
    await navigate(browser, f"/post/{post_id}", ".post-access-denied")
    await check(
        browser,
        f"""document.querySelector('.post-access-denied[role="status"]')?.textContent.includes({json.dumps(DENIED_MESSAGE)})
            && !document.querySelector('#post{post_id}')
            && !document.body.textContent.includes({json.dumps(forbidden_text)})""",
        label,
    )


async def assert_place_anonymous_review_only(browser, role_label, *, expect_write_cta):
    await navigate(browser, "/places/place-1", '[data-testid="place-directions-link"]')
    await poll(
        browser,
        f"document.body.innerText.includes({json.dumps(FRIENDS_REVIEW_TEXT)}) && document.body.innerText.includes('Người dùng ẩn danh')",
        f"{role_label}: /places/place-1 renders ANONYMOUS_READ_ONLY FRIENDS REVIEW (AT-07)",
        timeout=15,
    )
    await check(
        browser,
        f"""document.body.innerText.includes('Chỉ đọc · Bạn bè')
            && !document.body.innerText.includes({json.dumps(FRIENDS_SHARE_TEXT)})
            && !document.body.innerText.includes({json.dumps(UPDATED_NAME)})
            && !document.body.innerText.includes('Thiên Sơn')""",
        f"{role_label}: /places/place-1 hides FRIENDS SHARE and hides author identity on anonymous review",
    )
    if not expect_write_cta:
        await check(
            browser,
            "document.querySelector('#placeWritePostBtn') === null && document.querySelectorAll('a[href^=\"/profile/\"]').length === 0",
            f"{role_label}: /places/place-1 has no write CTA and no profile links",
        )


async def run(browser):
    shared = seed_content()

    # =========================================================================
    # ROLE 1 — Owner (son@example.test / user-1)
    # =========================================================================
    await login(browser, "son@example.test")
    await navigate(browser, "/profile/edit", '[data-form="profile-edit"]')

    with tempfile.TemporaryDirectory(prefix="se214-73-media-") as media_dir:
        avatar_file = Path(media_dir) / "owner-avatar.png"
        cover_file = Path(media_dir) / "owner-cover.png"
        avatar_file.write_bytes(PNG_BYTES)
        cover_file.write_bytes(PNG_BYTES)

        await upload_profile_image(browser, 'input[data-input="avatar"]', avatar_file, "Đã cập nhật ảnh đại diện")
        await upload_profile_image(browser, 'input[data-input="cover"]', cover_file, "Đã cập nhật ảnh bìa")

    await server_check(
        lambda s: any(p["id"] == "user-1" and "owner-avatar.png" in (p.get("avatarUrl") or "") and "owner-cover.png" in (p.get("coverUrl") or "") for p in s["profiles"]),
        "Owner avatar and cover URLs persisted on backend",
    )

    await input_text(browser, '[name="name"]', UPDATED_NAME)
    await input_text(browser, '[name="workplace"]', UPDATED_WORKPLACE)
    await input_text(browser, '[name="bio"]', UPDATED_BIO)
    await input_text(browser, '[name="location"]', UPDATED_LOCATION)
    await input_text(browser, '[name="dob"]', UPDATED_DOB)
    await input_text(browser, '[name="gender"]', UPDATED_GENDER)
    await submit(browser, '[data-form="profile-edit"]')
    await poll(
        browser,
        "/(?:Đã lưu hồ sơ|Profile saved)/.test(document.querySelector('[data-profile-edit-status]')?.textContent || '')",
        "Owner profile save confirmed",
        timeout=15,
    )

    # Full reload on /profile/edit must hydrate every updated field and uploaded avatar/cover
    previous_document = await browser.evaluate("performance.timeOrigin")
    await browser.send("Page.reload")
    await poll(
        browser,
        f"""performance.timeOrigin !== {json.dumps(previous_document)}
            && document.querySelector('[name="name"]')?.value === {json.dumps(UPDATED_NAME)}
            && document.querySelector('[name="workplace"]')?.value === {json.dumps(UPDATED_WORKPLACE)}
            && document.querySelector('[name="bio"]')?.value === {json.dumps(UPDATED_BIO)}
            && document.querySelector('[name="location"]')?.value === {json.dumps(UPDATED_LOCATION)}
            && document.querySelector('[name="dob"]')?.value === {json.dumps(UPDATED_DOB)}
            && document.querySelector('[name="gender"]')?.value === {json.dumps(UPDATED_GENDER)}""",
        "Owner /profile/edit hydrates every updated field after full reload",
        timeout=30,
    )
    await check(
        browser,
        """document.querySelector('.profile-media-frame[data-kind="avatar"] img')?.getAttribute('src')?.includes('owner-avatar.png')
           && document.querySelector('.profile-media-frame[data-kind="cover"] img')?.getAttribute('src')?.includes('owner-cover.png')""",
        "Owner /profile/edit persists uploaded avatar and cover URLs after full reload",
    )

    # Toggle readReceiptsEnabled on /settings and verify persistence across reload
    await navigate(browser, "/settings", '[data-form="settings"]')
    await hit(browser, '[data-testid="settings-read-receipts-switch"]')
    await check(browser, "!document.querySelector('[name=\"readReceiptsEnabled\"]').checked", "readReceiptsEnabled toggled off")
    await submit(browser, '[data-form="settings"]')
    await poll(
        browser,
        "/(?:Đã lưu cài đặt|Changes saved\\.)/.test(document.querySelector('[data-settings-status]')?.textContent || '')",
        "Owner settings save confirmed",
        timeout=15,
    )
    previous_document = await browser.evaluate("performance.timeOrigin")
    await browser.send("Page.reload")
    await poll(
        browser,
        f"""performance.timeOrigin !== {json.dumps(previous_document)}
            && document.querySelector('[name="readReceiptsEnabled"]')?.checked === false""",
        "Owner /settings hydrates readReceiptsEnabled after full reload",
        timeout=30,
    )

    # Owner /profile shows metadata + all own PUBLIC + FRIENDS SHARE + FRIENDS REVIEW
    await navigate(browser, "/profile", ".profile-heading")
    await poll(
        browser,
        f"""document.querySelector('.profile-heading h2')?.textContent === {json.dumps(UPDATED_NAME)}
            && document.body.textContent.includes({json.dumps(UPDATED_WORKPLACE)})
            && document.body.textContent.includes({json.dumps(UPDATED_LOCATION)})
            && document.body.textContent.includes({json.dumps(UPDATED_GENDER_DISPLAY)})
            && document.body.textContent.includes({json.dumps(UPDATED_DOB_DISPLAY)})
            && document.body.textContent.includes({json.dumps(PUBLIC_POST_TEXT)})
            && document.body.textContent.includes({json.dumps(FRIENDS_SHARE_TEXT)})
            && document.body.textContent.includes({json.dumps(FRIENDS_REVIEW_TEXT)})""",
        "Owner /profile renders full metadata and own PUBLIC + FRIENDS SHARE & REVIEW posts",
        timeout=15,
    )

    # Responsive & Theme Craft Floor on /profile/edit, /settings and /profile (1440x900 & 375x812, light & dark)
    from connected_ui_helpers import set_theme
    for width, height in ((1440, 900), (375, 812)):
        await viewport(browser, width, height)
        for route, selector in (("/profile/edit", '[data-form="profile-edit"]'), ("/settings", '[data-form="settings"]'), ("/profile", ".profile-heading")):
            await navigate(browser, route, selector)
            await check(
                browser,
                "document.documentElement.scrollWidth <= window.innerWidth",
                f"no horizontal overflow {route} @{width}x{height} light",
            )
            await set_theme(browser, "dark")
            await check(
                browser,
                "document.documentElement.scrollWidth <= window.innerWidth",
                f"no horizontal overflow {route} @{width}x{height} dark",
            )
            await set_theme(browser, "light")
    await viewport(browser, 1440, 900)
    await logout(browser)

    # =========================================================================
    # ROLE 2 — Friend (friend@example.test / user-2)
    # =========================================================================
    await login(browser, "friend@example.test")
    await navigate(browser, "/profile/user-1", ".profile-heading")
    await poll(
        browser,
        f"""document.querySelector('.profile-heading h2')?.textContent === {json.dumps(UPDATED_NAME)}
            && document.body.textContent.includes({json.dumps(UPDATED_WORKPLACE)})
            && document.body.textContent.includes({json.dumps(UPDATED_DOB_DISPLAY)})
            && document.body.textContent.includes({json.dumps(PUBLIC_POST_TEXT)})
            && document.body.textContent.includes({json.dumps(FRIENDS_SHARE_TEXT)})
            && document.body.textContent.includes({json.dumps(FRIENDS_REVIEW_TEXT)})""",
        "Friend sees full profile metadata and PUBLIC + FRIENDS SHARE & REVIEW posts",
        timeout=15,
    )
    await navigate(browser, f"/post/{shared['friends_share_id']}", f"#post{shared['friends_share_id']}")
    await check(
        browser,
        f"document.querySelector('#post{shared['friends_share_id']}')?.textContent.includes({json.dumps(FRIENDS_SHARE_TEXT)})",
        "Friend direct /post/{friendsShareId} renders full PostCard",
    )
    await navigate(browser, f"/post/{shared['friends_review_id']}", f"#post{shared['friends_review_id']}")
    await check(
        browser,
        f"document.querySelector('#post{shared['friends_review_id']}')?.textContent.includes({json.dumps(FRIENDS_REVIEW_TEXT)})",
        "Friend direct /post/{friendsReviewId} renders full PostCard",
    )
    await logout(browser)

    # =========================================================================
    # ROLE 3 — Follow-only (sender@example.test / user-3)
    # =========================================================================
    status, _ = request("/api/users/friend-requests/friendship-1/decline", method="PUT", token="access-user-3")
    assert status == 200, status
    status, _ = request("/api/users/user-1/follow", method="POST", token="access-user-3")
    assert status == 200, status

    await login(browser, "sender@example.test")
    await navigate(browser, "/profile/user-1", ".profile-heading")
    await poll(
        browser,
        f"""document.querySelector('.relationship-badge[data-tone="follow"]')?.textContent === 'Đang theo dõi'
            && document.body.textContent.includes('Chỉ xem bài Công khai')
            && document.body.textContent.includes({json.dumps(PUBLIC_POST_TEXT)})""",
        "Follow-only sees follow badge and PUBLIC post only",
        timeout=15,
    )
    await check(
        browser,
        f"!document.body.textContent.includes({json.dumps(FRIENDS_SHARE_TEXT)}) && !document.body.textContent.includes({json.dumps(FRIENDS_REVIEW_TEXT)})",
        "Follow-only sees zero FRIENDS content on /profile/user-1 (AT-08)",
    )
    await assert_post_denied(browser, shared["friends_share_id"], FRIENDS_SHARE_TEXT, "Follow-only direct FRIENDS SHARE denied")
    await assert_post_denied(browser, shared["friends_review_id"], FRIENDS_REVIEW_TEXT, "Follow-only direct FRIENDS REVIEW denied")
    await assert_place_anonymous_review_only(browser, "Follow-only", expect_write_cta=True)
    await logout(browser)

    # =========================================================================
    # ROLE 4 — Stranger (stranger@example.test / user-4)
    # =========================================================================
    await login(browser, "stranger@example.test")
    await navigate(browser, "/profile/user-1", ".profile-heading")
    await poll(
        browser,
        f"document.body.textContent.includes({json.dumps(PUBLIC_POST_TEXT)})",
        "Stranger sees PUBLIC post on /profile/user-1",
        timeout=15,
    )
    await check(
        browser,
        f"!document.body.textContent.includes({json.dumps(FRIENDS_SHARE_TEXT)}) && !document.body.textContent.includes({json.dumps(FRIENDS_REVIEW_TEXT)})",
        "Stranger sees zero FRIENDS content on /profile/user-1",
    )
    await assert_post_denied(browser, shared["friends_share_id"], FRIENDS_SHARE_TEXT, "Stranger direct FRIENDS SHARE denied")
    await assert_post_denied(browser, shared["friends_review_id"], FRIENDS_REVIEW_TEXT, "Stranger direct FRIENDS REVIEW denied")
    await assert_place_anonymous_review_only(browser, "Stranger", expect_write_cta=True)
    await logout(browser)

    # =========================================================================
    # ROLE 5 — Blocked (user-1 blocks user-2)
    # =========================================================================
    await login(browser, "son@example.test")
    await navigate(browser, "/profile/user-2", ".profile-heading")
    await poll(
        browser,
        "document.querySelector('[data-action=\"unfriend\"]') !== null && document.querySelector('[data-action=\"block\"]') !== null",
        "user-2 relationship actions settled before block click",
        timeout=15,
    )
    await hit(browser, '[data-action="block"]')
    await poll(browser, "document.querySelector('[data-action=\"confirm-block\"]') !== null", "block confirm dialog opens")
    await hit(browser, '[data-action="confirm-block"]')
    await poll(
        browser,
        """document.querySelector('.relationship-notice')?.textContent.includes('Bạn đã chặn')
           && document.querySelector('[data-action="unblock"]') !== null""",
        "Blocker sees blocked notice and Bỏ chặn on /profile/user-2",
        timeout=15,
    )
    await check(
        browser,
        """document.querySelector('.profile-meta-list') === null
           && document.querySelector('#profilePosts.profile-posts-locked') !== null
           && document.querySelectorAll('#profilePosts article').length === 0""",
        "Blocked profile hides restricted metadata (workplace/dob/gender) and hides all posts",
    )
    await logout(browser)

    await login(browser, "friend@example.test")
    await navigate(browser, "/profile/user-1", ".profile-heading")
    await poll(
        browser,
        "document.querySelector('#profilePosts') !== null",
        "Blocked viewer loads /profile/user-1",
        timeout=15,
    )
    await check(
        browser,
        f"""document.querySelectorAll('#profilePosts article').length === 0
            && !document.body.textContent.includes({json.dumps(PUBLIC_POST_TEXT)})
            && !document.body.textContent.includes({json.dumps(FRIENDS_SHARE_TEXT)})
            && !document.body.textContent.includes({json.dumps(FRIENDS_REVIEW_TEXT)})""",
        "Blocked viewer sees zero posts on /profile/user-1",
    )
    await assert_post_denied(browser, shared["friends_share_id"], FRIENDS_SHARE_TEXT, "Blocked viewer direct FRIENDS SHARE denied")
    await assert_post_denied(browser, shared["public_id"], PUBLIC_POST_TEXT, "Blocked viewer direct PUBLIC post denied")
    blocked_place_status, blocked_place_body = request("/api/places/place-1/posts", method="GET", token="access-user-2")
    assert blocked_place_status == 200 and blocked_place_body["data"]["content"] == [], (blocked_place_status, blocked_place_body)
    await navigate(browser, "/places/place-1", '[data-testid="place-directions-link"]')
    await poll(
        browser,
        "document.body.innerText.includes('Chưa có bài viết nào tại địa điểm này.')",
        "Blocked viewer sees zero posts from blocker on /places/place-1",
        timeout=15,
    )
    await check(
        browser,
        f"""!document.body.innerText.includes({json.dumps(FRIENDS_REVIEW_TEXT)})
            && !document.body.innerText.includes({json.dumps(FRIENDS_SHARE_TEXT)})
            && !document.body.innerText.includes({json.dumps(PUBLIC_POST_TEXT)})
            && !document.body.innerText.includes('Người dùng ẩn danh')""",
        "Blocked viewer sees neither FRIENDS SHARE nor anonymous FRIENDS REVIEW on /places/place-1",
    )
    await logout(browser)

    # =========================================================================
    # ROLE 6 — Guest (unauthenticated)
    # =========================================================================
    await browser.send("Page.navigate", {"url": BASE_URL + "/profile/user-1"})
    await poll(
        browser,
        "location.pathname === '/login' && document.querySelector('#login-email') !== null",
        "Guest visiting /profile/user-1 redirects to /login",
        timeout=20,
    )

    assert request("/api/users/user-1", method="GET")[0] == 401, "Guest GET /api/users/user-1 must be 401"
    assert request("/api/posts/author/user-1", method="GET")[0] == 401, "Guest GET /api/posts/author/user-1 must be 401"
    guest_post_status, guest_post_body = request(f"/api/posts/{shared['friends_review_id']}", method="GET")
    assert guest_post_status == 404 and guest_post_body.get("code") == "RESOURCE_NOT_FOUND", (guest_post_status, guest_post_body)

    await assert_place_anonymous_review_only(browser, "Guest", expect_write_cta=False)

    await viewport(browser, 1440, 900)
    print("PASS SE214-73 6-role profile view/update and access matrix (Owner, Friend, Follow-only, Stranger, Blocked, Guest)", flush=True)
