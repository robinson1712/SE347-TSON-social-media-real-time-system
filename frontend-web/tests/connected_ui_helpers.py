"""Shared UI navigation helpers for connected E2E tests after Noir Champagne / 64px Dock redesign.

Language, theme, and sign-out controls now live in /settings (instead of duplicating them
on the left navigation dock), and the 't' keyboard shortcut toggles theme on any route.
"""
import asyncio
import json
import re
from test_next import BASE_URL, click, poll


async def _goto_settings_spa(browser):
    """Prefer client-side SPA navigation to /settings so in-memory window spies survive."""
    on_settings = await browser.evaluate('location.pathname === "/settings"')
    if on_settings:
        return
    clicked_spa = await browser.evaluate("""(() => {
      const link = document.querySelector('#navMenu a[href="/settings"], [data-testid="account-menu"] a[href="/settings"]');
      if (link) { link.click(); return true; }
      return false;
    })()""")
    if not clicked_spa:
        opened_menu = await browser.evaluate("""(() => {
          const trigger = document.querySelector('[data-testid="account-menu-trigger"]');
          if (trigger) { trigger.click(); return true; }
          return false;
        })()""")
        if opened_menu:
            await poll(browser, 'Boolean(document.querySelector(\'[data-testid="account-menu"] a[href="/settings"]\'))', "open account menu for /settings", timeout=5)
            await click(browser, '[data-testid="account-menu"] a[href="/settings"]')
        else:
            await browser.send("Page.navigate", {"url": BASE_URL + "/settings"})
    await poll(browser, 'document.querySelector(\'[data-form="settings"]\') !== null', "open /settings", timeout=15)


async def switch_locale(browser, target_lang):
    """Switch interface locale ('vi' or 'en') via /settings and return to the original route."""
    current_lang = await browser.evaluate('document.documentElement.lang || "vi"')
    if current_lang == target_lang:
        return
    origin = await browser.evaluate('location.pathname + location.search')
    await _goto_settings_spa(browser)
    label_text = "English" if target_lang == "en" else "Tiếng Việt"
    await browser.evaluate(f"""(() => {{
      const items = Array.from(document.querySelectorAll('.ant-segmented-item'));
      const match = items.find(el => (el.textContent || '').trim() === {json.dumps(label_text)});
      if (match) {{ match.click(); return; }}
      const sel = document.querySelector('select[name="locale"]');
      if (sel) {{
        sel.value = {json.dumps(target_lang)};
        sel.dispatchEvent(new Event('change', {{ bubbles: false }}));
      }}
    }})()""")
    await poll(
        browser,
        f'document.documentElement.lang === {json.dumps(target_lang)} && localStorage.getItem("vibesocial.locale") === {json.dumps(target_lang)}',
        f"locale switched to {target_lang}",
        timeout=15,
    )
    if not origin.startswith("/settings"):
        await browser.send("Page.navigate", {"url": BASE_URL + origin})
        await poll(browser, 'document.querySelector("#mainContent") !== null', f"return to {origin} after locale switch", timeout=15)


async def set_theme(browser, target_theme):
    """Ensure document theme ('dark' or 'light') using the built-in 't' shortcut."""
    current = await browser.evaluate('document.documentElement.getAttribute("data-theme") || (document.documentElement.classList.contains("dark") ? "dark" : "light")')
    if current == target_theme:
        return
    await browser.evaluate("""(() => {
      if (document.activeElement && document.activeElement !== document.body && typeof document.activeElement.blur === 'function') {
        document.activeElement.blur();
      }
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 't', bubbles: true }));
    })()""")
    await poll(
        browser,
        f'(document.documentElement.getAttribute("data-theme") || (document.documentElement.classList.contains("dark") ? "dark" : "light")) === {json.dumps(target_theme)}',
        f"theme switched to {target_theme}",
        timeout=10,
    )


async def sign_out_via_settings(browser):
    """Navigate to /settings via SPA link (preserving window spies) and click Sign Out."""
    has_btn = await browser.evaluate('Boolean(document.querySelector(\'[data-action="sign-out"]\'))')
    if not has_btn:
        await _goto_settings_spa(browser)
        await poll(browser, 'Boolean(document.querySelector(\'[data-action="sign-out"]\'))', "sign-out button visible on /settings", timeout=15)
    await click(browser, '[data-action="sign-out"]')
    await poll(
        browser,
        "!sessionStorage.getItem('vibesocial.session.v1') && (location.pathname === '/login' || document.querySelector('#login-email') !== null || document.querySelector('a[href=\"/login\"]') !== null)",
        "signed out to /login",
        timeout=20,
    )


# Service names, internal status names and raw server text must never reach a user.
FORBIDDEN_ERROR_TEXT = r"backend|[a-z]+-service|http|accepted|pending|exception|sql|gateway|fixture|internal"


async def visible_errors(browser):
    """Every visible error surface: inline alerts and toasts, each with its text."""
    return await browser.evaluate("""[...document.querySelectorAll('[role=alert], .toast')]
        .filter(el => el.getClientRects().length && el.textContent.trim())
        .map(el => el.textContent.trim())""")


async def settle_toasts(browser):
    """Let an earlier success toast expire so it is not counted as part of the next error."""
    await poll(browser, "!document.querySelector('.toast')", "earlier toast has expired", timeout=15)


async def expect_single_safe_error(browser, label, pattern, timeout=8):
    """Wait for one error to show, then assert it is the only one, in the right language, with no forbidden words."""
    await poll(browser, f"""[...document.querySelectorAll('[role=alert], .toast')].some(el =>
        el.getClientRects().length && new RegExp({json.dumps(pattern)}, 'i').test(el.textContent))""", label + " is shown", timeout=timeout)
    await asyncio.sleep(.8)  # a duplicate toast would arrive right after the first message
    errors = await visible_errors(browser)
    assert len(errors) == 1, f"{label}: expected exactly one visible error, got {errors}"
    assert not re.search(FORBIDDEN_ERROR_TEXT, errors[0], re.I), f"{label}: forbidden text in {errors[0]!r}"
    print(f"  PASS {label}: one error, safe text", flush=True)


class offline:
    """Emulate no network in the page; always restores it."""
    def __init__(self, browser):
        self.browser = browser

    async def __aenter__(self):
        await self.browser.send("Network.emulateNetworkConditions", {"offline": True, "latency": 0, "downloadThroughput": -1, "uploadThroughput": -1})

    async def __aexit__(self, *exc):
        await self.browser.send("Network.emulateNetworkConditions", {"offline": False, "latency": 0, "downloadThroughput": -1, "uploadThroughput": -1})
