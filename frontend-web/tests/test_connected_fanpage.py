"""Connected Chrome E2E tests for SE214-43 Fanpage UI (FR-17, BR-15, BR-16, BR-18, BR-28, AT-31, AT-32)."""
import base64
import json
from pathlib import Path
import tempfile

from run_connected import chrome, control
from test_connected_screens import navigate
from test_next import BASE_URL, check, click, input_text, poll, select_option, submit

PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII="


async def logout(browser):
    from connected_ui_helpers import sign_out_via_settings
    await sign_out_via_settings(browser)


async def login(browser, email):
    await navigate(browser, "/login", "#login-email")
    await click(browser, '[aria-label="Hiện mật khẩu"]')
    await check(browser, 'document.querySelector("#login-password").type === "text"', "login controls hydrated")
    await input_text(browser, "#login-email", email)
    await input_text(browser, "#login-password", "Passw0rd!test")
    await submit(browser, ".login-form")
    await poll(browser, "location.pathname === '/' && document.querySelector('.nav-item')", f"login {email}", timeout=30)


async def upload_evidence(browser, evidence_type, file_path, expected_count):
    await select_option(browser, '[data-testid="fanpage-evidence-type"]', evidence_type)
    doc = await browser.send("DOM.getDocument")
    node = await browser.send("DOM.querySelector", {
        "nodeId": doc["root"]["nodeId"],
        "selector": '[data-testid="fanpage-evidence-file"]',
    })
    assert node["nodeId"], "Evidence file input must exist"
    await browser.send("DOM.setFileInputFiles", {"nodeId": node["nodeId"], "files": [str(file_path)]})
    await poll(
        browser,
        f'document.querySelectorAll(".fanpage-evidence-grid img").length === {expected_count}',
        f"evidence {evidence_type} preview added ({expected_count})",
    )


async def authed_post(browser, path, body, extra_headers=None):
    headers_js = json.dumps(extra_headers or {})
    return await browser.evaluate(
        '''(async () => {
          const session = JSON.parse(sessionStorage.getItem('vibesocial.session.v1'));
          const response = await fetch(%s, {
            method: 'POST',
            headers: {
              Authorization: 'Bearer ' + session.accessToken,
              'Content-Type': 'application/json',
              ...%s,
            },
            body: %s,
          });
          return { status: response.status, payload: await response.json() };
        })()''' % (json.dumps(path), headers_js, json.dumps(json.dumps(body)))
    )


async def create_fanpage_via_ui(browser, name, category="cafe", description="Không gian cà phê Sài Gòn"):
    await navigate(browser, "/pages", '[data-testid="fanpage-open-create"]')
    await poll(
        browser,
        'document.querySelector("#navMenu") !== null && !document.body.innerText.includes("Đang tải")',
        f"/pages hydrated before creating {name}",
        timeout=15,
    )
    await click(browser, '[data-testid="fanpage-open-create"]')
    await poll(browser, 'document.querySelector(\'[data-form="fanpage-create"]\') !== null', "create dialog opened", timeout=10)
    # Select first verifiable place in the dialog
    await poll(
        browser,
        '''Array.from(document.querySelectorAll('[data-form="fanpage-create"] button[type="button"]')).some(b => !b.disabled && b.textContent.includes('Quận 1'))''',
        "verifiable place loaded in create dialog",
        timeout=15,
    )
    await browser.evaluate('''(() => {
      const btn = Array.from(document.querySelectorAll('[data-form="fanpage-create"] button[type="button"]'))
        .find(b => !b.disabled && b.textContent.includes('Quận 1'));
      if (btn) btn.click();
    })()''')
    await input_text(browser, "#fanpage-create-name", name)
    await select_option(browser, "#fanpage-create-category", category)
    await input_text(browser, "#fanpage-create-description", description)
    await input_text(browser, "#fanpage-create-hours", "07:00 - 22:00")
    await input_text(browser, "#fanpage-create-phone", "0901234567")
    with tempfile.TemporaryDirectory(prefix="fanpage-create-ev-") as ev_dir:
        sp = Path(ev_dir) / "space.png"
        mn = Path(ev_dir) / "menu.png"
        png_bytes = base64.b64decode(PNG)
        sp.write_bytes(png_bytes)
        mn.write_bytes(png_bytes)
        for sel, fpath in (("#fanpage-evidence-space", sp), ("#fanpage-evidence-menu", mn)):
            doc = await browser.send("DOM.getDocument")
            node = await browser.send("DOM.querySelector", {"nodeId": doc["root"]["nodeId"], "selector": sel})
            if node.get("nodeId"):
                await browser.send("DOM.setFileInputFiles", {"nodeId": node["nodeId"], "files": [str(fpath)]})
                await browser.evaluate(f'''(() => {{
                  const el = document.querySelector({json.dumps(sel)});
                  if (el) el.dispatchEvent(new Event('change', {{ bubbles: true }}));
                }})()''')
        await submit(browser, '[data-form="fanpage-create"]')
        await poll(
            browser,
            'location.pathname.startsWith("/pages/") && document.querySelector(\'[data-testid="fanpage-detail-name"]\') !== null',
            f"redirected to created fanpage {name}",
            timeout=20,
        )
    return await browser.evaluate('location.pathname.split("/")[2]')


