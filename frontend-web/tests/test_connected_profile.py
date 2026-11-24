"""PB-63 browser regressions: Profile view/update, private fields, media ownership, Block, and REVIEW FRIENDS privacy."""
import base64
import json
from pathlib import Path
import tempfile
import urllib.error
import urllib.request

from test_connected_posts import FIXTURE, control
from test_connected_screens import navigate, server_check
from test_next import check, click, input_text, poll, submit

PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aNioAAAAASUVORK5CYII="


def api_call(path, method="GET", body=None, token=None, headers=None):
    all_headers = {"Content-Type": "application/json", **(headers or {})}
    if token:
        all_headers["Authorization"] = f"Bearer {token}"
    request = urllib.request.Request(
        FIXTURE + path,
        data=json.dumps(body).encode() if body is not None else None,
        headers=all_headers,
        method=method,
    )
    try:
        with urllib.request.urlopen(request, timeout=10) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as error:
        return error.code, json.load(error)


def upload_image(token, purpose, filename="photo.png"):
    boundary = "pb63-browser-upload-boundary"
    raw = base64.b64decode(PNG)
    body = (
        f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{filename}"\r\n'
        f'Content-Type: image/png\r\n\r\n'.encode()
        + raw
        + f'\r\n--{boundary}--\r\n'.encode()
    )
    request = urllib.request.Request(
        f"{FIXTURE}/api/media/upload?purpose={purpose}",
        data=body,
        headers={
            "Content-Type": f"multipart/form-data; boundary={boundary}",
            "Authorization": f"Bearer {token}",
        },
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=10) as response:
        return json.load(response)["data"]


async def login(browser, email):
    await navigate(browser, "/login", "#login-email")
    await input_text(browser, "#login-email", email)
    await input_text(browser, "#login-password", "Passw0rd!test")
    await submit(browser, ".login-form")
    await poll(browser, "location.pathname === '/' && document.querySelector('.nav-item')", "login " + email, timeout=30)


