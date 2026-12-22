"""Connected Chrome E2E tests for SE214-45 Chat Requests, Official Fanpage DMs, and WS Recovery."""
import asyncio
import base64
import json
import os
import urllib.error
import urllib.request
from urllib.parse import quote
import websockets

from run_connected import FIXTURE_PORT, chrome, control
from test_connected_screens import FIXTURE_URL, server_check
from test_next import BASE_URL, check, click, input_text, poll, select_option, submit, viewport

FORM = '[data-form="message"]'
INPUT = FORM + ' [name="message"]'
PNG_BYTES = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII="
)


async def navigate(browser, route, selector):
    """Query-aware navigation helper matching exact pathname + search."""
    previous_document = await browser.evaluate("performance.timeOrigin")
    await browser.send("Page.navigate", {"url": BASE_URL + route})
    await poll(
        browser,
        f"performance.timeOrigin !== {json.dumps(previous_document)} && "
        f"(location.pathname + location.search) === {json.dumps(route)} && "
        f"document.querySelector({json.dumps(selector)}) !== null",
        "open " + route,
        timeout=30,
    )


async def login(browser, email):
    await navigate(browser, "/login", "#login-email")
    await click(browser, '[aria-label="Hiện mật khẩu"]')
    await check(browser, 'document.querySelector("#login-password").type === "text"', f"login controls ready ({email})")
    await input_text(browser, "#login-email", email)
    await input_text(browser, "#login-password", "Passw0rd!test")
    await submit(browser, ".login-form")
    await poll(browser, "location.pathname === '/' && document.querySelector('.nav-item')", f"signed in as {email}", timeout=30)


def fixture_api(path, method="GET", token=None, body=None):
    headers = {}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    data = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(body).encode()
    req = urllib.request.Request(FIXTURE_URL + path, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=5) as resp:
            return resp.status, json.load(resp)
    except urllib.error.HTTPError as err:
        return err.code, json.loads(err.read().decode("utf-8"))


