"""PB-19 (Issue #35): Sprint 2 end-to-end browser + API integration scenario.

Covers AC1 (proposal with photo & pin vs missing photo), AC2 (pending SHARE/REVIEW hidden
from feed, author profile, places and public post reads), AC3 (admin approve/reject/retry
without duplicate Places/posts/notifications + Place detail pin & Directions), and AC4
(30-day REVIEW cooldown discard with retryAt while companion SHARE publishes).
"""
import base64
import json
import os
from pathlib import Path
import tempfile
import urllib.error
import urllib.request

from test_connected_places import MAPS_DOUBLE, PNG, fill, navigate
from test_connected_posts import BASE_URL, control
from test_next import click, input_text, poll

FIXTURE = os.environ.get("FIXTURE_URL", "http://127.0.0.1:3399")


def api_call(path, *, method="GET", body=None, token=None, idempotency_key=None):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if idempotency_key:
        headers["Idempotency-Key"] = idempotency_key
    req = urllib.request.Request(
        FIXTURE + path,
        data=json.dumps(body).encode() if body is not None else None,
        headers=headers,
        method=method,
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            return resp.status, json.load(resp)
    except urllib.error.HTTPError as err:
        raw = err.read().decode("utf-8", errors="replace")
        return err.code, json.loads(raw) if raw else {}


async def run(browser):
    await browser.send("Page.addScriptToEvaluateOnNewDocument", {"source": MAPS_DOUBLE})

    # Log in as proposer (user-1) in Chrome.
    await navigate(browser, "/login", "#login-email")
    await input_text(browser, "#login-email", "son@example.test")
    await input_text(browser, "#login-password", "Passw0rd!test")
    await click(browser, ".login-submit")
    await poll(browser, "location.pathname === '/' && document.querySelector('.profile-name')", "proposer logged in", 30)

    proposer_token = control("/api/auth/login", {"email": "son@example.test", "password": "Passw0rd!test"})["data"]["accessToken"]
    friend_token = control("/api/auth/login", {"email": "friend@example.test", "password": "Passw0rd!test"})["data"]["accessToken"]
    admin_token = control("/api/auth/login", {"email": "admin@example.test", "password": "Passw0rd!test"})["data"]["accessToken"]

    with tempfile.TemporaryDirectory(prefix="pb19-photo-") as folder:
        image = Path(folder) / "place-pb19.png"
        image.write_bytes(base64.b64decode(PNG))

        # --- AC1: Valid proposal with photo & pin vs missing-photo rejection ---
        await click(browser, '#navMenu a[href="/place-proposals/new"]')
        await poll(browser, "location.pathname === '/place-proposals/new' && document.querySelector('#proposal-name')", "proposal page loaded", 20)

        # Invalid frontend attempt without photo does not submit to backend.
        await input_text(browser, "#proposal-name", "Quán Thiếu Ảnh PB-19")
        await browser.evaluate("document.querySelector('#proposal-category').value = 'cafe'")
        await input_text(browser, "#proposal-address", "123 Nguyễn Huệ")
        await browser.evaluate("document.querySelector('#place-proposal-form').noValidate = true")
        await click(browser, '#place-proposal-form button[type=submit]')
        await poll(browser, "document.querySelector('#proposal-error')?.textContent.includes('ảnh')", "missing photo blocked on UI", 10)
        assert not control("/__test/state")["proposals"], "AC1: UI missing photo must create 0 proposals"

        # Invalid API attempt missing photo returns 422 without creating Proposal or public Place.
        status_bad, _ = api_call(
            "/api/place-proposals",
            method="POST",
            token=proposer_token,
            idempotency_key="pb19-browser-no-img",
            body={"name": "Quán API Thiếu Ảnh", "primaryCategoryId": "cafe", "imageIds": [], "address": "123 Nguyễn Huệ", "latitude": 10.77, "longitude": 106.65},
        )
        assert status_bad == 422, f"AC1: expected 422 for missing photo, got {status_bad}"
        assert len(control("/__test/state")["proposals"]) == 0
        assert len(control("/__test/state")["places"]) == 1  # only pre-existing place-test

        # Valid frontend proposal with photo + dragged pin (10.77351234, 106.65987654).
        await fill(browser, "Cà Phê Bách Khoa PB-19", image, address="268 Lý Thường Kiệt, Q10")
        await poll(browser, "document.querySelector('#pb13-test-map') && document.querySelector('[aria-label=\"Bản đồ chọn vị trí\"]').getAttribute('aria-busy') === 'false'", "Maps loaded", 20)
        await click(browser, "#pb13-test-map")
        await click(browser, "#pb13-test-drag")
        await poll(browser, "document.querySelector('#proposal-selected-pin')?.textContent.includes('10.773512')", "pin dragged", 10)
        await click(browser, '#place-proposal-form button[type=submit]')
        await poll(browser, "document.querySelector('#proposal-saved')", "AC1 valid proposal saved", 20)

        proposals = control("/__test/state")["proposals"]
        assert len(proposals) == 1
        prop_ok = proposals[0]["proposal"]
        assert prop_ok["status"] == "PENDING"
        assert prop_ok["latitude"] == 10.77351234 and prop_ok["longitude"] == 106.65987654
        _, places_before = api_call("/api/places?q=PB-19")
        assert places_before["data"]["totalElements"] == 0, "AC1: pending proposal must not appear in /api/places"
        print("PASS PB-19 AC1: valid proposal saved PENDING with exact pin; missing photo rejected without public Place", flush=True)

        # --- AC2: Pending SHARE & REVIEW hidden across feed, author profile, places and public post reads ---
        await click(browser, '#navMenu a[href="/"]')
        await poll(browser, "location.pathname === '/' && document.querySelector('#composerToggle')", "back on feed", 20)
        await click(browser, "#composerToggle")

        # Create pending SHARE linked to prop_ok.
        await click(browser, "#postTypeSHARE")
        await input_text(browser, "#shareTextInput", "PB19 Pending SHARE")
        await click(browser, "#locationToolBtn")
        await poll(browser, f"document.querySelector('[data-proposal-id=\"{prop_ok['id']}\"]')", "pending proposal selectable for SHARE", 10)
        await click(browser, f'[data-proposal-id="{prop_ok["id"]}"]')
        await click(browser, "#sendPostBtn")
        await poll(browser, "document.querySelector('#composerSubmitStatus')?.dataset.publishStatus === 'PENDING_PLACE' && document.querySelector('#shareTextInput').value === ''", "AC2 pending SHARE saved", 15)

        # Create pending REVIEW linked to prop_ok.
        await click(browser, "#postTypeREVIEW")
        await input_text(browser, "#shareTextInput", "PB19 Pending REVIEW")
        await click(browser, "#locationToolBtn")
        await poll(browser, f"document.querySelector('[data-proposal-id=\"{prop_ok['id']}\"]')", "pending proposal selectable for REVIEW", 10)
        await click(browser, f'[data-proposal-id="{prop_ok["id"]}"]')
        await click(browser, '#reviewScore [data-score="4"]')
        await click(browser, "#sendPostBtn")
        await poll(browser, "document.querySelector('#composerSubmitStatus')?.dataset.publishStatus === 'PENDING_PLACE' && document.querySelector('#shareTextInput').value === ''", "AC2 pending REVIEW saved", 15)

        # Verify UI feed and ALL API read paths hide both pending posts.
        assert not await browser.evaluate("[...document.querySelectorAll('[data-post-text]')].some(el => el.textContent.includes('PB19 Pending'))"), "AC2: pending posts must not enter feed UI"
        state = control("/__test/state")
        pending_share = next(p for p in state["posts"] if p["content"] == "PB19 Pending SHARE")
        pending_review = next(p for p in state["posts"] if p["content"] == "PB19 Pending REVIEW")
        assert pending_share["publishStatus"] == "PENDING_PLACE" and pending_review["publishStatus"] == "PENDING_PLACE"

        _, feed_resp = api_call("/api/feed/me", token=proposer_token)
        assert not any(p["id"] in (pending_share["id"], pending_review["id"]) for p in feed_resp["data"]["items"])
        _, author_resp = api_call("/api/posts/author/user-1", token=proposer_token)
        assert not any(p["id"] in (pending_share["id"], pending_review["id"]) for p in author_resp["data"]["content"])
        _, places_resp = api_call("/api/places?q=PB-19")
        assert places_resp["data"]["totalElements"] == 0
        for pid in (pending_share["id"], pending_review["id"]):
            st_other, _ = api_call(f"/api/posts/{pid}", token=friend_token)
            assert st_other == 404, f"AC2: friend must get 404 on pending post {pid}, got {st_other}"
            st_owner, owner_body = api_call(f"/api/posts/{pid}", token=proposer_token)
            assert st_owner == 200 and owner_body["data"]["publishStatus"] == "PENDING_PLACE" and owner_body["data"]["accessMode"] == "OWNER_STATE"
        print("PASS PB-19 AC2: pending SHARE & REVIEW hidden from feed, author profile, places and other accounts", flush=True)

        # --- AC3: Admin approve, reject and retry without duplicates + Place detail verification ---
        # Seed a second proposal that will be rejected + 1 pending post on it.
        prop_rej = control("/__test/seed-proposal", {"name": "Quán Bị Từ Chối PB-19"})["data"]
        st_rej_post, rej_post_resp = api_call(
            "/api/posts",
            method="POST",
            token=proposer_token,
            idempotency_key="pb19-rej-post",
            body={"postType": "SHARE", "visibility": "PUBLIC", "placeProposalId": prop_rej["id"], "content": "PB19 Share bị từ chối"},
        )
        assert st_rej_post == 201
        rej_post_id = rej_post_resp["data"]["postId"]

        # Non-admin blocked (403).
        st_forbid, _ = api_call(f"/api/place-proposals/{prop_ok['id']}/decision", method="POST", token=proposer_token, idempotency_key="forbid-1", body={"decision": "APPROVE"})
        assert st_forbid == 403

        # Admin approves prop_ok and retries identically; conflicting new key returns 409.
        st_app1, app1 = api_call(f"/api/place-proposals/{prop_ok['id']}/decision", method="POST", token=admin_token, idempotency_key="pb19-app-1", body={"decision": "APPROVE"})
        assert st_app1 == 200 and app1["data"]["status"] == "APPROVED" and app1["data"]["placeId"]
        approved_place_id = app1["data"]["placeId"]
        notifs_after_app1 = len(control("/__test/state")["notifications"])
        places_after_app1 = len(control("/__test/state")["places"])

        st_app_retry, app_retry = api_call(f"/api/place-proposals/{prop_ok['id']}/decision", method="POST", token=admin_token, idempotency_key="pb19-app-1", body={"decision": "APPROVE"})
        assert st_app_retry == 200 and app_retry["data"] == app1["data"]
        st_app_dup, dup_err = api_call(f"/api/place-proposals/{prop_ok['id']}/decision", method="POST", token=admin_token, idempotency_key="pb19-app-2", body={"decision": "APPROVE"})
        assert st_app_dup == 409 and dup_err["code"] == "PROPOSAL_ALREADY_DECIDED"
        assert len(control("/__test/state")["places"]) == places_after_app1
        assert len(control("/__test/state")["notifications"]) == notifs_after_app1

        # Admin rejects prop_rej and retries.
        st_rej1, rej1 = api_call(f"/api/place-proposals/{prop_rej['id']}/decision", method="POST", token=admin_token, idempotency_key="pb19-rej-1", body={"decision": "REJECT", "reason": "Ảnh mờ"})
        assert st_rej1 == 200 and rej1["data"]["status"] == "REJECTED"
        notifs_after_rej1 = len(control("/__test/state")["notifications"])
        st_rej_retry, _ = api_call(f"/api/place-proposals/{prop_rej['id']}/decision", method="POST", token=admin_token, idempotency_key="pb19-rej-1", body={"decision": "REJECT", "reason": "Ảnh mờ"})
        assert st_rej_retry == 200
        assert len(control("/__test/state")["notifications"]) == notifs_after_rej1

        _, rej_owner = api_call(f"/api/posts/{rej_post_id}", token=proposer_token)
        assert rej_owner["data"]["publishStatus"] == "DISCARDED" and rej_owner["data"]["discardReason"] == "PROPOSAL_REJECTED"

        # Open the newly approved Place page in Chrome and verify PB-14 pin, Directions URL, R=4 and published REVIEW!
        await navigate(browser, f"/places/{approved_place_id}", "#place-name")
        expected_dir = "https://www.google.com/maps/dir/?api=1&destination=10.77351234%2C106.65987654"
        await poll(
            browser,
            "document.querySelector('#place-name')?.textContent === 'Cà Phê Bách Khoa PB-19'"
            " && document.querySelector('#place-rating')?.textContent.includes('4/5')"
            " && document.querySelector('#place-reviews')?.textContent.includes('PB19 Pending REVIEW')"
            f" && document.querySelector('#place-directions')?.getAttribute('href') === {json.dumps(expected_dir)}"
            " && window.pb13Marker?.gmpDraggable === false"
            " && window.pb13GpsReads === 0",
            "AC3 approved Place detail renders pin, Directions URL, rating and published REVIEW",
            20,
        )
        print("PASS PB-19 AC3: approve/reject/retry idempotent with 0 duplicates + approved Place detail renders pin/R/REVIEW", flush=True)

        # --- AC4: Duplicate proposal within 30-day REVIEW cooldown discards conflicting REVIEW & publishes SHARE ---
        prop_dup = control("/__test/seed-proposal", {"name": "Cà Phê Bách Khoa (Trùng)"})["data"]
        _, dup_rev_resp = api_call(
            "/api/posts",
            method="POST",
            token=proposer_token,
            idempotency_key="pb19-ac4-rev",
            body={"postType": "REVIEW", "visibility": "PUBLIC", "placeProposalId": prop_dup["id"], "content": "Review xung đột 30 ngày", "review": {"authorScore": 2}},
        )
        _, dup_share_resp = api_call(
            "/api/posts",
            method="POST",
            token=proposer_token,
            idempotency_key="pb19-ac4-share",
            body={"postType": "SHARE", "visibility": "PUBLIC", "placeProposalId": prop_dup["id"], "content": "Share đi kèm được xuất bản"},
        )
        dup_rev_id = dup_rev_resp["data"]["postId"]
        dup_share_id = dup_share_resp["data"]["postId"]

        st_dup_app, dup_app = api_call(
            f"/api/place-proposals/{prop_dup['id']}/decision",
            method="POST",
            token=admin_token,
            idempotency_key="pb19-ac4-approve",
            body={"decision": "APPROVE", "targetPlaceId": approved_place_id},
        )
        assert st_dup_app == 200 and dup_app["data"]["placeId"] == approved_place_id

        _, conflict_owner = api_call(f"/api/posts/{dup_rev_id}", token=proposer_token)
        assert conflict_owner["data"]["publishStatus"] == "DISCARDED"
        assert conflict_owner["data"]["discardReason"] == "REVIEW_COOLDOWN"
        assert conflict_owner["data"].get("retryAt"), "AC4: discarded review must include retryAt"
        st_conflict_other, _ = api_call(f"/api/posts/{dup_rev_id}", token=friend_token)
        assert st_conflict_other == 404

        st_share_pub, share_pub = api_call(f"/api/posts/{dup_share_id}", token=friend_token)
        assert st_share_pub == 200 and share_pub["data"]["publishStatus"] == "PUBLISHED" and share_pub["data"]["placeId"] == approved_place_id

        _, rating_after = api_call(f"/api/places/{approved_place_id}/rating")
        assert rating_after["data"]["rating"] == 4 and rating_after["data"]["nReview"] == 1
        print("PASS PB-19 AC4: 30-day conflicting pending REVIEW discarded with retryAt while SHARE publishes normally", flush=True)

        # --- PB-20 AC5: Legacy PRIVATE & CUSTOM posts without Place preserve privacy on API and UI ---
        stranger_token = control("/api/auth/login", {"email": "stranger@example.test", "password": "Passw0rd!test"})["data"]["accessToken"]
        legacy_priv = control("/__test/seed-legacy-post", {
            "authorId": "user-1",
            "content": "PB20 Legacy PRIVATE không gắn Place",
            "privacy": "PRIVATE",
        })["data"]
        legacy_cust = control("/__test/seed-legacy-post", {
            "authorId": "user-1",
            "content": "PB20 Legacy CUSTOM chỉ cho user-3",
            "privacy": "CUSTOM",
            "customAudienceUserIds": ["user-3"],
        })["data"]

        # API enforces legacy PRIVATE/CUSTOM ACL without mutating to PUBLIC/FRIENDS or requiring Place.
        st_owner_priv, owner_priv = api_call(f"/api/posts/{legacy_priv['id']}", token=proposer_token)
        assert st_owner_priv == 200 and owner_priv["data"]["privacy"] == "PRIVATE" and not owner_priv["data"].get("placeId")
        st_owner_cust, owner_cust = api_call(f"/api/posts/{legacy_cust['id']}", token=proposer_token)
        assert st_owner_cust == 200 and owner_cust["data"]["privacy"] == "CUSTOM" and not owner_cust["data"].get("placeId")
        for blocked_tok in (friend_token, stranger_token):
            st_p, _ = api_call(f"/api/posts/{legacy_priv['id']}", token=blocked_tok)
            assert st_p == 404, f"AC5: expected 404 on legacy PRIVATE, got {st_p}"
        st_friend_cust, _ = api_call(f"/api/posts/{legacy_cust['id']}", token=friend_token)
        assert st_friend_cust == 404, f"AC5: friend outside CUSTOM allow-list must get 404, got {st_friend_cust}"
        st_allowed_cust, allowed_cust = api_call(f"/api/posts/{legacy_cust['id']}", token=stranger_token)
        assert st_allowed_cust == 200 and allowed_cust["data"]["privacy"] == "CUSTOM"

        # UI renders both legacy posts intact after full navigation/reload with original PRIVATE/CUSTOM badges & no Place.
        await navigate(browser, f"/post/{legacy_priv['id']}", f"#post{legacy_priv['id']}")
        await poll(
            browser,
            f"document.querySelector('#post{legacy_priv['id']} .post-time')?.dataset.postVisibility === 'PRIVATE'"
            f" && !document.querySelector('#post{legacy_priv['id']} .post-location')",
            "AC5 legacy PRIVATE renders with PRIVATE visibility and no Place",
            15,
        )
        await navigate(browser, f"/post/{legacy_cust['id']}", f"#post{legacy_cust['id']}")
        await poll(
            browser,
            f"document.querySelector('#post{legacy_cust['id']} .post-time')?.dataset.postVisibility === 'CUSTOM'"
            f" && !document.querySelector('#post{legacy_cust['id']} .post-location')",
            "AC5 legacy CUSTOM renders with CUSTOM visibility and no Place",
            15,
        )
        print("PASS PB-20 AC5: legacy PRIVATE & CUSTOM posts preserved across API and UI without Place or privacy coercion", flush=True)
