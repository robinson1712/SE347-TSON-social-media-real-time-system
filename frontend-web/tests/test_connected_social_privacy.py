"""Connected browser coverage for SE214-38 (#42): friend vs follow vs pending, and AT-37 blocking.

Runs against the test HTTP/STOMP fixture, not the live Java services, and drives the real UI
(session comes from the login form, never from seeded storage).
"""
import asyncio
import json
import os
import urllib.error
import urllib.request
from urllib.parse import urlsplit

import websockets

from test_connected_screens import navigate, server_check
from test_next import check, click, input_text, poll, submit, viewport

FIXTURE = os.environ.get("FIXTURE_URL", "http://127.0.0.1:3399").rstrip("/")
FIXTURE_PORT = urlsplit(FIXTURE).port or 3399
TOKEN = "access-user-1"

FRIENDS_POST_2 = "Bài bạn bè của Kiểm Thử"
FRIENDS_POST_3 = "Bài bạn bè của người gửi"
PRIOR_COMMENT = "Bình luận cũ của Kiểm Thử"


def request(path, body=None, method="POST", token=None, extra_headers=None):
    payload = None if body is None else json.dumps(body).encode()
    headers = {
        "Content-Type": "application/json",
        **({"Authorization": f"Bearer {token}"} if token else {}),
        **(extra_headers or {}),
    }
    req = urllib.request.Request(FIXTURE + path, data=payload, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=10) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as error:
        return error.code, json.load(error)


def state():
    return request("/__test/state", method="GET")[1]


async def seed_history():
    """A FRIENDS post per profile plus one comment/reaction that a block must not delete (AT-37)."""
    for token, content in (("access-user-2", FRIENDS_POST_2), ("access-user-3", FRIENDS_POST_3)):
        status, envelope = request("/api/posts", {"content": content, "privacy": "FRIENDS"}, token=token)
        assert status == 201, (status, envelope)
    status, envelope = request("/api/comments", {
        "targetType": "POST", "targetId": "post-2", "content": PRIOR_COMMENT,
    }, token="access-user-2")
    assert status == 201, (status, envelope)
    status, envelope = request("/api/reactions", {
        "targetType": "POST", "targetId": "post-2", "type": "LIKE",
    }, method="PUT", token="access-user-2")
    assert status == 200, (status, envelope)


async def login(browser, email="son@example.test"):
    await navigate(browser, "/login", "#login-email")
    await input_text(browser, "#login-email", email)
    await input_text(browser, "#login-password", "Passw0rd!test")
    await submit(browser, ".login-form")
    await poll(browser, "location.pathname === '/' && document.querySelector('.nav-item')", f"signed in as {email} through the login form", timeout=30)


async def hit(browser, selector):
    """Click only once the target holds still: the screen wrapper animates in, and a mouse
    event dispatched mid-animation lands where the control no longer is (intermittent miss)."""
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


async def stomp_send_is_rejected(content):
    """The block must stop a new message even when the composer is bypassed (AT-37)."""
    url = f"ws://127.0.0.1:{FIXTURE_PORT}/ws/websocket?token={TOKEN}"
    async with websockets.connect(url, max_size=16 * 1024 * 1024) as socket:
        await socket.send("CONNECT\naccept-version:1.2\nheart-beat:0,0\n\n\0")
        assert (await asyncio.wait_for(socket.recv(), timeout=5)).startswith("CONNECTED")
        await socket.send("SUBSCRIBE\nid:sub-0\ndestination:/user/queue/messages\n\n\0")
        await socket.send(
            "SEND\ndestination:/app/chat.send\ncontent-type:application/json\nreceipt:blocked-1\n\n"
            + json.dumps({"conversationId": "conversation-1", "content": content}) + "\0")
        frame = await asyncio.wait_for(socket.recv(), timeout=5)
    assert frame.startswith("ERROR"), frame
    assert "chặn" in frame, frame


