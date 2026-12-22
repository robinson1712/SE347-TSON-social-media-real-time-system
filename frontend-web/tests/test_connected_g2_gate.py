"""Continuous browser E2E suite for Gate G2 (SE214-29 / #36): Proposal -> Pending Post -> Decision -> Place.

Covers all 4 G2 scenarios and SRS v1.4 AT-01..AT-04, AT-22, AT-41..AT-46 against the local HTTP/STOMP fixture.
"""
import base64
import json
from pathlib import Path
import tempfile

from run_connected import chrome, control
from test_connected_places import FAKE_PLACE_MAPS_SCRIPT, GEO_COUNTER_SCRIPT
from test_connected_proposals import (
    PNG,
    admin_profile,
    authenticated_http,
    block_maps,
    click_leaflet_map,
    drag_leaflet_marker,
    fill,
    install_fake_maps,
    login,
    open_admin,
    set_image,
    wait_picker_ready,
)
from test_connected_screens import navigate, server_check
from test_next import check, input_text, poll, select_option, submit


async def run(browser):
    with tempfile.TemporaryDirectory(prefix="connected-g2-") as folder:
        image = Path(folder) / "place.png"
        image.write_bytes(base64.b64decode(PNG))

        # ------------------------------------------------------------------
        # Scenario 1 (AT-01, AT-41, AT-44):
        # Missing image & invalid/swapped coordinates rejected; dragged pin saved.
        # ------------------------------------------------------------------
        await install_fake_maps(browser)
        await login(browser, "son@example.test")
        await navigate(browser, "/proposals", '[data-form="place-proposal"]')
        await wait_picker_ready(browser, "G2 S1 Google Maps picker ready")

        # AT-01: missing image rejected locally without mutating server state
        await input_text(browser, '[name="name"]', "Cà phê Cổng G2")
        await select_option(browser, '[name="primaryCategoryId"]', "cafe")
        await input_text(browser, '[name="address"]', "227 Nguyễn Văn Cừ, Q.5, TP.HCM")
        await submit(browser, '[data-form="place-proposal"]')
        await check(
            browser,
            '''document.querySelector('[data-form="place-proposal"] > [role="alert"]')?.textContent.includes("Select a place image")''',
            "AT-01 missing image rejected on proposal form",
        )
        assert not control("/__test/state")["placeProposals"], "AT-01 missing image must not create proposal"

        # AT-01 + AT-44: server-side rejection for missing imageIds, out-of-range, swapped, and NaN coordinates
        missing_img_resp = await authenticated_http(
            browser,
            "/api/place-proposals",
            {"name": "No Image", "primaryCategoryId": "cafe", "imageIds": [], "address": "227 NVC"},
            headers={"Idempotency-Key": "g2-at01-no-img"},
        )
        assert missing_img_resp["status"] == 422, missing_img_resp

        for key, body, raw, expected_status in (
            ("g2-at44-lat", {"name": "Bad Lat", "primaryCategoryId": "cafe", "imageIds": ["img-x"], "address": "A", "latitude": 91, "longitude": 106.66}, None, 422),
            ("g2-at44-lng", {"name": "Bad Lng", "primaryCategoryId": "cafe", "imageIds": ["img-x"], "address": "A", "latitude": 10.77, "longitude": 181}, None, 422),
            ("g2-at44-swap", {"name": "Swapped", "primaryCategoryId": "cafe", "imageIds": ["img-x"], "address": "A", "latitude": 106.659, "longitude": 10.7735}, None, 422),
            ("g2-at44-nan", None, '{"name":"NaN","primaryCategoryId":"cafe","imageIds":["img-x"],"address":"A","latitude":NaN,"longitude":106.66}', 400),
        ):
            resp = await authenticated_http(
                browser, "/api/place-proposals", body, headers={"Idempotency-Key": key}, raw_body=raw
            )
            assert resp["status"] == expected_status, (key, resp)
        assert not control("/__test/state")["placeProposals"], "AT-44 invalid coordinates must not create proposal"

        # AT-41: click pin A -> drag real Leaflet pin to B -> submit -> exact final B saved
        await set_image(browser, image)
        pin_a = await click_leaflet_map(browser, 0.45, 0.55)
        await drag_leaflet_marker(browser, 80, -35)
        await browser.evaluate('document.querySelector(\'[data-form="place-proposal"]\').requestSubmit()')
        state = await server_check(lambda s: len(s["placeProposals"]) == 1, "AT-41 proposal with dragged pin created")
        proposal = (await authenticated_http(browser, "/api/place-proposals/" + state["placeProposals"][0]["id"]))["payload"]["data"]
        assert proposal["status"] == "PENDING"
        assert proposal["latitude"] != pin_a["lat"] or proposal["longitude"] != pin_a["lng"], (pin_a, proposal)
        dragged_lat = proposal["latitude"]
        dragged_lng = proposal["longitude"]

        # ------------------------------------------------------------------
        # Scenario 2 (AT-02, AT-03):
        # Pending posts stay unpublished until approval; repeat approve publishes once.
        # ------------------------------------------------------------------
        share_resp = await authenticated_http(
            browser,
            "/api/posts",
            {
                "postType": "SHARE",
                "visibility": "PUBLIC",
                "placeProposalId": proposal["id"],
                "content": "Chia sẻ quán G2 mới mở",
            },
            headers={"Idempotency-Key": "g2-s2-share"},
        )
        assert share_resp["status"] == 201 and share_resp["payload"]["data"]["publishStatus"] == "PENDING_PLACE", share_resp
        share_id = share_resp["payload"]["data"]["postId"]

        review_resp = await authenticated_http(
            browser,
            "/api/posts",
            {
                "postType": "REVIEW",
                "visibility": "FRIENDS",
                "placeProposalId": proposal["id"],
                "content": "Review G2 yên tĩnh dễ học bài",
                "review": {"authorScore": 5},
            },
            headers={"Idempotency-Key": "g2-s2-review"},
        )
        assert review_resp["status"] == 201 and review_resp["payload"]["data"]["publishStatus"] == "PENDING_PLACE", review_resp
        review_id = review_resp["payload"]["data"]["postId"]

        # AT-02: author sees OWNER_STATE PENDING_PLACE; guest, feed/search, and other users never see pending posts
        owner_read = await authenticated_http(browser, "/api/posts/" + review_id)
        assert owner_read["status"] == 200 and owner_read["payload"]["data"]["publishStatus"] == "PENDING_PLACE", owner_read
        assert owner_read["payload"]["data"]["accessMode"] == "OWNER_STATE", owner_read
        guest_pending_status = await browser.evaluate(
            f'(async () => (await fetch("/api/posts/{share_id}")).status)()'
        )
        assert guest_pending_status == 404, guest_pending_status
        feed_before = await authenticated_http(browser, "/api/posts/search?q=G2")
        assert feed_before["status"] == 200 and feed_before["payload"]["data"]["content"] == [], feed_before
        assert not control("/__test/state")["places"], "AT-02 no Place exists before approval"

        async with chrome() as outsider:
            await login(outsider, "stranger@example.test")
            outsider_read = await authenticated_http(outsider, "/api/posts/" + share_id)
            assert outsider_read["status"] == 404, outsider_read

        # AT-03: Admin approves via UI, then repeats APPROVE (same key & new key) and tries opposite REJECT (409)
        async with admin_profile() as admin:
            await block_maps(admin)
            await login(admin, "admin@example.test")
            await navigate(admin, "/proposals/admin", '[name="proposalId"]')
            await poll(admin, '!document.querySelector(\'[name="proposalId"]\').disabled', "Admin queue loaded for G2")
            await open_admin(admin, proposal)
            await submit(admin, '[data-form="proposal-decision"]')
            await poll(
                admin,
                'document.querySelector(\'[data-field="status"]\')?.dataset.status === "APPROVED" && document.querySelector(\'[data-field="placeId"]\')?.textContent.startsWith("place-")',
                "AT-03 Admin UI approval confirmed",
            )
            approved_view = (await authenticated_http(admin, "/api/place-proposals/" + proposal["id"]))["payload"]["data"]
            approved_place_id = approved_view["placeId"]

            # Repeat approve with same Idempotency-Key and with a brand-new Idempotency-Key
            approve_body = {
                "decision": "APPROVE",
                "location": {
                    "address": "227 Nguyễn Văn Cừ, Q.5, TP.HCM",
                    "latitude": dragged_lat,
                    "longitude": dragged_lng,
                },
            }
            repeat_new_key = await authenticated_http(
                admin,
                f"/api/place-proposals/{proposal['id']}/decision",
                approve_body,
                headers={"Idempotency-Key": "g2-at03-repeat-new"},
            )
            assert repeat_new_key["status"] == 200 and repeat_new_key["payload"]["data"]["placeId"] == approved_place_id, repeat_new_key

            repeat_same_key = await authenticated_http(
                admin,
                f"/api/place-proposals/{proposal['id']}/decision",
                approve_body,
                headers={"Idempotency-Key": "g2-at03-repeat-new"},
            )
            assert repeat_same_key["status"] == 200 and repeat_same_key["payload"]["data"]["placeId"] == approved_place_id, repeat_same_key

            opposite_reject = await authenticated_http(
                admin,
                f"/api/place-proposals/{proposal['id']}/decision",
                {"decision": "REJECT", "reason": "Late reject"},
                headers={"Idempotency-Key": "g2-at03-opposite-reject"},
            )
            assert opposite_reject["status"] == 409, opposite_reject

            state = control("/__test/state")
            matching_places = [p for p in state["places"] if p.get("proposalId") == proposal["id"]]
            matching_place_posts = [p for p in state["placePosts"] if p["placeId"] == approved_place_id]
            assert len(matching_places) == 1, matching_places
            assert [p["postId"] for p in matching_place_posts] == [share_id, review_id], matching_place_posts

            # ------------------------------------------------------------------
            # Scenario 3 (AT-04, AT-22):
            # Reject address-only proposal -> discard pending post & notify author via /api/notifications/me;
            # 2nd pending REVIEW on same proposal -> cooldown discard & notify with retryAt.
            # ------------------------------------------------------------------
            rej_prop = (await authenticated_http(
                browser,
                "/api/place-proposals",
                {
                    "name": "Quán Bị Từ Chối",
                    "primaryCategoryId": "cafe",
                    "imageIds": list(proposal["imageIds"]),
                    "address": "999 Đường Ảo",
                },
                headers={"Idempotency-Key": "g2-s3-rej-prop"},
            ))["payload"]["data"]
            rej_post_id = (await authenticated_http(
                browser,
                "/api/posts",
                {
                    "postType": "REVIEW",
                    "visibility": "PUBLIC",
                    "placeProposalId": rej_prop["id"],
                    "content": "Review chờ bị loại do từ chối",
                    "review": {"authorScore": 4},
                },
                headers={"Idempotency-Key": "g2-s3-rej-post"},
            ))["payload"]["data"]["postId"]

            rej_decision = await authenticated_http(
                admin,
                f"/api/place-proposals/{rej_prop['id']}/decision",
                {"decision": "REJECT", "reason": "Không xác minh được địa điểm"},
                headers={"Idempotency-Key": "g2-s3-reject-decision"},
            )
            assert rej_decision["status"] == 200 and rej_decision["payload"]["data"]["status"] == "REJECTED", rej_decision

            # Opposite APPROVE without location on a REJECTED address-only proposal returns 409 (never 422 INVALID_LOCATION)
            reused_key_approve = await authenticated_http(
                admin,
                f"/api/place-proposals/{rej_prop['id']}/decision",
                {"decision": "APPROVE"},
                headers={"Idempotency-Key": "g2-s3-reject-decision"},
            )
            assert reused_key_approve["status"] == 409, reused_key_approve
            opposite_approve = await authenticated_http(
                admin,
                f"/api/place-proposals/{rej_prop['id']}/decision",
                {"decision": "APPROVE"},
                headers={"Idempotency-Key": "g2-s3-opposite-approve"},
            )
            assert opposite_approve["status"] == 409 and opposite_approve["payload"]["code"] == "PROPOSAL_ALREADY_DECIDED", opposite_approve

            # Author reads OWNER_STATE DISCARDED; guest still receives 404; /api/notifications/me returns POST_DISCARDED
            owner_discarded = await authenticated_http(browser, "/api/posts/" + rej_post_id)
            assert owner_discarded["status"] == 200 and owner_discarded["payload"]["data"]["publishStatus"] == "DISCARDED", owner_discarded
            assert owner_discarded["payload"]["data"]["accessMode"] == "OWNER_STATE", owner_discarded
            guest_discarded_status = await browser.evaluate(
                f'(async () => (await fetch("/api/posts/{rej_post_id}")).status)()'
            )
            assert guest_discarded_status == 404, guest_discarded_status

            state = control("/__test/state")
            assert not any(p.get("proposalId") == rej_prop["id"] for p in state["places"])
            assert not any(p["id"] == rej_post_id for p in state["posts"])
            notif_me_after_reject = await authenticated_http(browser, "/api/notifications/me")
            assert notif_me_after_reject["status"] == 200, notif_me_after_reject
            assert any(
                n["recipientId"] == "user-1"
                and n["type"] == "POST_DISCARDED"
                and n["targetId"] == rej_post_id
                and "Không xác minh được địa điểm" in n["message"]
                for n in notif_me_after_reject["payload"]["data"]["content"]
            ), notif_me_after_reject

            # AT-22: 2 pending REVIEWs by same author on one proposal -> 2nd discarded with retryAt notification
            cd_prop = (await authenticated_http(
                browser,
                "/api/place-proposals",
                {
                    "name": "Quán Cooldown 30 Ngày",
                    "primaryCategoryId": "cafe",
                    "imageIds": list(proposal["imageIds"]),
                    "address": "15 Trần Hưng Đạo, Q.1",
                    "latitude": 10.768,
                    "longitude": 106.695,
                },
                headers={"Idempotency-Key": "g2-s3-cd-prop"},
            ))["payload"]["data"]
            cd_r1 = (await authenticated_http(
                browser,
                "/api/posts",
                {
                    "postType": "REVIEW",
                    "visibility": "PUBLIC",
                    "placeProposalId": cd_prop["id"],
                    "content": "Review hợp lệ đầu tiên",
                    "review": {"authorScore": 5},
                },
                headers={"Idempotency-Key": "g2-s3-cd-r1"},
            ))["payload"]["data"]["postId"]
            cd_r2 = (await authenticated_http(
                browser,
                "/api/posts",
                {
                    "postType": "REVIEW",
                    "visibility": "PUBLIC",
                    "placeProposalId": cd_prop["id"],
                    "content": "Review thứ hai vi phạm 30 ngày",
                    "review": {"authorScore": 3},
                },
                headers={"Idempotency-Key": "g2-s3-cd-r2"},
            ))["payload"]["data"]["postId"]
            cd_approve = await authenticated_http(
                admin,
                f"/api/place-proposals/{cd_prop['id']}/decision",
                {"decision": "APPROVE"},
                headers={"Idempotency-Key": "g2-s3-cd-approve"},
            )
            assert cd_approve["status"] == 200, cd_approve
            cd_place_id = cd_approve["payload"]["data"]["placeId"]
            owner_cd_discarded = await authenticated_http(browser, "/api/posts/" + cd_r2)
            assert owner_cd_discarded["status"] == 200 and owner_cd_discarded["payload"]["data"]["publishStatus"] == "DISCARDED", owner_cd_discarded
            state = control("/__test/state")
            cd_published = [p["postId"] for p in state["placePosts"] if p["placeId"] == cd_place_id]
            assert cd_published == [cd_r1], cd_published
            notif_me_after_cd = await authenticated_http(browser, "/api/notifications/me")
            assert notif_me_after_cd["status"] == 200, notif_me_after_cd
            assert any(
                n["recipientId"] == "user-1"
                and n["type"] == "POST_DISCARDED"
                and n["targetId"] == cd_r2
                and "Có thể tạo REVIEW mới từ" in n["message"]
                for n in notif_me_after_cd["payload"]["data"]["content"]
            ), notif_me_after_cd

        # ------------------------------------------------------------------
        # Scenario 4 (AT-42, AT-43, AT-45, AT-46):
        # Visit the newly approved Place from Scenario 2 as Guest:
        #   - Exact pin (10.7735, 106.659), Directions URL, SE214 data/REVIEW, 0 GPS calls.
        #   - Maps blocked -> error alert + name, address, rating, REVIEW, Directions still visible.
        #   - Proposal with Maps blocked -> address-only -> Admin adds pin -> Place page shows pin.
        # ------------------------------------------------------------------
        async with chrome() as guest:
            await guest.send("Page.addScriptToEvaluateOnNewDocument", {"source": GEO_COUNTER_SCRIPT + "\n" + FAKE_PLACE_MAPS_SCRIPT})
            await navigate(guest, f"/places/{approved_place_id}", '[data-testid="place-directions-link"]')
            await poll(
                guest,
                '''(() => {
                  const canvas = document.querySelector('[data-testid="place-map-canvas"]');
                  return canvas?.dataset.mapReady === 'true'
                    && canvas?.dataset.mapProvider === 'google'
                    && window.__placeFakeMarker !== undefined;
                })()''',
                "AT-42 Google Maps marker rendered for newly approved Place",
            )
            await check(
                guest,
                f'''(() => {{
                  const canvas = document.querySelector('[data-testid="place-map-canvas"]');
                  return Number(canvas?.dataset.markerLat) === {json.dumps(dragged_lat)}
                    && Number(canvas?.dataset.markerLng) === {json.dumps(dragged_lng)}
                    && canvas?.dataset.mapDraggable === 'false'
                    && window.__placeFakeMarker?.gmpDraggable === false;
                }})()''',
                "AT-42 marker uses exact saved coordinates from dragged pin",
            )
            await check(
                guest,
                f'''(() => {{
                  const link = document.querySelector('[data-testid="place-directions-link"]');
                  const expected = 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(String({json.dumps(dragged_lat)}) + ',' + String({json.dumps(dragged_lng)}));
                  return link?.getAttribute('href') === expected
                    && link?.getAttribute('target') === '_blank'
                    && link?.getAttribute('rel') === 'noopener noreferrer';
                }})()''',
                "AT-43 directions button points to exact saved coordinates",
            )
            await poll(
                guest,
                "document.body.innerText.includes('Cà phê Cổng G2') && document.body.innerText.includes('227 Nguyễn Văn Cừ, Q.5, TP.HCM') && document.body.innerText.includes('Review G2 yên tĩnh dễ học bài') && document.body.innerText.includes('Người dùng ẩn danh') && document.body.innerText.includes('5.0')",
                "AT-46 SE214 metadata, rating, and published REVIEW render on approved Place page",
            )
            await check(guest, "window.__geoCalls === 0", "AT-46 Place page makes zero GPS geolocation requests")

        async with chrome() as fallback_guest:
            await fallback_guest.send("Page.addScriptToEvaluateOnNewDocument", {"source": GEO_COUNTER_SCRIPT})
            await block_maps(fallback_guest)
            await navigate(fallback_guest, f"/places/{approved_place_id}", '[data-testid="place-directions-link"]')
            await poll(
                fallback_guest,
                "document.querySelector('[aria-label=\"Bản đồ địa điểm\"] [role=\"alert\"]') !== null",
                "AT-45 Place page shows accessible map error when tiles fail",
                timeout=15,
            )
            await poll(
                fallback_guest,
                "document.body.innerText.includes('Cà phê Cổng G2') && document.body.innerText.includes('227 Nguyễn Văn Cừ, Q.5, TP.HCM') && document.body.innerText.includes('Review G2 yên tĩnh dễ học bài') && document.body.innerText.includes('5.0')",
                "AT-45 name, address, rating, and reviews stay visible when tiles fail",
            )
            await check(
                fallback_guest,
                f'''(() => {{
                  const expected = 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(String({json.dumps(dragged_lat)}) + ',' + String({json.dumps(dragged_lng)}));
                  return document.querySelector('[data-testid="place-directions-link"]')?.getAttribute('href') === expected && window.__geoCalls === 0;
                }})()''',
                "AT-45 directions link stays usable and zero GPS calls during tile outage",
            )

        # AT-45 proposal form fallback -> Admin adds coordinates -> approved Place displays Admin coordinates
        async with chrome() as no_maps_user:
            await block_maps(no_maps_user)
            await login(no_maps_user, "friend@example.test")
            await navigate(no_maps_user, "/proposals", '[data-form="place-proposal"]')
            await poll(
                no_maps_user,
                'document.querySelector(\'[aria-label="Proposal location picker"] [role="alert"]\')?.textContent.includes("Unable to load Google Maps")',
                "AT-45 proposal form announces map unavailability",
                timeout=15,
            )
            await fill(no_maps_user, image, "Quán Fallback G2", "42 Nguyễn Huệ, Q.1, TP.HCM", category="restaurant-food")
            await submit(no_maps_user, '[data-form="place-proposal"]')
            state = await server_check(
                lambda s: any(p["name"] == "Quán Fallback G2" for p in s["placeProposals"]),
                "AT-45 address-only proposal submitted without Maps",
            )
            fb_proposal = (await authenticated_http(
                no_maps_user,
                "/api/place-proposals/" + next(p["id"] for p in state["placeProposals"] if p["name"] == "Quán Fallback G2"),
            ))["payload"]["data"]
            assert "latitude" not in fb_proposal and "longitude" not in fb_proposal, fb_proposal

        async with admin_profile() as admin:
            await block_maps(admin)
            await login(admin, "admin@example.test")
            await navigate(admin, "/proposals/admin", '[name="proposalId"]')
            await poll(admin, '!document.querySelector(\'[name="proposalId"]\').disabled', "Admin queue loaded for fallback approval")
            await open_admin(admin, fb_proposal)
            await input_text(admin, '[name="latitude"]', "10.7743")
            await input_text(admin, '[name="longitude"]', "106.7038")
            await submit(admin, '[data-form="proposal-decision"]')
            await poll(
                admin,
                'document.querySelector(\'[data-field="status"]\')?.dataset.status === "APPROVED" && document.querySelector(\'[data-field="placeId"]\')?.textContent.startsWith("place-")',
                "AT-45 Admin supplies coordinates and approves fallback proposal",
            )
            fb_place_id = (await authenticated_http(admin, "/api/place-proposals/" + fb_proposal["id"]))["payload"]["data"]["placeId"]

        async with chrome() as fb_place_guest:
            await fb_place_guest.send("Page.addScriptToEvaluateOnNewDocument", {"source": GEO_COUNTER_SCRIPT + "\n" + FAKE_PLACE_MAPS_SCRIPT})
            await navigate(fb_place_guest, f"/places/{fb_place_id}", '[data-testid="place-directions-link"]')
            await poll(
                fb_place_guest,
                '''(() => {
                  const canvas = document.querySelector('[data-testid="place-map-canvas"]');
                  return canvas?.dataset.mapReady === 'true'
                    && canvas?.dataset.mapProvider === 'google'
                    && window.__placeFakeMarker !== undefined;
                })()''',
                "AT-45/AT-42 Admin-supplied Google Maps pin rendered on Place page",
            )
            await check(
                fb_place_guest,
                '''(() => {
                  const canvas = document.querySelector('[data-testid="place-map-canvas"]');
                  return canvas?.dataset.markerLat === '10.7743'
                    && canvas?.dataset.markerLng === '106.7038'
                    && canvas?.dataset.mapDraggable === 'false'
                    && window.__placeFakeMarker?.gmpDraggable === false
                    && document.querySelector('[data-testid="place-directions-link"]')?.getAttribute('href') === 'https://www.google.com/maps/dir/?api=1&destination=10.7743%2C106.7038'
                    && window.__geoCalls === 0;
                })()''',
                "AT-45/AT-42/AT-43 Admin-supplied coordinates drive both marker and Directions URL",
            )