async def run(browser):
    token_a = control("/api/auth/login", {"email": "son@example.test", "password": "Passw0rd!test"})["data"]["accessToken"]
    token_b = control("/api/auth/login", {"email": "friend@example.test", "password": "Passw0rd!test"})["data"]["accessToken"]
    token_c = control("/api/auth/login", {"email": "outsider@example.test", "password": "Passw0rd!test"})["data"]["accessToken"]

    # AC1: Owner sees dob & readReceiptsEnabled on own profile; non-owner profile hides them in API & UI.
    status_other, other_body = api_call("/api/users/user-2", token=token_a)
    assert status_other == 200
    assert "dob" not in other_body["data"] and "readReceiptsEnabled" not in other_body["data"], other_body

    await login(browser, "son@example.test")
    await navigate(browser, "/profile", '[data-testid="profile-private-info"]')
    await check(browser, "document.querySelector('[data-testid=\"profile-dob\"]')?.textContent.includes('2000-01-01')", "owner profile shows dob")
    await check(browser, "document.querySelector('[data-testid=\"profile-read-receipts\"]')?.textContent.includes('Đang bật')", "owner profile shows read receipts")
    await check(browser, "Boolean(document.querySelector('.profile-heading a[href=\"/settings\"]'))", "owner sees Edit profile link")

    await navigate(browser, "/profile/user-2", ".profile-heading")
    await check(browser, "!document.querySelector('[data-testid=\"profile-private-info\"]')", "other profile never renders private fields")
    await check(browser, "!document.querySelector('.profile-heading a[href=\"/settings\"]')", "other profile hides Edit profile link")
    print("PASS PB-63 AC1: owner-only fields visible on own profile and hidden on other profiles", flush=True)

    # AC2: Update all UpdateProfileRequest fields + upload avatar & cover via separate endpoints and reload.
    await navigate(browser, "/settings", '[data-form="settings"]')
    await input_text(browser, '[name="name"]', "Thiên Sơn PB63")
    await input_text(browser, '[name="bio"]', "Bio mới PB63")
    await input_text(browser, '[name="location"]', "Đà Nẵng")
    await input_text(browser, '[name="workplace"]', "UIT SE347")
    await browser.evaluate("""
        (() => {
            const dob = document.querySelector('[name="dob"]');
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
            setter.call(dob, '1999-09-15');
            dob.dispatchEvent(new Event('input', {bubbles: true}));
            dob.dispatchEvent(new Event('change', {bubbles: true}));
            const gender = document.querySelector('[name="gender"]');
            gender.value = 'MALE';
            gender.dispatchEvent(new Event('change', {bubbles: true}));
            const rr = document.querySelector('[name="readReceiptsEnabled"]');
            if (rr.checked) rr.click();
        })()
    """)
    await submit(browser, '[data-form="settings"]')
    await server_check(
        lambda s: any(
            p["id"] == "user-1"
            and p["fullName"] == "Thiên Sơn PB63"
            and p["workplace"] == "UIT SE347"
            and p["dob"] == "1999-09-15"
            and p["gender"] == "MALE"
            and p["readReceiptsEnabled"] is False
            for p in s["profiles"]
        ),
        "all profile fields persisted to backend",
    )

    with tempfile.TemporaryDirectory(prefix="pb63-media-") as folder:
        avatar_file = Path(folder) / "avatar.png"
        cover_file = Path(folder) / "cover.png"
        avatar_file.write_bytes(base64.b64decode(PNG))
        cover_file.write_bytes(base64.b64decode(PNG))
        doc = await browser.send("DOM.getDocument")
        avatar_input = await browser.send("DOM.querySelector", {"nodeId": doc["root"]["nodeId"], "selector": '[data-testid="avatar-upload-input"]'})
        await browser.send("DOM.setFileInputFiles", {"nodeId": avatar_input["nodeId"], "files": [str(avatar_file)]})
        await poll(browser, "document.querySelector('[data-media-status]')?.textContent.includes('ảnh đại diện')", "avatar updated via upload + PUT /api/users/me/avatar")
        cover_input = await browser.send("DOM.querySelector", {"nodeId": doc["root"]["nodeId"], "selector": '[data-testid="cover-upload-input"]'})
        await browser.send("DOM.setFileInputFiles", {"nodeId": cover_input["nodeId"], "files": [str(cover_file)]})
        await poll(browser, "document.querySelector('[data-media-status]')?.textContent.includes('ảnh bìa')", "cover updated via upload + PUT /api/users/me/cover")

    await navigate(browser, "/profile", '[data-testid="profile-dob"]')
    await check(browser, "document.querySelector('.profile-heading h2')?.textContent === 'Thiên Sơn PB63'", "reloaded profile keeps updated fullName")
    await check(browser, "document.querySelector('[data-testid=\"profile-workplace\"]')?.textContent.includes('UIT SE347')", "reloaded profile keeps workplace")
    await check(browser, "document.querySelector('[data-testid=\"profile-gender\"]')?.textContent.includes('Nam')", "reloaded profile keeps gender")
    await check(browser, "document.querySelector('[data-testid=\"profile-dob\"]')?.textContent.includes('1999-09-15')", "reloaded profile keeps dob")
    await check(browser, "document.querySelector('[data-testid=\"profile-read-receipts\"]')?.textContent.includes('Đang tắt')", "reloaded profile keeps readReceiptsEnabled=false")
    state = control("/__test/state")
    profile_a = next(p for p in state["profiles"] if p["id"] == "user-1")
    profile_b = next(p for p in state["profiles"] if p["id"] == "user-2")
    assert profile_a["id"] == "user-1" and "/AVATAR/user-1/" in profile_a["avatarUrl"] and "/COVER/user-1/" in profile_a["coverUrl"]
    assert profile_b["fullName"] == "Bạn Kiểm Thử"
    print("PASS PB-63 AC2: profile fields + avatar/cover updated and persisted consistently", flush=True)

    # AC3 & AC4: Guest 401, B cannot edit A, invalid payload atomic rejection, foreign media rejected 403.
    guest_status, _ = api_call("/api/users/me", method="PUT", body={"fullName": "Guest"})
    assert guest_status == 401, guest_status
    b_status, b_updated = api_call("/api/users/me", method="PUT", token=token_b, body={"fullName": "B Tự Sửa"})
    assert b_status == 200 and b_updated["data"]["id"] == "user-2"
    assert next(p for p in control("/__test/state")["profiles"] if p["id"] == "user-1")["fullName"] == "Thiên Sơn PB63"

    invalid_status, _ = api_call("/api/users/me", method="PUT", token=token_a, body={"fullName": "Không lưu", "dob": "2999-01-01"})
    assert invalid_status == 400, invalid_status
    assert next(p for p in control("/__test/state")["profiles"] if p["id"] == "user-1")["fullName"] == "Thiên Sơn PB63"

    foreign_avatar = upload_image(token_b, "AVATAR", "b-owned.png")
    steal_status, _ = api_call(
        "/api/users/me/avatar",
        method="PUT",
        token=token_a,
        body={"mediaId": foreign_avatar["id"], "mediaUrl": foreign_avatar["url"]},
    )
    assert steal_status == 403, steal_status
    assert next(p for p in control("/__test/state")["profiles"] if p["id"] == "user-1")["avatarUrl"] == profile_a["avatarUrl"]
    print("PASS PB-63 AC3/AC4: guest 401, token isolation, atomic validation and foreign media rejection", flush=True)

    # AC6: User A posts REVIEW FRIENDS and SHARE FRIENDS at place-test.
    r_status, _ = api_call(
        "/api/posts",
        method="POST",
        token=token_a,
        headers={"Idempotency-Key": "pb63-browser-review"},
        body={
            "postType": "REVIEW",
            "visibility": "FRIENDS",
            "placeId": "place-test",
            "content": "Đánh giá chỉ bạn bè tại quán P",
            "review": {"authorScore": 5},
        },
    )
    assert r_status == 201, r_status
    s_status, _ = api_call(
        "/api/posts",
        method="POST",
        token=token_a,
        headers={"Idempotency-Key": "pb63-browser-share"},
        body={
            "postType": "SHARE",
            "visibility": "FRIENDS",
            "placeId": "place-test",
            "content": "Chia sẻ chỉ bạn bè tại quán P",
        },
    )
    assert s_status == 201, s_status

    # Switch to outsider user-3 (not Friend with user-1).
    await click(browser, '[aria-label="Sign out"]')
    await poll(browser, "document.querySelector('#login-email')", "signed out user-1")
    await login(browser, "outsider@example.test")

    await navigate(browser, "/profile/user-1", '[data-action="follow"][data-value="user-1"]')
    await click(browser, '[data-action="follow"][data-value="user-1"]')
    await poll(browser, "document.querySelector('[data-action=\"follow\"][data-value=\"user-1\"]')?.textContent.trim() === 'Following'", "outsider follows user-1")

    # Reload profile while Following user-1: must NOT see REVIEW FRIENDS or SHARE FRIENDS.
    await navigate(browser, "/profile/user-1", "#profilePosts")
    await poll(browser, "document.querySelector('#profilePosts')?.textContent.includes('Bài viết của Thiên Sơn')", "public post loads on profile")
    assert not await browser.evaluate("document.querySelector('#profilePosts').textContent.includes('Đánh giá chỉ bạn bè tại quán P')"), "REVIEW FRIENDS must never appear on Profile for follower"
    assert not await browser.evaluate("document.querySelector('#profilePosts').textContent.includes('Chia sẻ chỉ bạn bè tại quán P')"), "SHARE FRIENDS must never appear on Profile for follower"

    # Open Place P as follower user-3: REVIEW FRIENDS appears ONLY as anonymous read-only projection without author link.
    await navigate(browser, "/places/place-test", "#place-reviews")
    await poll(browser, "document.querySelector('#place-reviews')?.textContent.includes('Đánh giá chỉ bạn bè tại quán P')", "anonymous REVIEW FRIENDS visible at Place")
    assert await browser.evaluate("""
        (() => {
            const item = [...document.querySelectorAll('#place-reviews li')].find(el => el.textContent.includes('Đánh giá chỉ bạn bè tại quán P'));
            return Boolean(item)
                && item.dataset.accessMode === 'ANONYMOUS_READ_ONLY'
                && item.textContent.includes('Người dùng ẩn danh')
                && item.textContent.includes('Chỉ đọc')
                && !item.textContent.includes('Thiên Sơn PB63')
                && !item.querySelector('a[href*="/profile/"]');
        })()
    """), "REVIEW FRIENDS at Place must be anonymous read-only with no profile link"
    assert not await browser.evaluate("document.querySelector('#place-reviews').textContent.includes('Chia sẻ chỉ bạn bè tại quán P')")
    print("PASS PB-63 AC6: Follow-only outsider sees no REVIEW/SHARE FRIENDS on Profile and anonymous read-only at Place", flush=True)

    # AC5: User A blocks user-3 -> user-3 opening /profile/user-1 sees blocked state, no Follow/profile data, and safe navigation.
    block_status, _ = api_call("/api/users/user-3/block", method="POST", token=token_a)
    assert block_status == 200, block_status
    follow_blocked_status, _ = api_call("/api/users/user-1/follow", method="POST", token=token_c)
    assert follow_blocked_status == 403, follow_blocked_status

    await navigate(browser, "/profile/user-1", '[data-testid="profile-blocked"]')
    await check(browser, "document.querySelector('[data-testid=\"profile-blocked\"]')?.textContent.includes('thiết lập chặn')", "blocked state message visible")
    assert not await browser.evaluate("Boolean(document.querySelector('[data-action=\"follow\"]'))"), "blocked profile hides Follow button"
    assert not await browser.evaluate("document.querySelector('#screenContent').textContent.includes('Thiên Sơn PB63')"), "blocked profile hides profile details"
    assert not await browser.evaluate("document.querySelector('#screenContent').textContent.includes('Bài viết của Thiên Sơn')"), "blocked profile hides author posts"
    await click(browser, '[data-testid="profile-blocked"] a[href="/friends"]')
    await poll(browser, "location.pathname === '/friends'", "safe navigation out of blocked profile works", timeout=20)
    print("PASS PB-63 AC5: blocked viewer sees safe block screen, cannot follow, and navigates safely", flush=True)