def upload_page_media(token):
    boundary = "----vibesocialboundary76ced"
    head = (
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="purpose"\r\n\r\nPAGE\r\n'
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="file"; filename="evidence.png"\r\n'
        f"Content-Type: image/png\r\n\r\n"
    ).encode("utf-8")
    tail = f"\r\n--{boundary}--\r\n".encode("utf-8")
    req = urllib.request.Request(
        FIXTURE_URL + "/api/media/upload?purpose=PAGE",
        data=head + PNG_BYTES + tail,
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": f"multipart/form-data; boundary={boundary}",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=5) as resp:
        return json.load(resp)["data"]["id"]


def bubble_count(text, outgoing=None):
    sel = ".chat-history .message-bubble" + (".outgoing" if outgoing is True else ":not(.outgoing)" if outgoing is False else "")
    return f'[...document.querySelectorAll({json.dumps(sel)})].filter(el => el.querySelector("p")?.textContent === {json.dumps(text)}).length'


def seed_official_fanpage():
    control(
        "/__test/seed-place",
        {
            "place": {
                "id": "place-fp-45",
                "name": "Saigon Roastery Studio",
                "primaryCategoryId": "cafe",
                "businessStatus": "ACTIVE",
                "recordStatus": "ACTIVE",
                "address": "88 Đồng Khởi, Q.1",
            }
        },
    )
    st, page_res = fixture_api(
        "/api/pages",
        "POST",
        "access-user-1",
        {"name": "Saigon Roastery Studio", "category": "cafe", "description": "Không gian cà phê chính thức"},
    )
    assert st == 201, page_res
    fp_id = page_res["data"]["id"]
    media_id = upload_page_media("access-user-1")
    st, verif_res = fixture_api(
        f"/api/pages/{fp_id}/verifications",
        "POST",
        "access-user-1",
        {
            "fanpageId": fp_id,
            "placeId": "place-fp-45",
            "evidence": [{"mediaId": media_id, "type": "SPACE"}, {"mediaId": media_id, "type": "MENU"}],
        },
    )
    assert st == 201, verif_res
    st, dec_res = fixture_api(
        f"/api/fanpage-verifications/{verif_res['data']['id']}/decision",
        "POST",
        "access-admin-1",
        {"action": "APPROVE"},
    )
    assert st == 200, dec_res
    st, adm_res = fixture_api(
        f"/api/pages/{fp_id}/admins",
        "POST",
        "access-user-1",
        {"userId": "user-2", "role": "ADMIN"},
    )
    assert st == 200, adm_res
    return fp_id


async def run(browser):
    fp_id = seed_official_fanpage()

    async with chrome() as friend, chrome() as stranger:
        await login(browser, "son@example.test")
        await login(friend, "friend@example.test")
        await login(stranger, "stranger@example.test")

        # 1. Friend direct DM (AT-35): opens directly without request gate and exchanges realtime message
        await navigate(browser, "/messages/user-2", INPUT)
        await navigate(friend, "/messages/user-1", INPUT)
        await server_check(
            lambda st: all(
                any(e.get("actor") == a and e.get("command") == "SUBSCRIBE" and e.get("destination") == "/user/queue/chat-requests" for e in st["wsEvents"])
                and any(e.get("actor") == a and e.get("command") == "SUBSCRIBE" and e.get("destination") == "/user/queue/errors" for e in st["wsEvents"])
                for a in ("user-1", "user-2", "user-4")
            ),
            "all 3 browsers subscribed to messages, errors, and chat-requests queues",
        )
        friend_msg = "Tin nhắn trực tiếp giữa bạn bè AT-35"
        await input_text(browser, INPUT, friend_msg)
        await submit(browser, FORM)
        await check(browser, bubble_count(friend_msg, True) + " === 1", "friend DM echo rendered")
        await check(friend, bubble_count(friend_msg, False) + " === 1", "friend receives DM live")

        # 2. Stranger -> Reject -> Follow-only -> Retry -> Accept (AT-35 / AT-36)
        await navigate(browser, "/messages/user-4", '[data-testid="chat-request-gate"]')
        await check(browser, '!document.querySelector(\'[data-form="message"]\')', "stranger thread hides message composer before accept")
        note1 = "Chào bạn, mình muốn trao đổi về quán cà phê"
        await input_text(browser, "#chat-request-note", note1)
        await click(browser, '[data-action="send-chat-request"]')
        await poll(
            browser,
            'document.querySelector(\'[data-testid="chat-request-gate"]\')?.getAttribute("data-gate-kind") === "outgoing_request"',
            "sender sees waiting outgoing request state",
            timeout=10,
        )
        req1 = next(r for r in control("/__test/state")["chatRequests"] if r["fanpageId"] is None and r["recipientId"] == "user-4")

        # Live arrival in stranger #messagesBadge + reload persistence on both browsers
        await poll(
            stranger,
            'Number(document.querySelector("#messagesBadge")?.textContent || "0") >= 1',
            "stranger #messagesBadge increments live on incoming request",
            timeout=10,
        )
        await navigate(stranger, "/messages?tab=requests", f'[data-request-id="{req1["id"]}"]')
        await check(stranger, f'document.querySelector(\'[data-request-id="{req1["id"]}"]\')?.textContent.includes({json.dumps(note1)})', "stranger sees note live in Incoming tab")
        await browser.send("Page.reload")
        await poll(browser, 'document.querySelector(\'[data-testid="chat-request-gate"]\')?.getAttribute("data-gate-kind") === "outgoing_request"', "sender outgoing gate survives reload", timeout=30)
        await stranger.send("Page.reload")
        await poll(stranger, f'document.querySelector(\'[data-request-id="{req1["id"]}"]\') !== null', "stranger incoming request survives reload", timeout=30)

        # Stranger rejects -> zero conversation created, composer remains absent
        await click(stranger, f'[data-request-id="{req1["id"]}"] [data-action="reject-chat-request"]')
        await poll(stranger, f'document.querySelector(\'[data-request-id="{req1["id"]}"] [data-request-status]\')?.getAttribute("data-request-status") === "REJECTED"', "stranger sees session REJECTED badge", timeout=10)
        state_after_rej = control("/__test/state")
        assert not any(not c.get("fanpageId") and set(c["participantIds"]) == {"user-1", "user-4"} for c in state_after_rej["conversations"]), "rejection must never create conversation"

        # User-1 follows user-4 (Follow-only does NOT bypass chat request requirement AT-36!)
        st, _ = fixture_api("/api/users/user-4/follow", "POST", "access-user-1")
        assert st == 200
        await navigate(browser, "/messages/user-4", '[data-testid="chat-request-gate"]')
        await check(browser, '!document.querySelector(\'[data-form="message"]\')', "follow-only user still requires chat request")

        # Retry chat request -> user-4 accepts -> unlocks DM live via STOMP on both browsers
        note2 = "Gửi lại lời mời kết nối"
        await input_text(browser, "#chat-request-note", note2)
        await click(browser, '[data-action="send-chat-request"]')
        await poll(browser, 'document.querySelector(\'[data-testid="chat-request-gate"]\')?.getAttribute("data-gate-kind") === "outgoing_request"', "retry request created", timeout=10)
        req2 = next(r for r in control("/__test/state")["chatRequests"] if r["status"] == "PENDING" and r["fanpageId"] is None and r["recipientId"] == "user-4")

        await poll(stranger, f'document.querySelector(\'[data-request-id="{req2["id"]}"]\') !== null', "retried request arrives live on stranger", timeout=10)
        await click(stranger, f'[data-request-id="{req2["id"]}"] [data-action="accept-chat-request"]')
        await poll(stranger, f'document.querySelector(\'[data-request-id="{req2["id"]}"] [data-request-status]\')?.getAttribute("data-request-status") === "ACCEPTED"', "stranger shows ACCEPTED status", timeout=10)
        await click(stranger, f'[data-request-id="{req2["id"]}"] [data-action="open-accepted-conversation"]')
        await poll(stranger, f'document.querySelector({json.dumps(INPUT)}) !== null && !document.querySelector({json.dumps(INPUT)}).disabled', "stranger enters unlocked DM", timeout=15)

        # Sender's open gate unlocks live via STOMP without page reload!
        await poll(browser, f'document.querySelector({json.dumps(INPUT)}) !== null && !document.querySelector({json.dumps(INPUT)}).disabled', "sender DM unlocks live via STOMP accept", timeout=15)
        stranger_hello = "Xin chào sau khi chấp nhận"
        await input_text(browser, INPUT, stranger_hello)
        await submit(browser, FORM)
        await check(browser, bubble_count(stranger_hello, True) + " === 1", "accepted DM echo appears")
        await check(stranger, bubble_count(stranger_hello, False) + " === 1", "stranger receives message on unlocked DM")
        await browser.send("Page.reload")
        await poll(browser, bubble_count(stranger_hello, True) + " === 1", "accepted DM persists after reload", timeout=30)

        # 3. Official Fanpage Chat Request, Privacy (zero personal leak) & Revoked Manager Lock (AT-35 / AT-36)
        await navigate(browser, f"/pages/{fp_id}", '[data-testid="fanpage-inbox-link"]')
        await click(browser, '[data-testid="fanpage-inbox-link"]')
        await poll(browser, f'(location.pathname + location.search) === {json.dumps(f"/messages?fanpage={fp_id}")}', "fanpage shortcut navigates cleanly to ?fanpage inbox", timeout=15)
        await click(browser, '[data-action="new-fanpage-request"]')
        await poll(browser, 'document.querySelector(\'[data-testid="fanpage-request-recipient"]\') !== null', "fanpage request picker dialog opened")
        await select_option(browser, '[data-testid="fanpage-request-recipient"]', "user-4")
        fp_note = "Ưu đãi đặc biệt từ Saigon Roastery Studio"
        await input_text(browser, "#fanpage-req-note", fp_note)
        await click(browser, '[data-action="submit-fanpage-request"]')
        await poll(browser, '!document.querySelector(\'[data-testid="fanpage-request-recipient"]\')', "fanpage picker closed after send", timeout=10)
        fp_req = next(r for r in control("/__test/state")["chatRequests"] if r["fanpageId"] == fp_id and r["recipientId"] == "user-4")

        # Personal Outgoing must NOT mix the Fanpage request
        await navigate(browser, "/messages?tab=requests", '[data-subtab="outgoing"]')
        await click(browser, '[data-subtab="outgoing"]')
        await poll(browser, 'document.querySelector(\'[data-subtab="outgoing"]\')?.getAttribute("aria-selected") === "true"', "switched to Outgoing subtab")
        await check(browser, f'!document.querySelector(\'[data-request-id="{fp_req["id"]}"]\')', "personal outgoing excludes Fanpage request")

        # Customer sees Fanpage name + Official badge with ZERO manager personal ID/name leak
        await navigate(stranger, "/messages?tab=requests", f'[data-request-id="{fp_req["id"]}"]')
        await check(
            stranger,
            f'(() => {{ const row = document.querySelector(\'[data-request-id="{fp_req["id"]}"]\'); return row && row.textContent.includes("Saigon Roastery Studio") && row.textContent.includes("Official") && !row.textContent.includes("Thiên Sơn") && !row.textContent.includes("user-1"); }})()',
            "customer sees Fanpage name + Official badge without leaking manager",
        )
        await click(stranger, f'[data-request-id="{fp_req["id"]}"] [data-action="accept-chat-request"]')
        await poll(stranger, f'document.querySelector(\'[data-request-id="{fp_req["id"]}"] [data-request-status]\')?.getAttribute("data-request-status") === "ACCEPTED"', "customer accepted Fanpage request", timeout=10)
        await click(stranger, f'[data-request-id="{fp_req["id"]}"] [data-action="open-accepted-conversation"]')
        dm_conv = f"dm-page:{fp_id}:user-4"
        await poll(stranger, f'decodeURIComponent(location.pathname).includes({json.dumps(dm_conv)}) && document.querySelector({json.dumps(INPUT)}) !== null', "customer entered dm-page conversation", timeout=15)

        # Admin 2 opens dm-page thread as manager and sends reply -> senderId === fp_id, readBy includes fp_id, no manager leak to customer
        mgr_route = f"/messages/{quote(dm_conv, safe='')}?fanpage={quote(fp_id, safe='')}"
        await navigate(friend, mgr_route, INPUT)
        cust_q = "Quán còn bàn trống tối nay không ạ?"
        await input_text(stranger, INPUT, cust_q)
        await submit(stranger, FORM)
        await check(friend, bubble_count(cust_q, False) + " === 1", "manager receives customer message on dm-page")
        await server_check(
            lambda st: any(m["content"] == cust_q and fp_id in m["readBy"] for m in st["messages"]),
            "manager read receipt records fanpageId in readBy",
        )
        fp_reply = "Chào bạn, Fanpage hỗ trợ ngay!"
        await input_text(friend, INPUT, fp_reply)
        await submit(friend, FORM)
        await check(stranger, bubble_count(fp_reply, False) + " === 1", "customer receives Fanpage reply live")
        await check(stranger, '!document.querySelector(".messenger").textContent.includes("Bạn Kiểm Thử") && !document.querySelector(".messenger").textContent.includes("user-2")', "customer dm-page thread never leaks manager name or id")
        await server_check(
            lambda st: any(m["content"] == fp_reply and m["senderId"] == fp_id for m in st["messages"]),
            "fixture persisted Fanpage message with senderId === fanpageId",
        )
        await stranger.send("Page.reload")
        await poll(stranger, bubble_count(fp_reply, False) + " === 1", "customer dm-page history survives reload", timeout=30)

        # Revoke user-2 admin -> sending preserves draft and transitions to fanpage_revoked lock without leaking draft
        st, _ = fixture_api(f"/api/pages/{fp_id}/admins/user-2", "DELETE", "access-user-1")
        assert st == 200
        draft_rev = "Bản nháp giữ nguyên khi mất quyền Fanpage"
        await input_text(friend, INPUT, draft_rev)
        await submit(friend, FORM)
        await poll(
            friend,
            'document.querySelector(\'[data-testid="chat-request-gate"]\')?.getAttribute("data-gate-kind") === "fanpage_revoked"',
            "removed manager sees localized fanpage_revoked lock",
            timeout=10,
        )
        await check(friend, f'document.querySelector(\'.messenger + [role="alert"]\') !== null', "removed manager sees alert banner")
        assert not any(m["content"] == draft_rev for m in control("/__test/state")["messages"]), "revoked send must not persist"

        # 4. Block Enforcement & Recovery (AT-36 / AT-37)
        await navigate(browser, "/messages/user-2", INPUT)
        await navigate(friend, "/messages/user-1", INPUT)
        await navigate(browser, "/profile/user-2", '[data-action="block"]')
        await asyncio.sleep(0.15)
        await click(browser, '[data-action="block"]')
        await poll(browser, 'document.querySelector(\'[data-action="confirm-block"]\') !== null', "block confirmation dialog open")
        await click(browser, '[data-action="confirm-block"]')
        await poll(browser, 'document.querySelector(\'[data-action="unblock"]\') !== null', "block applied on profile", timeout=10)

        await navigate(browser, "/messages/user-2", '.chat-blocked')
        await check(browser, bubble_count(friend_msg, True) + " === 1", "prior conversation history preserved while blocked")
        await check(browser, f'document.querySelector({json.dumps(INPUT)}).disabled === true', "blocked thread composer disabled")
        await browser.send("Page.reload")
        await poll(browser, 'document.querySelector(".chat-blocked") !== null', "blocked state + history survive reload", timeout=30)
        await check(browser, bubble_count(friend_msg, True) + " === 1", "prior messages remain readable after reload")

        # New chat request to blocked user returns 403 BLOCKED; bypassed STOMP send hits /user/queue/errors without closing socket
        blk_req_status, blk_req_json = fixture_api("/api/chat/requests", "POST", "access-user-1", {"recipientId": "user-2", "note": "Blocked"})
        assert blk_req_status == 403 and blk_req_json.get("code") == "BLOCKED", blk_req_json

        ws_url = f"ws://127.0.0.1:{FIXTURE_PORT}/ws/websocket?token=access-user-1"
        async with websockets.connect(ws_url, max_size=16 * 1024 * 1024) as sock:
            await sock.send("CONNECT\naccept-version:1.2\nheart-beat:0,0\n\n\0")
            assert (await asyncio.wait_for(sock.recv(), timeout=5)).startswith("CONNECTED")
            await sock.send("SUBSCRIBE\nid:s-err\ndestination:/user/queue/errors\n\n\0")
            await asyncio.sleep(0.05)
            await sock.send(
                "SEND\ndestination:/app/chat.send\ncontent-type:application/json\n\n"
                + json.dumps({"conversationId": "conversation-1", "content": "Bypass while blocked", "clientMessageId": "blk-1"})
                + "\0"
            )
            err_frame = await asyncio.wait_for(sock.recv(), timeout=5)
            assert err_frame.startswith("MESSAGE") and "/user/queue/errors" in err_frame and "BLOCKED" in err_frame, err_frame

        # Unblock inside /messages/user-2 clears BLOCKED lock immediately (user-1 <-> user-2 now need request since block cleared friendship)
        await click(browser, '.chat-blocked [data-action="unblock"]')
        await poll(browser, 'document.querySelector(".chat-blocked") === null', "unblock clears BLOCKED lock immediately", timeout=10)

        # Re-connect user-1 & stranger on /messages/user-4 to test WS Disconnect/Reconnect (Scenario 5)
        await navigate(browser, "/messages/user-4", INPUT)
        await navigate(stranger, "/messages/user-1", INPUT)

        offline_draft = "Tin soạn khi mất kết nối STOMP"
        missed_msg = "Tin gửi lúc user-1 vừa rớt mạng"
        before_connects = sum(e.get("event") == "connected" and e.get("actor") == "user-1" and e.get("endpoint") == "/ws/websocket" for e in control("/__test/state")["wsEvents"])

        # Pre-fill draft, drop user-1 WS, immediately submit while disconnected -> keeps draft + does not persist, stranger sends while user-1 reconnects
        await input_text(browser, INPUT, offline_draft)
        control("/__test/drop-ws", {"actor": "user-1"})
        await poll(
            browser,
            'document.querySelector(\'[data-testid="chat-connection-status"]\')?.getAttribute("data-state") !== "connected"',
            "connection banner switches away from connected on WS drop",
            timeout=5,
        )
        await submit(browser, FORM)
        await check(browser, f'document.querySelector({json.dumps(INPUT)}).value === {json.dumps(offline_draft)}', "offline send keeps draft in input")
        assert not any(m["content"] == offline_draft for m in control("/__test/state")["messages"]), "offline draft must not persist yet"

        # Stranger sends message while user-1 is reconnecting
        await input_text(stranger, INPUT, missed_msg)
        await submit(stranger, FORM)

        # Wait for user-1 socket reconnect -> restores status, backfills missed_msg, draft still editable, submit sends once cleanly
        await server_check(
            lambda st: sum(e.get("event") == "connected" and e.get("actor") == "user-1" and e.get("endpoint") == "/ws/websocket" for e in st["wsEvents"]) > before_connects,
            "user-1 socket auto-reconnects after drop-ws",
            timeout=15,
        )
        await poll(browser, 'document.querySelector(\'[data-testid="chat-connection-status"]\')?.getAttribute("data-state") === "connected"', "connection banner returns to connected", timeout=10)
        await poll(browser, bubble_count(missed_msg, False) + " === 1", "reconnect backfills missed message with zero duplicates", timeout=15)

        await submit(browser, FORM)
        await check(browser, bubble_count(offline_draft, True) + " === 1", "retried draft delivers once")
        await check(stranger, bubble_count(offline_draft, False) + " === 1", "stranger receives retried draft once")

        # 6. Responsive & Light/Dark Theme Craft Floor checks
        from connected_ui_helpers import set_theme
        for route in ("/messages", "/messages?tab=requests", "/messages/user-4"):
            await navigate(browser, route, ".messenger")
            for w, h in ((1440, 900), (375, 812)):
                await viewport(browser, w, h)
                await check(browser, "document.documentElement.scrollWidth <= window.innerWidth", f"light zero overflow on {route} at {w}x{h}")
            await set_theme(browser, "dark")
            for w, h in ((1440, 900), (375, 812)):
                await viewport(browser, w, h)
                await check(browser, "document.documentElement.scrollWidth <= window.innerWidth", f"dark zero overflow on {route} at {w}x{h}")
            await set_theme(browser, "light")
        await viewport(browser, 1440, 900)