async def check_viewport_and_theme(browser, route, width, height, theme, locale_btn):
    from connected_ui_helpers import set_theme, switch_locale
    expected_lang = "en" if locale_btn == "locale-en" else "vi"
    await switch_locale(browser, expected_lang)
    await browser.send("Emulation.setDeviceMetricsOverride", {
        "width": width,
        "height": height,
        "deviceScaleFactor": 1,
        "mobile": width < 768,
    })
    await navigate(browser, route, "#mainContent")
    await set_theme(browser, theme)
    await check(
        browser,
        'document.documentElement.scrollWidth <= window.innerWidth',
        f"zero horizontal overflow on {route} at {width}x{height} ({theme}/{expected_lang})",
    )


async def run(browser):
    # 1. Seed ACTIVE, PERMANENTLY_CLOSED, and RELOCATED Places
    for place in [
        {
            "id": "place-cafe-1",
            "name": "Cà phê Roastery Quận 1",
            "primaryCategoryId": "cafe",
            "secondaryCategoryIds": [],
            "businessStatus": "ACTIVE",
            "recordStatus": "ACTIVE",
            "location": {"address": "12 Nguyễn Huệ, Q.1, TP.HCM", "latitude": 10.774, "longitude": 106.703},
        },
        {
            "id": "place-closed-1",
            "name": "Quán Cũ Đóng Cửa",
            "primaryCategoryId": "cafe",
            "secondaryCategoryIds": [],
            "businessStatus": "PERMANENTLY_CLOSED",
            "recordStatus": "ACTIVE",
            "location": {"address": "99 Lê Lợi, Q.1, TP.HCM", "latitude": 10.772, "longitude": 106.700},
        },
        {
            "id": "place-relocated-1",
            "name": "Quán Đã Chuyển Địa Điểm",
            "primaryCategoryId": "cafe",
            "secondaryCategoryIds": [],
            "businessStatus": "RELOCATED",
            "recordStatus": "ACTIVE",
            "location": {"address": "88 Đồng Khởi, Q.1, TP.HCM", "latitude": 10.775, "longitude": 106.704},
        },
    ]:
        control("/__test/seed-place", {"place": place, "posts": []})

    with tempfile.TemporaryDirectory(prefix="connected-fanpage-") as tmpdir:
        space_png = Path(tmpdir) / "space.png"
        menu_png = Path(tmpdir) / "menu.png"
        png_bytes = base64.b64decode(PNG)
        space_png.write_bytes(png_bytes)
        menu_png.write_bytes(png_bytes)

        # 2. User 1 (son@example.test): Discover -> Create -> Post -> Info -> BR-15 Verify -> AT-31 Admins
        await login(browser, "son@example.test")
        await check(browser, 'Boolean(document.querySelector(\'#navMenu a[href="/pages"]\'))', "/pages visible in #navMenu")
        await check(browser, '!document.querySelector(\'#navMenu a[href="/pages/verifications/admin"]\')', "non-admin does not see Duyệt Fanpage nav")

        page1_id = await create_fanpage_via_ui(browser, "Sài Gòn Roastery", "cafe", "Specialty coffee roastery")

        # Post a Fanpage status update (legacy POST /api/posts with pageId)
        await input_text(browser, '[data-testid="fanpage-post-textarea"]', "Khai trương chi nhánh mới tại Quận 1!")
        await submit(browser, '[data-form="fanpage-post"]')
        await poll(
            browser,
            'document.body.innerText.includes("Khai trương chi nhánh mới tại Quận 1!")',
            "Fanpage post published and rendered",
        )
        state = control("/__test/state")
        post_reqs = [r for r in state["requests"] if r["method"] == "POST" and r["path"] == "/api/posts"]
        assert post_reqs and post_reqs[-1]["body"].get("pageId") == page1_id, post_reqs
        for forbidden in ("postType", "placeId", "visibility", "review", "mediaIds"):
            assert forbidden not in post_reqs[-1]["body"], f"Unexpected typed field {forbidden}"

        # BR-18 / BR-28 Info & Amenities tab
        await click(browser, 'button[role="tab"][data-tab="info"]')
        await poll(
            browser,
            'document.querySelector(\'[data-testid="fanpage-canonical-info"]\') !== null && document.querySelector(\'[data-testid="fanpage-self-declared-info"]\') !== null',
            "BR-18 separated Info panels rendered",
        )
        await check(
            browser,
            'document.querySelector(\'[data-testid="fanpage-self-declared-info"]\').innerText.includes("Tách biệt hoàn toàn với đánh giá cộng đồng")',
            "BR-28 separation badge displayed",
        )

        # BR-15 Verification tab: CLOSED/RELOCATED blocked + SPACE/MENU submitted
        await click(browser, 'button[role="tab"][data-tab="verification"]')
        await poll(browser, 'document.querySelector(\'[data-testid="verify-place-option-place-closed-1"]\') !== null', "Places loaded in verification picker")
        await click(browser, '[data-testid="verify-place-option-place-closed-1"]')
        await poll(browser, 'document.querySelector(\'[data-form="fanpage-verification"] [role="alert"]\') !== null && document.querySelector(\'[data-testid="fanpage-verify-submit"]\').disabled === true', "PERMANENTLY_CLOSED blocked")
        await click(browser, '[data-testid="verify-place-option-place-relocated-1"]')
        await poll(browser, 'document.querySelector(\'[data-form="fanpage-verification"] [role="alert"]\') !== null && document.querySelector(\'[data-testid="fanpage-verify-submit"]\').disabled === true', "RELOCATED blocked")
        await click(browser, '[data-testid="verify-place-option-place-cafe-1"]')
        await poll(browser, 'document.querySelector(\'[data-testid="fanpage-verify-submit"]\').disabled === false', "ACTIVE place selectable")
        await upload_evidence(browser, "SPACE", space_png, 1)
        await upload_evidence(browser, "MENU", menu_png, 2)
        await submit(browser, '[data-form="fanpage-verification"]')
        await poll(browser, 'document.querySelectorAll(\'[data-testid="fanpage-verification-history-item"]\').length >= 1', "verification 1 submitted")

        state = control("/__test/state")
        verif_reqs = [r for r in state["requests"] if r["method"] == "POST" and r["path"] == f"/api/pages/{page1_id}/verifications"]
        assert verif_reqs and verif_reqs[-1]["body"].get("fanpageId") == page1_id, verif_reqs
        assert any(u["purpose"] == "PAGE" for u in state["uploads"]), "Evidence uploaded with purpose=PAGE"

        # AT-31 Admin roles management & anti-escalation
        await click(browser, 'button[role="tab"][data-tab="admins"]')
        await poll(browser, 'document.querySelector(\'[data-testid="fanpage-admin-role-select"]\') !== null', "admins panel visible for OWNER")
        await check(
            browser,
            'Array.from(document.querySelectorAll(\'[data-testid="fanpage-admin-role-select"] option\')).map(o => o.value).join(",") === "ADMIN,EDITOR"',
            "AT-31 role select strictly excludes OWNER",
        )
        await input_text(browser, '[data-testid="fanpage-admin-userid-input"]', "user-2")
        await select_option(browser, '[data-testid="fanpage-admin-role-select"]', "EDITOR")
        await submit(browser, '[data-form="fanpage-admins"]')
        await poll(browser, 'document.querySelector(\'[data-testid="fanpage-admin-row-user-2"]\')?.dataset.role === "EDITOR"', "user-2 added as EDITOR")
        await select_option(browser, '[data-testid="fanpage-admin-role-select"]', "ADMIN")
        await submit(browser, '[data-form="fanpage-admins"]')
        await poll(browser, 'document.querySelector(\'[data-testid="fanpage-admin-row-user-2"]\')?.dataset.role === "ADMIN"', "user-2 updated to ADMIN")
        await click(browser, '[data-testid="fanpage-admin-remove-user-2"]')
        await poll(browser, 'document.querySelector(\'[data-testid="fanpage-admin-row-user-2"]\') === null', "user-2 removed")
        esc_res = await authed_post(browser, f"/api/pages/{page1_id}/admins", {"userId": "user-2", "role": "OWNER"})
        assert esc_res["status"] == 403, f"AT-31 direct OWNER escalation must return 403, got {esc_res}"

        # 3. User 2 (friend@example.test): Follow/Unfollow/Re-follow, read-only OWNER guards, create 2 competing fanpages
        await logout(browser)
        await login(browser, "friend@example.test")
        await navigate(browser, f"/pages/{page1_id}", '[data-testid="fanpage-follow-toggle"]')
        await click(browser, '[data-testid="fanpage-follow-toggle"]')
        await poll(browser, 'document.querySelector(\'[data-testid="fanpage-follower-count"]\').innerText.includes("1")', "follow increments count to 1")
        await click(browser, '[data-testid="fanpage-follow-toggle"]')
        await poll(browser, 'document.querySelector(\'[data-testid="fanpage-follower-count"]\').innerText.includes("0")', "unfollow decrements count to 0")
        await click(browser, '[data-testid="fanpage-follow-toggle"]')
        await poll(browser, 'document.querySelector(\'[data-testid="fanpage-follower-count"]\').innerText.includes("1")', "re-follow increments count to 1")

        await check(browser, 'document.querySelector(\'[data-form="fanpage-post"]\') === null', "non-manager viewer has no post composer")
        await check(browser, 'document.querySelector(\'button[role="tab"][data-tab="verification"]\') === null', "non-manager viewer does not see internal verification tab")
        await check(browser, 'document.querySelector(\'button[role="tab"][data-tab="admins"]\') === null', "non-manager viewer does not see internal admins tab")

        for clone_name in ("Roastery Clone", "Roastery Reject Target"):
            cid = await create_fanpage_via_ui(browser, clone_name, "cafe", "Competing branch")
            await click(browser, 'button[role="tab"][data-tab="verification"]')
            await poll(browser, 'document.querySelector(\'[data-testid="verify-place-option-place-cafe-1"]\') !== null', f"places loaded for {cid}")
            await click(browser, '[data-testid="verify-place-option-place-cafe-1"]')
            await upload_evidence(browser, "SPACE", space_png, 1)
            await upload_evidence(browser, "MENU", menu_png, 2)
            await submit(browser, '[data-form="fanpage-verification"]')
            await poll(browser, 'document.querySelectorAll(\'[data-testid="fanpage-verification-history-item"]\').length >= 1', f"verification submitted for {cid}")

        state = control("/__test/state")
        verifs = state["fanpageVerifications"]
        v1 = next(v for v in verifs if v["fanpageId"] == page1_id)
        v2 = next(v for v in verifs if v["fanpageId"] != page1_id)
        v3 = next(v for v in verifs if v["id"] not in (v1["id"], v2["id"]))

        # 4. System Admin (admin@example.test): Approve #1 -> Verified badge -> Approve #2 -> 409 CONFLICT (AT-32) -> Reject #3
        await logout(browser)
        await login(browser, "admin@example.test")
        await poll(browser, 'Boolean(document.querySelector(\'#navMenu a[href="/pages/verifications/admin"]\'))', "System Admin sees Duyệt Fanpage nav")
        await navigate(browser, "/pages/verifications/admin", f'[data-testid="admin-verification-item-{v1["id"]}"]')

        # Approve v1
        await click(browser, f'[data-testid="admin-verification-item-{v1["id"]}"]')
        await poll(browser, 'document.querySelectorAll(\'[data-testid="fanpage-admin-detail"] img\').length >= 2', "evidence images rendered in admin queue")
        await click(browser, '[data-testid="fanpage-admin-approve"]')
        await poll(browser, 'document.querySelector(\'[data-testid="admin-selected-status"]\')?.dataset.status === "APPROVED"', "v1 approved")

        # Verify Official Verified badge + BR-18 canonical info on /pages/[page1_id]
        await navigate(browser, f"/pages/{page1_id}", '[data-testid="fanpage-official-verified-link"]')
        await check(
            browser,
            'document.querySelector(\'[data-testid="fanpage-official-verified-link"]\')?.getAttribute("href") === "/places/place-cafe-1"',
            "Official Verified badge links to /places/place-cafe-1",
        )
        await click(browser, 'button[role="tab"][data-tab="info"]')
        await poll(
            browser,
            'document.querySelector(\'[data-testid="fanpage-canonical-info"]\')?.innerText.includes("12 Nguyễn Huệ, Q.1, TP.HCM")',
            "Canonical Place address rendered after approval",
        )

        # Approve v2 -> AT-32 409 FANPAGE_PLACE_CONFLICT + synced CONFLICT status
        await navigate(browser, "/pages/verifications/admin", f'[data-testid="admin-verification-item-{v2["id"]}"]')
        await click(browser, f'[data-testid="admin-verification-item-{v2["id"]}"]')
        await click(browser, '[data-testid="fanpage-admin-approve"]')
        await poll(
            browser,
            'Boolean(document.querySelector(\'[role="alert"]\')?.innerText.trim()) && !document.querySelector(\'[role="alert"]\')?.innerText.includes("FANPAGE_PLACE_CONFLICT") && document.querySelector(\'[data-testid="admin-selected-status"]\')?.dataset.status === "CONFLICT"',
            "AT-32 409 conflict alert (sanitized, no raw code) and synced CONFLICT status",
        )

        # Reject v3 -> blank reason blocked, valid reason persists REJECTED
        await click(browser, f'[data-testid="admin-verification-item-{v3["id"]}"]')
        await submit(browser, '[data-form="fanpage-admin-reject"]')
        await poll(browser, 'document.querySelector(\'[role="alert"]\') !== null', "blank rejection reason shows alert")
        await input_text(browser, '[data-testid="fanpage-admin-reject-reason"]', "Thiếu ảnh bảng hiệu rõ nét")
        await submit(browser, '[data-form="fanpage-admin-reject"]')
        await poll(
            browser,
            'document.querySelector(\'[data-testid="admin-selected-status"]\')?.dataset.status === "REJECTED" && document.querySelector(\'[data-testid="fanpage-admin-detail"]\').innerText.includes("Thiếu ảnh bảng hiệu rõ nét")',
            "v3 rejected with persisted reason",
        )

        # 5. SE214-43 Phase 2 E2E: self-declared profile editor, Guest /places view, ADMIN self-leave, Acting Fanpage reply mode, and Platform Admin owner transfer
        # 5a. Verified OWNER (son@example.test) edits 7-field self-declared branch profile, assigns ADMIN (user-2), and seeds a PUBLIC branch REVIEW
        await logout(browser)
        await login(browser, "son@example.test")
        await navigate(browser, f"/pages/{page1_id}", '[data-testid="fanpage-detail-name"]')
        await click(browser, 'button[role="tab"][data-tab="info"]')
        await poll(browser, 'document.querySelector(\'[data-testid="fanpage-profile-edit-btn"]\') !== null', "verified OWNER sees profile Edit CTA")
        await click(browser, '[data-testid="fanpage-profile-edit-btn"]')
        await poll(browser, 'document.querySelector(\'[data-testid="fanpage-hours-input-mon"]\') !== null', "self-declared editor opened")
        await input_text(browser, '[data-testid="fanpage-hours-input-mon"]', "07:30 - 22:00")
        await click(browser, 'button[data-amenity-id="wifi"]')
        await click(browser, '[data-testid="fanpage-add-menu-item"]')
        await poll(browser, 'document.querySelector(\'[data-testid="fanpage-menu-item-name-0"]\') !== null', "menu item row added")
        await input_text(browser, '[data-testid="fanpage-menu-item-name-0"]', "Cold Brew Roastery")
        await submit(browser, '[data-form="fanpage-place-profile"]')
        await poll(
            browser,
            'document.querySelector(\'[data-testid="fanpage-self-declared-info"]\')?.innerText.includes("07:30 - 22:00") && document.querySelector(\'[data-testid="fanpage-self-declared-info"]\')?.innerText.includes("Cold Brew Roastery")',
            "self-declared branch profile saved and displayed",
        )

        await click(browser, 'button[role="tab"][data-tab="admins"]')
        await poll(browser, 'document.querySelector(\'[data-form="fanpage-admins"]\') !== null', "admins management form visible")
        await input_text(browser, '[data-testid="fanpage-admin-userid-input"]', "user-2")
        await select_option(browser, '[data-testid="fanpage-admin-role-select"]', "ADMIN")
        await submit(browser, '[data-form="fanpage-admins"]')
        await poll(browser, 'document.querySelector(\'[data-testid="fanpage-admin-row-user-2"]\')?.dataset.role === "ADMIN"', "user-2 assigned ADMIN for Phase 2")

        rev_res = await authed_post(
            browser,
            "/api/posts",
            {
                "postType": "REVIEW",
                "placeId": "place-cafe-1",
                "visibility": "PUBLIC",
                "content": "Espresso rang xay rất thơm!",
                "review": {"authorScore": 5},
            },
            {"Idempotency-Key": "e2e-phase2-review-1"},
        )
        assert rev_res["status"] == 201, f"Seed branch review failed: {rev_res}"
        rev_id = rev_res["payload"]["data"]["postId"]

        # 5b. Isolated Guest Chrome context inspects public Official Fanpage section and guest deep-link guard
        async with chrome() as guest_browser:
            await navigate(guest_browser, "/places/place-cafe-1", '[data-testid="place-fanpage-profile"]')
            await poll(
                guest_browser,
                'document.querySelector(\'[data-testid="place-fanpage-profile"]\')?.innerText.includes("Cold Brew Roastery") && document.querySelector(\'[data-testid="place-fanpage-profile"]\')?.innerText.includes("07:30 - 22:00")',
                "guest sees Official Fanpage self-declared section on /places/[id]",
            )
            await check(
                guest_browser,
                'document.body.innerText.includes("Cà phê Roastery Quận 1") && document.querySelector("#placeWritePostBtn") === null && document.querySelectorAll("[data-community-rate-score]").length === 0',
                "guest sees canonical Place info without write/rating controls",
            )
            guest_query_url = f"/places/place-cafe-1?actingFanpageId={page1_id}"
            prev_origin = await guest_browser.evaluate("performance.timeOrigin")
            await guest_browser.send("Page.navigate", {"url": BASE_URL + guest_query_url})
            await poll(
                guest_browser,
                f'performance.timeOrigin !== {json.dumps(prev_origin)} && location.pathname === "/places/place-cafe-1" && location.search.includes({json.dumps(page1_id)}) && document.querySelector("#mainContent") !== null',
                "open guest deep link /places/place-cafe-1?actingFanpageId=...",
                timeout=30,
            )
            await poll(
                guest_browser,
                'document.body.innerText.includes("Đăng nhập bằng tài khoản quản trị Fanpage") && document.querySelector(\'[data-testid="place-fanpage-mode-banner"]\') === null',
                "guest sees fanpage mode login hint without entering Fanpage mode",
                timeout=15,
            )

        # 5c. Non-friend stranger (stranger@example.test / user-4) seeds a FRIENDS REVIEW; Guest verifies initial view, then ADMIN (friend@example.test) replies in Fanpage mode
        await logout(browser)
        await login(browser, "stranger@example.test")
        friends_rev_res = await authed_post(
            browser,
            "/api/posts",
            {
                "postType": "REVIEW",
                "placeId": "place-cafe-1",
                "visibility": "FRIENDS",
                "content": "Review bạn bè kín đáo tại Roastery",
                "review": {"authorScore": 4},
            },
            {"Idempotency-Key": "e2e-phase2-friends-review-1"},
        )
        assert friends_rev_res["status"] == 201, f"Seed FRIENDS review failed: {friends_rev_res}"
        friends_rev_id = friends_rev_res["payload"]["data"]["postId"]

        # Appointed ADMIN (friend@example.test / user-2, non-friend of user-4) jumps to branch reviews in Fanpage mode, replies to both PUBLIC and FRIENDS REVIEWs, switches to Personal, then self-leaves
        await logout(browser)
        await login(browser, "friend@example.test")
        await navigate(browser, f"/pages/{page1_id}", '[data-testid="fanpage-goto-branch-reviews"]')
        await check(
            browser,
            f'document.querySelector(\'[data-testid="fanpage-goto-branch-reviews"]\')?.getAttribute("href") === "/places/place-cafe-1?actingFanpageId={page1_id}"',
            "ADMIN sees branch review reply shortcut",
        )
        await click(browser, '[data-testid="fanpage-goto-branch-reviews"]')
        await poll(
            browser,
            f'document.querySelector(\'[data-testid="place-fanpage-mode-banner"]\') !== null && document.querySelector(\'[data-testid="fanpage-reply-input-{rev_id}"]\') !== null && document.querySelector(\'[data-testid="fanpage-reply-input-{friends_rev_id}"]\') !== null',
            "ADMIN lands in Official Fanpage mode on /places/[id] with reply composers for PUBLIC and non-friend FRIENDS REVIEWs",
            timeout=15,
        )
        await check(
            browser,
            f'document.querySelector(\'[data-testid="place-official-fanpage-pill"]\')?.getAttribute("href") === "/pages/{page1_id}"',
            "Place overview header renders official fanpage pill link",
        )
        await check(
            browser,
            'document.querySelector("#placeWritePostBtn") === null && document.querySelectorAll(\'[data-testid="place-post-save-btn"]\').length === 0 && document.querySelectorAll("[data-community-rate-score]").length === 0',
            "AC3 Fanpage mode hides write post CTA, save buttons, and community rating stars",
        )
        await input_text(browser, f'[data-testid="fanpage-reply-input-{rev_id}"]', "Cảm ơn bạn đã ghé chi nhánh Quận 1!")
        await click(browser, f'[data-testid="fanpage-reply-submit-{rev_id}"]')
        await poll(
            browser,
            'Array.from(document.querySelectorAll(\'[data-testid="fanpage-replies-list"]\')).some(el => el.innerText.includes("Cảm ơn bạn đã ghé chi nhánh Quận 1!"))',
            "Official Fanpage reply to PUBLIC review posted and rendered",
            timeout=10,
        )
        await input_text(browser, f'[data-testid="fanpage-reply-input-{friends_rev_id}"]', "Phản hồi chính thức cho review bạn bè!")
        await click(browser, f'[data-testid="fanpage-reply-submit-{friends_rev_id}"]')
        await poll(
            browser,
            'Array.from(document.querySelectorAll(\'[data-testid="fanpage-replies-list"]\')).some(el => el.innerText.includes("Phản hồi chính thức cho review bạn bè!"))',
            "Official Fanpage reply to non-friend FRIENDS review posted and rendered",
            timeout=10,
        )
        await click(browser, '[data-testid="place-identity-switch-to-personal"]')
        await poll(
            browser,
            'document.querySelector(\'[data-testid="place-fanpage-mode-banner"]\') === null && document.querySelector(\'[data-testid="place-identity-switcher"]\') !== null && document.querySelector("#placeWritePostBtn") !== null',
            "Switch back to Personal mode restores write CTA and switcher container without snapping back",
            timeout=10,
        )
        await check(
            browser,
            'Array.from(document.querySelectorAll(\'[data-testid="fanpage-replies-list"]\')).some(el => el.innerText.includes("Cảm ơn bạn đã ghé chi nhánh Quận 1!"))',
            "Official reply stays visible in Personal mode",
        )

        # ADMIN self-leaves without 403 alert
        await navigate(browser, f"/pages/{page1_id}", '[data-testid="fanpage-detail-name"]')
        await click(browser, 'button[role="tab"][data-tab="admins"]')
        await poll(browser, 'document.querySelector(\'[data-testid="fanpage-admin-self-leave"]\') !== null', "ADMIN sees self-leave trigger")
        await click(browser, '[data-testid="fanpage-admin-self-leave"]')
        await poll(browser, 'document.querySelector(\'[data-testid="fanpage-admin-self-leave-confirm"]\') !== null', "self-leave confirm visible")
        await click(browser, '[data-testid="fanpage-admin-self-leave-confirm"]')
        await poll(
            browser,
            'document.querySelector(\'[data-testid="fanpage-admin-self-leave"]\') === null && document.querySelectorAll(\'[role="alert"]\').length === 0',
            "ADMIN self-leave clears manager state without post-leave 403 error",
        )

        # 5c-bis. AT-34 Guest & Stranger anonymous FRIENDS REVIEW + reply leak checks, plus authenticated non-manager ?actingFanpageId= alert
        anon_card_check = '''(() => {
          const card = Array.from(document.querySelectorAll("article.bento-shell")).find(el => el.innerText.includes("Review bạn bè kín đáo tại Roastery"));
          if (!card) return false;
          const t = card.innerText;
          const html = card.innerHTML;
          const outsideReplyTimes = Array.from(card.querySelectorAll("time")).filter(el => !el.closest('[data-testid="fanpage-replies-list"]'));
          return (
            t.includes("Người dùng ẩn danh") &&
            t.includes("Phản hồi chính thức cho review bạn bè!") &&
            !t.includes("Người Lạ Kiểm Thử") &&
            !t.includes("Bạn Kiểm Thử") &&
            !html.includes("user-4") &&
            !html.includes("user-2") &&
            outsideReplyTimes.length === 0 &&
            card.querySelectorAll('a[href^="/profile/"], img').length === 0
          );
        })()'''

        async with chrome() as guest_at34:
            await navigate(guest_at34, "/places/place-cafe-1", '[data-testid="place-fanpage-profile"]')
            await poll(guest_at34, anon_card_check, "AT-34 Guest sees anonymous FRIENDS REVIEW + Official reply with zero leaks", timeout=15)
            guest_api_check = await guest_at34.evaluate('''(async () => {
              const posts = await fetch('/api/places/place-cafe-1/posts?page=0&size=20').then(r => r.json());
              const anon = posts.data.content.find(p => p.content === 'Review bạn bè kín đáo tại Roastery');
              const replies = await fetch('/api/reviews/' + anon.postId + '/fanpage-replies').then(r => r.json());
              const forbidden = ['authorId', 'responderUserId', 'mediaUrls', 'publishedAt'];
              return Boolean(
                anon &&
                anon.accessMode === 'ANONYMOUS_READ_ONLY' &&
                anon.author === null &&
                !forbidden.some(k => k in anon) &&
                Array.isArray(anon.fanpageReplies) &&
                anon.fanpageReplies.length === 1 &&
                !forbidden.some(k => k in anon.fanpageReplies[0]) &&
                Array.isArray(replies.data) &&
                replies.data.length === 1 &&
                !forbidden.some(k => k in replies.data[0])
              );
            })()''')
            assert guest_api_check, "AT-34 Guest API payloads must contain zero author/responder/media/timestamp leaks"

        await logout(browser)
        await login(browser, "sender@example.test")
        stranger_unauth_url = f"/places/place-cafe-1?actingFanpageId={page1_id}"
        prev_origin = await browser.evaluate("performance.timeOrigin")
        await browser.send("Page.navigate", {"url": BASE_URL + stranger_unauth_url})
        await poll(
            browser,
            f'performance.timeOrigin !== {json.dumps(prev_origin)} && location.pathname === "/places/place-cafe-1" && location.search.includes({json.dumps(page1_id)}) && document.querySelector("#mainContent") !== null',
            "authenticated non-manager opens ?actingFanpageId=... deep link",
            timeout=30,
        )
        await poll(
            browser,
            'document.querySelector(\'[data-testid="place-fanpage-mode-error"][role="alert"]\') !== null && document.querySelector(\'[data-testid="place-fanpage-mode-banner"]\') === null && document.body.innerText.includes("Espresso rang xay rất thơm!")',
            "authenticated non-manager sees place-fanpage-mode-error alert while Personal-mode posts remain visible",
            timeout=15,
        )
        await poll(browser, anon_card_check, "AT-34 authenticated non-manager Stranger sees anonymous FRIENDS REVIEW + Official reply with zero leaks", timeout=15)

        # 5d. Restore Platform System Admin (admin@example.test), perform Owner Transfer, then run responsive/theme/locale sweeps
        await navigate(browser, "/", ".nav-item")
        await logout(browser)
        await login(browser, "admin@example.test")
        await navigate(browser, f"/pages/{page1_id}", '[data-testid="fanpage-detail-name"]')
        await click(browser, 'button[role="tab"][data-tab="admins"]')
        await poll(browser, 'document.querySelector(\'[data-testid="fanpage-owner-transfer-card"]\') !== null', "Platform Admin sees Owner Transfer card")
        await input_text(browser, '[data-testid="fanpage-owner-transfer-userid"]', "user-3")
        await select_option(browser, '[data-testid="fanpage-owner-transfer-demote"]', "EDITOR")
        await input_text(browser, '[data-testid="fanpage-owner-transfer-reason"]', "Bàn giao quyền điều hành")
        await click(browser, '[data-testid="fanpage-owner-transfer-submit"]')
        await poll(browser, 'document.querySelector(\'[data-testid="fanpage-owner-transfer-confirm"]\') !== null', "Owner transfer confirmation visible")
        await click(browser, '[data-testid="fanpage-owner-transfer-confirm"]')
        await poll(
            browser,
            'document.querySelector(\'[data-testid="fanpage-owner-row"]\')?.dataset.ownerId === "user-3" && document.querySelector(\'[data-testid="fanpage-admin-row-user-1"]\')?.dataset.role === "EDITOR"',
            "Owner transfer updated OWNER to user-3 and demoted previous OWNER to EDITOR",
        )

        # 6. Responsive, Theme (light/dark) & Bilingual (VI/EN) parity checks at 1440x900 & 375x812
        for route in ("/pages", f"/pages/{page1_id}", "/pages/verifications/admin", "/places/place-cafe-1"):
            await check_viewport_and_theme(browser, route, 1440, 900, "light", "locale-vi")
            await check_viewport_and_theme(browser, route, 1440, 900, "dark", "locale-en")
            await check_viewport_and_theme(browser, route, 375, 812, "dark", "locale-vi")
            await check_viewport_and_theme(browser, route, 375, 812, "light", "locale-en")
