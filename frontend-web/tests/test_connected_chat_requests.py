"""PB-35: message request inbox, Accept/Decline and refused sends, with two real browser profiles.

user-1 (son) receives requests; user-3 (stranger, not a friend) sends them. Both log in through the
UI and talk to the fixture over HTTP and STOMP; no session seeding and no live Java claim.
"""
import asyncio
import json

from run_connected import chrome, control
from test_connected_profile import api_call
from test_connected_screens import navigate, server_check
from test_next import check, click, input_text, poll, submit

FORM = '[data-form="message"]'
INPUT = FORM + ' [name="message"]'
REQUEST_ITEM = '[data-testid="chat-request"]'
SEND_REQUEST = '[data-action="send-chat-request"]'


async def login(browser, email):
    await navigate(browser, "/login", "#login-email")
    await click(browser, '[aria-label="Hiện mật khẩu"]')
    await check(browser, 'document.querySelector("#login-password").type === "text"', "login is hydrated: " + email)
    await input_text(browser, "#login-email", email)
    await input_text(browser, "#login-password", "Passw0rd!test")
    await submit(browser, ".login-form")
    await poll(browser, "location.pathname === '/' && document.querySelector('.nav-item')", "login " + email, timeout=30)


def bubbles(text, outgoing=None):
    selector = ".chat-history .message-bubble" + (".outgoing" if outgoing is True else ":not(.outgoing)" if outgoing is False else "")
    return f'[...document.querySelectorAll({json.dumps(selector)})].filter(el => el.querySelector("p")?.textContent === {json.dumps(text)}).length'


def pending(state, sender, recipient):
    return [r for r in state["chatRequests"] if r["senderId"] == sender and r["recipientId"] == recipient and r["status"] == "PENDING"]