async def run(browser):
    await seed_history()
    await login(browser)

    # --- AC1 / AT-08: two-way friendship is not a one-way follow -----------------
    await navigate(browser, "/profile/user-3", ".profile-heading")
    await poll(browser, '''document.querySelector('.relationship-badge')?.textContent === 'Đang chờ xác nhận' ''', "an incoming request reads as pending, not as friendship")
    await check(browser, f'''!document.body.textContent.includes({json.dumps(FRIENDS_POST_3)})''', "a pending request does not unlock the FRIENDS post")
    await check(browser, '''!document.querySelector('.relationship-badge[data-tone="friend"]')''', "no friend badge while pending")

    await hit(browser, '[data-action="decline"]')
    await poll(browser, '''document.querySelector('.relationship-badge')?.textContent === 'Chưa kết nối' ''', "declining leaves no relationship")
    await hit(browser, '[data-action="follow"]')
    await poll(browser, '''document.querySelector('[data-action="follow"]')?.getAttribute('aria-pressed') === 'true' && document.querySelector('.relationship-badge')?.textContent === 'Đang theo dõi' ''', "following is its own state")
    await check(browser, '''document.querySelector('.relationship-badge[data-tone="follow"]') !== null && document.body.textContent.includes('Chỉ xem bài Công khai')''', "follow-only says it only sees public posts")
    await check(browser, f'''!document.body.textContent.includes({json.dumps(FRIENDS_POST_3)})''', "Follow never unlocks FRIENDS content (AT-08)")

    await hit(browser, '[data-action="friend-request"]')
    await poll(browser, '''document.querySelector('[data-action="cancel-request"]') !== null && document.querySelector('.relationship-badge')?.textContent === 'Đã gửi lời mời' ''', "a sent request offers cancel")
    await server_check(lambda state: any(r["path"] == "/api/users/user-3/friend-request" and r["method"] == "POST" and 200 <= r["status"] < 300 for r in state["requests"]), "friend request reaches the Backend")
    await hit(browser, '[data-action="cancel-request"]')
    await poll(browser, '''document.querySelector('[data-action="friend-request"]') !== null''', "cancelling restores the add-friend control")
    await server_check(lambda state: any(r["path"].startswith("/api/users/friend-requests/") and r["path"].endswith("/decline") and r["method"] == "PUT" and 200 <= r["status"] < 300 for r in state["requests"]), "cancel reuses the pending friendship row (FriendshipService.decline)")

    status, _ = request("/api/users/user-1/friend-request", method="POST", token="access-user-3")
    assert status == 200, status
    await navigate(browser, "/profile/user-3", ".profile-heading")
    await hit(browser, '[data-action="accept"]')
    await poll(browser, f'''document.querySelector('.relationship-badge[data-tone="friend"]')?.textContent === 'Bạn bè' && document.body.textContent.includes({json.dumps(FRIENDS_POST_3)})''', "accepting a request grants FRIENDS access")
    await hit(browser, '[data-action="follow"]')
    await poll(browser, "document.querySelector('[data-action=\"follow\"]').getAttribute('aria-pressed') === 'false'", "a friend can stop following without unfriending")
    await check(browser, "document.querySelector('.relationship-badge[data-tone=\"friend\"]') !== null", "the friendship survives an unfollow")
    await hit(browser, '[data-action="follow"]')

    # --- AC2: no stale FRIENDS post survives an unfriend -------------------------
    await navigate(browser, "/profile/user-2", ".profile-heading")
    await poll(browser, f'''document.body.textContent.includes({json.dumps(FRIENDS_POST_2)})''', "a friend's FRIENDS post is visible")
    await hit(browser, '[data-action="unfriend"]')
    await poll(browser, '''document.querySelector('[data-action="confirm-unfriend"]') !== null''', "unfriending asks for confirmation")
    await hit(browser, '[data-action="confirm-unfriend"]')
    await poll(browser, f'''!document.body.textContent.includes({json.dumps(FRIENDS_POST_2)})''', "the FRIENDS post leaves the DOM after unfriending")
    await server_check(lambda state: any(r["path"] == "/api/users/friends/user-2" and r["method"] == "DELETE" and 200 <= r["status"] < 300 for r in state["requests"]), "unfriend deletes the friendship on the Backend")
    assert any(post["content"] == FRIENDS_POST_2 for post in state()["posts"]), "the post still exists; the client simply may not render it"
    await navigate(browser, "/profile/user-2", ".profile-heading")
    await check(browser, f'''!document.body.textContent.includes({json.dumps(FRIENDS_POST_2)})''', "a fresh visit cannot resurrect the revoked post from cache")

    # --- AC3 / AT-37: block stops new interactions and keeps history -------------
    await hit(browser, '[data-action="block"]')
    await poll(browser, '''[...document.querySelectorAll('[role="dialog"]')].some(d => d.textContent.includes('Lịch sử trước đó vẫn được giữ lại'))''', "the block dialog states that history is preserved")
    await hit(browser, '[data-action="confirm-block"]')
    await poll(browser, '''document.querySelector('.relationship-notice')?.textContent.includes('Bạn đã chặn') && document.querySelector('[data-action="unblock"]') !== null''', "a blocked profile shows the blocked banner")
    await check(browser, '''!document.querySelector('[data-action="follow"]') && !document.querySelector('[data-action="friend-request"]') && !document.querySelector('.profile-heading a[href="/messages/user-2"]')''', "a blocked profile offers no friend, follow or message action")
    await server_check(lambda state: any(r["path"] == "/api/users/user-2/block" and r["method"] == "POST" and 200 <= r["status"] < 300 for r in state["requests"]), "block reaches the Backend")

    await navigate(browser, "/friends/blocked", '[data-action="unblock"]')
    await check(browser, "/^(?:Đã chặn|Blocked) \\(1\\)$/.test(document.querySelector('a.tab-link[href=\"/friends/blocked\"]')?.textContent?.trim() || '')", "the blocked tab counts the blocked user")
    await check(browser, "document.querySelector('[data-action=\"unblock\"][data-value=\"user-2\"]') !== null", "the blocked user is listed with an unblock action")
    await check(browser, '''!document.querySelector('[data-action="follow"]')''', "the blocked list offers no follow control")

    await navigate(browser, "/messages/user-2", '.chat-blocked')
    await check(browser, '''[...document.querySelectorAll('.message-bubble')].some(el => el.textContent.includes('Tin nhắn từ backend'))''', "prior chat history is still rendered while blocked (AT-37)")
    await check(browser, '''document.querySelector('[name="message"]').disabled && document.querySelector('[data-form="message"] button[type="submit"]').disabled''', "the blocked composer is disabled")

    # History rows survive, new interactions are refused in both directions.
    saved = state()
    assert any(comment["content"] == PRIOR_COMMENT for comment in saved["comments"]), "the prior comment record survives the block"
    assert any(reaction["targetId"] == "post-2" and reaction["userId"] == "user-2" for reaction in saved["reactions"]), "the prior reaction record survives the block"
    assert any(message["content"] == "Tin nhắn từ backend" for message in saved["messages"]), "the prior message record survives the block"
    # Live contracts on SE214-64: FollowService.follow is a ConflictException (409); comments and
    # replies are 403. The client copy must name the block in every case, never the raw English.
    follow_status, follow_body = request("/api/users/user-1/follow", method="POST", token="access-user-2")
    assert follow_status == 409 and "block exists" in follow_body["message"], (follow_status, follow_body)
    assert request("/api/comments", {"targetType": "POST", "targetId": "post-2", "content": "Cố bình luận"}, token="access-user-2")[0] == 403, "a blocked comment is refused"
    assert request("/api/users/user-1/friend-request", method="POST", token="access-user-2")[0] == 409, "a blocked friend request is refused"
    # A reply is refused for the *parent author's* block, even on a post owned by someone neutral.
    neutral_post = next(post["id"] for post in saved["posts"] if post["content"] == FRIENDS_POST_3)
    status, owner_comment = request("/api/comments", {"targetType": "POST", "targetId": neutral_post,
                                                      "content": "Bình luận của chủ tài khoản"},
                                    token=TOKEN)
    assert status == 201, (status, owner_comment)
    reply = request("/api/comments", {"targetType": "POST", "targetId": neutral_post,
                                      "parentCommentId": owner_comment["data"]["id"],
                                      "content": "Cố trả lời"}, token="access-user-2")
    assert reply[0] == 403 and "block exists" in reply[1]["message"], reply
    status, envelope = request("/api/comments?targetType=POST&targetId=post-2", method="GET", token="access-user-1")
    assert status == 200 and any(item["content"] == PRIOR_COMMENT for item in envelope["data"]["content"]), "prior comments stay readable"
    await stomp_send_is_rejected("Tin nhắn mới bị từ chối")
    assert not any(message["content"] == "Tin nhắn mới bị từ chối" for message in state()["messages"]), "the rejected message is never persisted"

    # --- responsive craft floor: no horizontal overflow, light and dark ----------
    from connected_ui_helpers import set_theme
    for width, height in ((1440, 900), (375, 812)):
        await viewport(browser, width, height)
        for route, selector in (("/friends/blocked", '[data-action="unblock"]'), ("/profile/user-2", ".profile-heading"), ("/messages/user-2", ".chat-blocked")):
            await navigate(browser, route, selector)
            await check(browser, "document.documentElement.scrollWidth <= window.innerWidth", f"no horizontal overflow {route} @{width} light")
            await set_theme(browser, "dark")
            await check(browser, "document.documentElement.scrollWidth <= window.innerWidth", f"no horizontal overflow {route} @{width} dark")
            await set_theme(browser, "light")
    await viewport(browser, 1440, 900)

    # --- Unblock recovery -------------------------------------------------------
    await navigate(browser, "/friends/blocked", '[data-action="unblock"]')
    await hit(browser, '[data-action="unblock"][data-value="user-2"]')
    await server_check(lambda state: any(r["path"] == "/api/users/user-2/block" and r["method"] == "DELETE" and 200 <= r["status"] < 300 for r in state["requests"]), "unblock reaches the Backend")
    await poll(browser, "document.querySelector('.person-list') && !document.querySelector('[data-action=\\'unblock\\'][data-value=\\'user-2\\']')", "the blocked list drops the unblocked user")
    await navigate(browser, "/profile/user-2", ".profile-heading")
    await check(browser, "document.querySelector('.relationship-notice') === null && document.querySelector('[data-action=\\'follow\\']') !== null", "an unblocked profile returns to normal")
    await navigate(browser, "/messages/user-2", '[data-form="message"]')
    await poll(browser, '!document.querySelector(\'[name="message"]\').disabled', "messaging works again after unblocking")

    # --- AC3: PUBLIC post on a PERMANENTLY_CLOSED Place keeps old comments readable and rejects new ones ---
    closed_place = {
        "id": "place-closed-1",
        "name": "Quán Cũ Đã Đóng",
        "primaryCategoryId": "cafe",
        "secondaryCategoryIds": [],
        "businessStatus": "ACTIVE",
        "recordStatus": "ACTIVE",
        "location": {"address": "101 Lê Lợi", "latitude": 10.77, "longitude": 106.66},
    }
    status, _ = request("/__test/seed-place", {"place": closed_place})
    assert status == 200, status
    status, closed_post_env = request(
        "/api/posts",
        {"postType": "SHARE", "visibility": "PUBLIC", "placeId": "place-closed-1", "content": "Bài công khai tại địa điểm sắp đóng"},
        token="access-user-2",
        extra_headers={"Idempotency-Key": "closed-place-post-1"},
    )
    assert status == 201, (status, closed_post_env)
    closed_post_id = closed_post_env["data"]["postId"]
    old_place_comment = "Bình luận trước khi đóng cửa"
    status, old_comment_env = request(
        "/api/comments",
        {"targetType": "POST", "targetId": closed_post_id, "content": old_place_comment},
        token="access-user-1",
    )
    assert status == 201, status
    old_reply = "Phản hồi trước khi đóng cửa"
    status, _ = request(
        "/api/comments",
        {"targetType": "POST", "targetId": closed_post_id, "content": old_reply, "parentCommentId": old_comment_env["data"]["id"]},
        token="access-user-1",
    )
    assert status == 201, status
    status, _ = request("/__test/seed-place", {"place": {**closed_place, "businessStatus": "PERMANENTLY_CLOSED"}})
    assert status == 200, status

    get_status, get_comments_env = request(f"/api/comments?targetType=POST&targetId={closed_post_id}", method="GET", token="access-user-1")
    assert get_status == 200 and any(c["content"] == old_place_comment for c in get_comments_env["data"]["content"]), (get_status, get_comments_env)
    post_status, post_comment_env = request(
        "/api/comments",
        {"targetType": "POST", "targetId": closed_post_id, "content": "Bình luận mới khi đã đóng"},
        token="access-user-1",
    )
    assert post_status == 409 and post_comment_env.get("code") == "PLACE_CLOSED", (post_status, post_comment_env)

    await navigate(browser, f"/post/{closed_post_id}", f"#post{closed_post_id}")
    await hit(browser, f'#post{closed_post_id} [data-testid="post-comment-trigger"]')
    await poll(browser, f'''[...document.querySelectorAll('[role="dialog"]')].some(d => d.textContent.includes({json.dumps(old_place_comment)}))''', "closed-place post opens comment dialog with historical comment")
    await check(browser, '''[...document.querySelectorAll('[role="dialog"]')].some(d => d.textContent.includes('Không thể bình luận mới'))''', "closed-place comment dialog shows read-only notice")
    await check(browser, '''!document.querySelector('[role="dialog"] .comment-input-wrap') && ![...document.querySelectorAll('[role="dialog"] .comment-reply-btn')].some(el => el.textContent?.includes('Reply'))''', "closed-place comment dialog hides input and Reply buttons")
    await hit(browser, '[role="dialog"] [data-testid="comment-show-replies"]')
    await poll(browser, f'''[...document.querySelectorAll('[role="dialog"]')].some(d => d.textContent.includes({json.dumps(old_reply)}))''', "read-only viewer can open a reply branch")
    await check(browser, '''!document.querySelector('[role="dialog"] .comment-input-wrap')''', "reply branch stays read-only without a send box")

    # --- AC2: Server-side unfriend (A unfriends B) in the same SPA session ---
    status, _ = request("/__test/reset")
    assert status == 200, status
    a_public = "Bài công khai của A"
    a_friends = "Bài bạn bè bí mật của A"
    for privacy, content in (("PUBLIC", a_public), ("FRIENDS", a_friends)):
        status, env = request("/api/posts", {"content": content, "privacy": privacy}, token="access-user-1")
        assert status == 201, (status, env)

    await browser.evaluate("sessionStorage.clear()")
    await login(browser, "friend@example.test")
    spa_doc = await browser.evaluate("performance.timeOrigin")
    await hit(browser, '.nav-item[href="/friends"]')
    await poll(browser, '''location.pathname === '/friends' && document.querySelector('a[href="/profile/user-1"]') !== null''', "SPA navigation to /friends shows A in friend list")
    await hit(browser, 'a.text-link[href="/profile/user-1"]')
    await poll(browser, f'''location.pathname === '/profile/user-1' && document.body.textContent.includes({json.dumps(a_friends)}) && document.body.textContent.includes({json.dumps(a_public)})''', "B sees A's FRIENDS and PUBLIC posts while friends")
    assert await browser.evaluate("performance.timeOrigin") == spa_doc, "expected SPA navigation without full reload"

    # A unfriends B on the server (B never clicked unfriend).
    status, _ = request("/api/users/friends/user-2", method="DELETE", token="access-user-1")
    assert status == 200, status

    # B navigates away and re-opens /profile/user-1 in the same SPA session while author posts fetch fails.
    await hit(browser, '.nav-item[href="/friends"]')
    await poll(browser, '''location.pathname === '/friends' && document.querySelector('a.text-link[href="/profile/user-1"]') !== null''', "SPA navigation back to /friends")
    status, _ = request("/__test/fail-next", {"path": "/api/posts/author/user-1", "method": "GET", "status": 500, "message": "Lỗi tải bài viết"})
    assert status == 200, status

    await hit(browser, 'a.text-link[href="/profile/user-1"]')
    await poll(browser, '''location.pathname === '/profile/user-1' && document.querySelector('[data-action="retry-profile"]') !== null''', "failed revisit shows retry button instead of stale posts")
    assert await browser.evaluate("performance.timeOrigin") == spa_doc, "revisit happened in the same SPA session"
    await check(browser, f'''!document.body.textContent.includes({json.dumps(a_friends)}) && !document.body.textContent.includes({json.dumps(a_public)})''', "stale cached posts do not appear when author fetch fails")

    # Retry succeeds: only A's PUBLIC post appears and A's FRIENDS post stays gone.
    await hit(browser, '[data-action="retry-profile"]')
    await poll(browser, f'''document.body.textContent.includes({json.dumps(a_public)})''', "retry loads A's PUBLIC post")
    await check(browser, f'''!document.body.textContent.includes({json.dumps(a_friends)})''', "A's FRIENDS post is gone after server-side unfriend")
    await poll(
        browser,
        '''document.querySelector('[data-action="friend-request"]') !== null && !document.querySelector('[data-action="unfriend"]') && document.querySelector('.relationship-badge')?.textContent !== 'Bạn bè' ''',
        "server-side unfriend updates controls to Kết bạn and clears Bạn bè badge",
    )
    await check(
        browser,
        '''document.querySelector('.relationship-badge')?.textContent === 'Đang theo dõi' ''',
        "one-way follow stays visible as Đang theo dõi after server-side unfriend",
    )
    assert await browser.evaluate("performance.timeOrigin") == spa_doc, "retry stayed in the same SPA session"
    print("PASS SE214-38 friend vs follow, backend-authoritative profile posts and AT-37 block", flush=True)
