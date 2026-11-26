"""PB-28 browser integration regressions covering AC1-AC4 against the local HTTP fixture."""
import json
import urllib.error
import urllib.request

from test_connected_posts import FIXTURE, control
from test_connected_screens import navigate, server_check
from test_next import BASE_URL, click, escape, input_text, poll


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
    with urllib.request.urlopen(request, timeout=10) as response:
        return json.load(response)


async def login_as(browser, email):
    await navigate(browser, "/login", "#login-email")
    await input_text(browser, "#login-email", email)
    await input_text(browser, "#login-password", "Passw0rd!test")
    await click(browser, ".login-submit")
    await poll(browser, "location.pathname === '/' && document.querySelector('.nav-item')", "signed in as " + email, timeout=30)


async def sign_out(browser):
    await click(browser, '[aria-label="Sign out"]')
    await poll(browser, "location.pathname === '/login' && document.querySelector('#login-email')", "signed out", timeout=20)


async def run(browser):
    user1_token = api_call("/api/auth/login", "POST", {"email": "son@example.test", "password": "Passw0rd!test"})["data"]["accessToken"]
    user2_token = api_call("/api/auth/login", "POST", {"email": "friend@example.test", "password": "Passw0rd!test"})["data"]["accessToken"]
    user3_token = api_call("/api/auth/login", "POST", {"email": "stranger@example.test", "password": "Passw0rd!test"})["data"]["accessToken"]

    # Seed user-3's place-linked SHARE PUBLIC and SHARE FRIENDS posts at place-test.
    share_public = api_call(
        "/api/posts",
        "POST",
        {"postType": "SHARE", "placeId": "place-test", "visibility": "PUBLIC", "content": "PB28 SHARE PUBLIC cua user-3"},
        token=user3_token,
        headers={"Idempotency-Key": "pb28-user3-public"},
    )["data"]
    share_friends = api_call(
        "/api/posts",
        "POST",
        {"postType": "SHARE", "placeId": "place-test", "visibility": "FRIENDS", "content": "PB28 SHARE FRIENDS cua user-3"},
        token=user3_token,
        headers={"Idempotency-Key": "pb28-user3-friends"},
    )["data"]

    # Seed historical interactions from user-2 on user-1's post-2 BEFORE Block (AC3).
    api_call(
        "/api/comments",
        "POST",
        {"targetType": "POST", "targetId": "post-2", "targetOwnerId": "user-1", "content": "Binh luan lich su truoc block"},
        token=user2_token,
    )
    api_call(
        "/api/reactions",
        "PUT",
        {"targetType": "POST", "targetId": "post-2", "type": "LIKE"},
        token=user2_token,
    )

    # ---- AC1: PENDING & DECLINED do not grant Friend status or open SHARE FRIENDS ----
    await login_as(browser, "son@example.test")
    await navigate(browser, "/profile/user-3", ".profile-summary")
    await poll(
        browser,
        "document.querySelector('.profile-summary')?.dataset.relationshipStatus === 'PENDING_RECEIVED'",
        "pending incoming friend request is shown on profile",
    )
    await poll(
        browser,
        "[...document.querySelectorAll('#profilePosts [data-post-text]')].some(el => el.textContent.includes('PB28 SHARE PUBLIC cua user-3'))",
        "PUBLIC share is visible while friend request is pending",
    )
    assert not await browser.evaluate(
        "[...document.querySelectorAll('#profilePosts [data-post-text]')].some(el => el.textContent.includes('PB28 SHARE FRIENDS cua user-3'))"
    ), "pending friend request must not expose SHARE FRIENDS"

    # Decline incoming request -> status becomes NONE, SHARE FRIENDS stays hidden.
    await click(browser, '[data-action="decline"][data-value="user-3"]')
    await poll(
        browser,
        "document.querySelector('.profile-summary')?.dataset.relationshipStatus === 'NONE'",
        "declining request resets status to NONE",
    )
    assert not await browser.evaluate(
        "[...document.querySelectorAll('#profilePosts [data-post-text]')].some(el => el.textContent.includes('PB28 SHARE FRIENDS cua user-3'))"
    ), "declined friend request must not expose SHARE FRIENDS"

    # Send outgoing request -> PENDING_SENT, still not Friend, then cancel back to NONE.
    await click(browser, '[data-action="add-friend"][data-value="user-3"]')
    await poll(
        browser,
        "document.querySelector('.profile-summary')?.dataset.relationshipStatus === 'PENDING_SENT' && Boolean(document.querySelector('[data-action=\"cancel-request\"][data-value=\"user-3\"]'))",
        "outgoing friend request reflects PENDING_SENT with cancel action",
    )
    await click(browser, '[data-action="cancel-request"][data-value="user-3"]')
    await poll(
        browser,
        "document.querySelector('.profile-summary')?.dataset.relationshipStatus === 'NONE'",
        "cancelling outgoing request returns to NONE",
    )
    print("PASS PB-28 AC1 (pending/decline/cancel never grant Friend or SHARE FRIENDS)", flush=True)

    # ---- AC2: Follow is NOT Friend ----
    await click(browser, '[data-action="follow"][data-value="user-3"]')
    await poll(
        browser,
        "document.querySelector('[data-action=\"follow\"][data-value=\"user-3\"]')?.getAttribute('aria-pressed') === 'true' && document.querySelector('.profile-summary')?.dataset.relationshipStatus === 'FOLLOWING'",
        "Follow shows Following without granting Friend status",
    )
    await poll(
        browser,
        "[...document.querySelectorAll('#profilePosts [data-post-text]')].some(el => el.textContent.includes('PB28 SHARE PUBLIC cua user-3'))",
        "follower reads PUBLIC share on profile",
    )
    assert not await browser.evaluate(
        "[...document.querySelectorAll('#profilePosts [data-post-text]')].some(el => el.textContent.includes('PB28 SHARE FRIENDS cua user-3'))"
    ), "Follow alone must never expose SHARE FRIENDS on profile"
    try:
        api_call(f"/api/posts/{share_friends['postId']}", "GET", token=user1_token)
        raise AssertionError("Follow alone must not allow direct read of SHARE FRIENDS")
    except urllib.error.HTTPError as error:
        assert error.code == 404, error.code

    # Check Feed: Recents shows user-3 PUBLIC only; Friends filter excludes followed non-friend user-3.
    await navigate(browser, "/", "#feedStream")
    await poll(
        browser,
        "[...document.querySelectorAll('[data-post-text]')].some(el => el.textContent.includes('PB28 SHARE PUBLIC cua user-3'))",
        "feed shows PUBLIC post from followed account",
    )
    assert not await browser.evaluate(
        "[...document.querySelectorAll('[data-post-text]')].some(el => el.textContent.includes('PB28 SHARE FRIENDS cua user-3'))"
    ), "feed must not expose SHARE FRIENDS to a follower"
    await click(browser, '.filter-tab[data-filter="friends"]')
    await poll(
        browser,
        "document.querySelector('[data-filter=\"friends\"]').classList.contains('active') && ![...document.querySelectorAll('[data-post-text]')].some(el => el.textContent.includes('PB28 SHARE PUBLIC cua user-3'))",
        "Friends feed filter excludes followed non-friends",
    )
    print("PASS PB-28 AC2 (Follow reads PUBLIC, never SHARE FRIENDS)", flush=True)

    # ---- AC4: Unfollow and reload Feed/Profile/Place -> SHARE FRIENDS stays unreadable ----
    await navigate(browser, "/profile/user-3", '[data-action="follow"][data-value="user-3"]')
    await click(browser, '[data-action="follow"][data-value="user-3"]')
    await poll(
        browser,
        "document.querySelector('[data-action=\"follow\"][data-value=\"user-3\"]')?.getAttribute('aria-pressed') === 'false'",
        "unfollow clears Following state",
    )
    await navigate(browser, "/profile/user-3", ".profile-summary")
    await poll(
        browser,
        "[...document.querySelectorAll('#profilePosts [data-post-text]')].some(el => el.textContent.includes('PB28 SHARE PUBLIC cua user-3'))",
        "after unfollow reload, PUBLIC remains readable on profile",
    )
    assert not await browser.evaluate(
        "[...document.querySelectorAll('#profilePosts [data-post-text]')].some(el => el.textContent.includes('PB28 SHARE FRIENDS cua user-3'))"
    ), "after unfollow, SHARE FRIENDS remains hidden on profile"
    place_shares = api_call("/api/places/place-test/posts?postType=SHARE", "GET", token=user1_token)["data"]["content"]
    assert any(item["postId"] == share_public["postId"] for item in place_shares), "Place keeps PUBLIC share readable"
    assert not any(item["postId"] == share_friends["postId"] for item in place_shares), "Place hides SHARE FRIENDS after unfollow"
    print("PASS PB-28 AC4 (unfollow reload across Feed/Profile/Place never opens SHARE FRIENDS)", flush=True)

    # ---- AC1 (Accepted): Accept opens two-way Friend and unlocks SHARE FRIENDS ----
    await click(browser, '[data-action="add-friend"][data-value="user-3"]')
    await poll(browser, "document.querySelector('.profile-summary')?.dataset.relationshipStatus === 'PENDING_SENT'", "re-sent friend request")
    await sign_out(browser)

    await login_as(browser, "stranger@example.test")
    await navigate(browser, "/friends/requests", '[data-action="accept"][data-value="user-1"]')
    await click(browser, '[data-action="accept"][data-value="user-1"]')
    await server_check(
        lambda state: any(
            f["status"] == "ACCEPTED" and {f["requesterId"], f["addresseeId"]} == {"user-1", "user-3"}
            for f in state["friendships"]
        ),
        "user-3 accepts user-1 creating bidirectional friendship",
    )
    await sign_out(browser)

    await login_as(browser, "son@example.test")
    await navigate(browser, "/profile/user-3", ".profile-summary")
    await poll(
        browser,
        "document.querySelector('.profile-summary')?.dataset.relationshipStatus === 'FRIENDS' && [...document.querySelectorAll('#profilePosts [data-post-text]')].some(el => el.textContent.includes('PB28 SHARE FRIENDS cua user-3'))",
        "accepted Friend now unlocks SHARE FRIENDS",
    )
    print("PASS PB-28 AC1 (accepted friendship unlocks SHARE FRIENDS)", flush=True)

    # ---- AC3: Block removes Friend & both-way Follow, blocks Follow in both directions, preserves historical Comment/Reaction ----
    await navigate(browser, "/profile/user-2", ".profile-summary")
    await poll(
        browser,
        "document.querySelector('.profile-summary')?.dataset.relationshipStatus === 'FRIENDS' && document.querySelector('[data-action=\"follow\"][data-value=\"user-2\"]')?.getAttribute('aria-pressed') === 'true'",
        "user-2 starts as accepted friend with active follow",
    )
    await click(browser, '[data-action="block"][data-value="user-2"]')
    await poll(
        browser,
        "document.querySelector('.profile-summary')?.dataset.relationshipStatus === 'BLOCKED' && document.querySelector('[data-action=\"follow\"][data-value=\"user-2\"]')?.disabled === true && Boolean(document.querySelector('[data-action=\"unblock\"][data-value=\"user-2\"]'))",
        "blocking clears friend/follow UI and disables Follow button",
    )

    state = control("/__test/state")
    assert not any({f["requesterId"], f["addresseeId"]} == {"user-1", "user-2"} for f in state["friendships"]), "block must remove friendship"
    assert not any({f["followerId"], f["followeeId"]} == {"user-1", "user-2"} for f in state["follows"]), "block must remove follows in both directions"
    assert any(c["content"] == "Binh luan lich su truoc block" and not c["deleted"] for c in state["comments"]), "AC3: historical comment must survive block"
    assert any(r["targetId"] == "post-2" and r["userId"] == "user-2" for r in state["reactions"]), "AC3: historical reaction must survive block"

    # Follow fails with 409 in both directions while blocked.
    for target_id, tok in [("user-2", user1_token), ("user-1", user2_token)]:
        try:
            api_call(f"/api/users/{target_id}/follow", "POST", token=tok)
            raise AssertionError("Follow across a block must return 409")
        except urllib.error.HTTPError as error:
            assert error.code == 409, error.code

    # Verify historical comment & reaction remain visible on post-2.
    await navigate(browser, "/post/post-2", "#postpost-2")
    await poll(browser, "Number(document.querySelector('#postpost-2 [data-testid=post-react]')?.dataset.likes) >= 1", "historical reaction count remains after block")
    await click(browser, '#postpost-2 [data-testid="post-comment-trigger"]')
    await poll(
        browser,
        "[...document.querySelectorAll('.comment-text')].some(el => el.textContent.includes('Binh luan lich su truoc block'))",
        "historical comment remains visible after block",
    )
    await escape(browser)

    # Blocked tab lists user-2 with Unblock control and no Follow action.
    await navigate(browser, "/friends/blocked", '[data-action="unblock"][data-value="user-2"]')
    assert not await browser.evaluate("Boolean(document.querySelector('[data-action=\"follow\"][data-value=\"user-2\"]'))"), "blocked tab must not show Follow"

    # Switch to blocked account user-2: viewing user-1's profile blocks access/Follow and hides user-1's posts
    # (supports both PB-28 disabled-Follow state and PB-63 AC5 403 profile-blocked screen).
    author_posts_while_blocked = api_call("/api/posts/author/user-1", "GET", token=user2_token)["data"]["content"]
    assert author_posts_while_blocked == [], f"blocker posts must be empty for blocked viewer: {author_posts_while_blocked}"
    await sign_out(browser)
    await login_as(browser, "friend@example.test")
    await navigate(browser, "/profile/user-1", '.profile-summary, [data-testid="profile-blocked"]')
    await poll(
        browser,
        """(() => {
            if (document.querySelector('[data-testid="profile-blocked"]')) {
                return !document.querySelector('[data-action="follow"][data-value="user-1"]')
                    && !document.querySelector('#profilePosts [data-post-text]');
            }
            return document.querySelector('.profile-summary')?.dataset.relationshipStatus === 'BLOCKED'
                && document.querySelector('[data-action="follow"][data-value="user-1"]')?.disabled === true
                && Boolean(document.querySelector('[data-blocked-notice]'));
        })()""",
        "blocked user cannot follow or see blocker posts on blocker profile",
    )
    assert not await browser.evaluate("Boolean(document.querySelector('#profilePosts [data-post-text]'))"), "blocker posts are hidden from blocked viewer"
    print("PASS PB-28 AC3 (block clears friend + both-way follow, blocks Follow both ways, preserves historical interactions)", flush=True)