async def run(browser):
    async with chrome() as stranger:
        await login(browser, "son@example.test")
        await login(stranger, "stranger@example.test")
        subscribed = await server_check(lambda state: all(any(e.get("actor") == actor and e.get("command") == "SUBSCRIBE" and e.get("destination") == "/user/queue/chat-requests" for e in state["wsEvents"]) for actor in ("user-1", "user-3")), "both accounts subscribe to chat request updates")
        subscriptions_before_navigation = {
            actor: sum(e.get("actor") == actor and e.get("command") == "SUBSCRIBE"
                       and e.get("destination") == "/user/queue/chat-requests" for e in subscribed["wsEvents"])
            for actor in ("user-1", "user-3")
        }

        # AC2 (sender side): without an accepted request the DM flow is not open.
        await navigate(stranger, "/messages/user-1", '[data-testid="chat-access"][data-access="request"]')
        await check(stranger, f'document.querySelector({json.dumps(INPUT)}).disabled && document.querySelector({json.dumps(FORM)}).dataset.locked === "true"', "composer is locked before a request is accepted")
        status, body = api_call("/api/chat/conversations", method="POST", body={"participantIds": ["user-1"]}, token="access-user-3")
        assert status == 403 and body.get("code") == "CHAT_REQUEST_REQUIRED", (status, body)

        await navigate(browser, "/messages", '[data-testid="chat-requests"]')
        # navigate performs a full document load; subscriptions from login are now stale.
        await server_check(lambda state: all(
            sum(e.get("actor") == actor and e.get("command") == "SUBSCRIBE"
                and e.get("destination") == "/user/queue/chat-requests" for e in state["wsEvents"])
            > subscriptions_before_navigation[actor] for actor in ("user-1", "user-3")),
            "both navigated pages have fresh chat request subscriptions")
        await click(stranger, SEND_REQUEST)
        await check(stranger, 'Boolean(document.querySelector(\'[data-testid="chat-request-pending"]\'))', "sender sees the request as pending")
        await check(stranger, 'Boolean(document.querySelector(\'[data-testid="chat-request-sent"][data-status="PENDING"]\'))', "sent request is listed separately")
        await server_check(lambda state: len(pending(state, "user-3", "user-1")) == 1, "one PENDING request stored")

        # AC1: the request arrives live, with the sender, time and PENDING status, outside the conversations.
        await check(browser, f'document.querySelectorAll({json.dumps(REQUEST_ITEM)}).length === 1', "request appears in the inbox without reload", timeout=15)
        await check(browser, f'(el => el.dataset.status === "PENDING" && el.textContent.includes("Người gửi lời mời") && el.textContent.includes("Pending"))(document.querySelector({json.dumps(REQUEST_ITEM)}))', "inbox shows sender name and PENDING status")
        await check(browser, '![...document.querySelectorAll(".conversation-list > a.conversation")].some(a => a.getAttribute("href") === "/messages/user-3")', "a pending request is not mixed into conversations")

        # AC2/AC3 (recipient side): opening the request shows no composer; Decline opens nothing.
        await click(browser, REQUEST_ITEM)
        await poll(browser, 'location.pathname.startsWith("/messages/requests/") && document.querySelector(\'[data-testid="chat-request-panel"]\')', "request detail opens", timeout=15)
        await check(browser, f'document.querySelector(\'[data-testid="chat-request-status"]\').textContent === "Pending" && !document.querySelector({json.dumps(FORM)})', "request detail has status and no composer")
        await click(browser, '[data-action="reject-chat-request"]')
        await poll(browser, f'location.pathname === "/messages" && !document.querySelector({json.dumps(REQUEST_ITEM)})', "declined request leaves the inbox", timeout=15)
        state = await server_check(lambda state: any(r["senderId"] == "user-3" and r["status"] == "REJECTED" for r in state["chatRequests"]), "request stored as REJECTED")
        assert not any(set(c["participantIds"]) == {"user-1", "user-3"} for c in state["conversations"]), "Decline must not create a conversation"
        status, body = api_call("/api/chat/conversations", method="POST", body={"participantIds": ["user-1"]}, token="access-user-3")
        assert status == 403 and body.get("code") == "CHAT_REQUEST_REQUIRED", "Decline must keep DMs closed"

        # The sender is not told about the rejection; a reload syncs from the server and allows a new request.
        await stranger.send("Page.reload")
        await poll(stranger, f'document.querySelector({json.dumps(SEND_REQUEST)}) !== null', "sender can ask again after reload", timeout=30)
        await click(stranger, SEND_REQUEST)
        await server_check(lambda state: len(pending(state, "user-3", "user-1")) == 1, "a new PENDING request stored")

        # AC3: Accept opens the conversation for both sides.
        await check(browser, f'document.querySelectorAll({json.dumps(REQUEST_ITEM)}).length === 1', "second request arrives live", timeout=15)
        await click(browser, REQUEST_ITEM)
        await poll(browser, 'Boolean(document.querySelector(\'[data-action="accept-chat-request"]\'))', "accept button ready", timeout=15)
        await click(browser, '[data-action="accept-chat-request"]')
        await poll(browser, f'location.pathname === "/messages/user-3" && document.querySelector({json.dumps(INPUT)}) && !document.querySelector({json.dumps(INPUT)}).disabled', "accept opens the conversation", timeout=15)
        await check(browser, '[...document.querySelectorAll(".conversation-list > a.conversation")].some(a => a.getAttribute("href") === "/messages/user-3")', "accepted conversation is listed")
        await check(browser, f'!document.querySelector({json.dumps(REQUEST_ITEM)})', "accepted request leaves the inbox")
        await check(stranger, f'!document.querySelector({json.dumps(FORM)}).dataset.locked && !document.querySelector({json.dumps(INPUT)}).disabled', "sender composer unlocks live after accept", timeout=15)

        hello = "Chào bạn, cảm ơn đã chấp nhận"
        await input_text(stranger, INPUT, hello)
        await click(stranger, FORM + ' button[type="submit"]')
        await check(stranger, bubbles(hello, True) + " === 1", "sender sees the delivered message")
        await check(browser, bubbles(hello, False) + " === 1", "recipient gets the message live")
        await check(stranger, f'document.querySelector({json.dumps(INPUT)}).value === ""', "draft clears after delivery")

        # AC4: a Block made after the page opened; the WebSocket refuses and the UI does not claim delivery.
        status, _ = api_call("/api/users/user-3/block", method="POST", token="access-user-1")
        assert status == 200, status
        connections = sum(e.get("event") == "connected" and e.get("actor") == "user-3" and e.get("endpoint") == "/ws/websocket" for e in control("/__test/state")["wsEvents"])
        refused = "Tin này phải bị từ chối"
        await input_text(stranger, INPUT, refused)
        await click(stranger, FORM + ' button[type="submit"]')
        await server_check(lambda state: any(e.get("event") == "refused" and e.get("actor") == "user-3" and e.get("code") == "BLOCKED" for e in state["wsEvents"]), "backend refuses the STOMP message")
        await check(stranger, f'document.querySelector({json.dumps(INPUT)}).value === {json.dumps(refused)}', "draft is kept after refusal", timeout=15)
        await check(stranger, '[...document.querySelectorAll("[role=alert]")].some(el => el.textContent.includes("chặn"))', "refusal reason is shown")
        await check(stranger, 'document.querySelector(\'[data-testid="chat-access"]\')?.dataset.access === "blocked"', "UI syncs to the blocked state")
        await asyncio.sleep(.25)
        await check(stranger, bubbles(refused) + " === 0", "refused message is not shown as sent")
        await check(browser, bubbles(refused) + " === 0", "recipient never sees the refused message")
        state = control("/__test/state")
        assert not any(m["content"] == refused for m in state["messages"]), "Refused message must not be stored"
        assert sum(e.get("event") == "connected" and e.get("actor") == "user-3" and e.get("endpoint") == "/ws/websocket" for e in state["wsEvents"]) == connections, "refusal does not drop the connection"
