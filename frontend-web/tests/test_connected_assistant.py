"""Exercise authenticated assistant streaming and layout in the connected fixture."""

from test_connected_screens import control, navigate
from test_next import check, click, input_text, poll, submit


PAGE = 'section[aria-labelledby="assistant-title"]'
PROMPT = "Quán nào yên tĩnh học nhóm gần Thủ Đức?"


async def run(browser):
    await navigate(browser, "/login", "#login-email")
    await input_text(browser, "#login-email", "son@example.test")
    await input_text(browser, "#login-password", "Passw0rd!test")
    await submit(browser, ".login-form")
    await poll(browser, 'location.pathname === "/" && document.querySelector(".nav-item") !== null', "signed in", timeout=30)
    await check(browser, 'document.querySelector(\'#navMenu a[href="/assistant"]\') !== null', "assistant link visible in primary nav (#231)")
    await navigate(browser, "/assistant", "#assistant-title")
    await check(browser, f'document.querySelectorAll(\'{PAGE} ul button\').length === 2', "two starter prompts")

    endpoint = "/api/chatbot/messages"
    control("/__test/fail-next", {"path": endpoint, "method": "POST", "status": 429})
    await click(browser, f"{PAGE} ul button")
    await poll(browser, f'document.querySelector(\'{PAGE} [role="alert"]\')?.textContent.includes("Bạn gửi hơi nhanh")', "rate limit shown")
    await click(browser, f"{PAGE} article button")
    await poll(browser, f'document.querySelector(\'{PAGE} [role="status"]\')?.textContent.includes("Đang tìm quán")', "live tool status")
    await poll(browser, f'document.querySelector(\'{PAGE} [aria-live] strong\')?.textContent === "Gợi ý"', "rendered answer delta")
    await poll(browser, f'document.querySelector(\'{PAGE} [aria-live] a[href="/places/assistant-cafe-a"]\')', "grounded answer link")
    await check(browser, f'document.querySelectorAll(\'{PAGE} article ul a\').length === 2', "place events are deduplicated")
    await check(browser, f'document.querySelector(\'{PAGE} table\').textContent.includes("Không gian yên tĩnh")', "official comparison row")

    for width in (1280, 375):
        await browser.send("Emulation.setDeviceMetricsOverride", {
            "width": width, "height": 900, "deviceScaleFactor": 1, "mobile": width == 375,
        })
        await check(browser, f"window.innerWidth === {width} && document.documentElement.scrollWidth <= {width}", f"page fits at {width}px")
    await check(browser, f'''(() => {{
      const region = document.querySelector('{PAGE} [role="region"]');
      return region.tabIndex === 0 && region.scrollWidth > region.clientWidth;
    }})()''', "mobile comparison scrolls in its own keyboard-accessible region")

    await input_text(browser, f"{PAGE} textarea", "Còn quán nào khác?")
    await browser.send("Input.dispatchKeyEvent", {"type": "keyDown", "key": "Enter", "code": "Enter", "windowsVirtualKeyCode": 13})
    await browser.send("Input.dispatchKeyEvent", {"type": "keyUp", "key": "Enter", "code": "Enter"})
    await poll(browser, f'document.querySelector(\'{PAGE} [role="status"]\')?.textContent.includes("Đang tìm quán")', "Enter sent a follow-up")
    await click(browser, f'{PAGE} form button[type="button"]')
    await poll(browser, f'document.querySelector(\'{PAGE} li:last-child [role="status"]\')?.textContent === "Đã dừng trả lời."', "stopped stream")

    calls = [row for row in control("/__test/state")["requests"] if row["path"] == endpoint]
    assert [row["status"] for row in calls] == [429, 200, 200]
    assert calls[1]["actor"] == calls[2]["actor"] == "user-1"
    assert calls[2]["body"]["history"] == [
        {"role": "user", "text": PROMPT},
        {"role": "assistant", "text": "**Gợi ý** [Cà phê Thư Viện](/places/assistant-cafe-a)."},
    ]

    await navigate(browser, "/assistant", f"{PAGE} table")
    await check(browser, f'document.querySelector(\'{PAGE} table\').textContent.includes("Góc Sách")', "comparison restored from session history")
    await click(browser, f"{PAGE} header button")
    await poll(browser, f'document.querySelectorAll(\'{PAGE} ul button\').length === 2 && !document.querySelector(\'{PAGE} ol\')', "new conversation clears history")
