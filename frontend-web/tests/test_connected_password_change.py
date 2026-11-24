"""Browser contract for in-session password change; revocation and BCrypt behavior are tested in Java."""
import json
from test_next import BASE_URL, click, input_text, poll
from test_connected_posts import control

FORM = "document.querySelector('[data-form=change-password]')"


async def submit_change(browser, current, new, confirm=None):
    await input_text(browser, "#change-current-password", current)
    await input_text(browser, "#change-new-password", new)
    await input_text(browser, "#change-confirm-password", new if confirm is None else confirm)
    await browser.evaluate(f"{FORM}.requestSubmit()")


def change_requests():
    return [r for r in control('/__test/state')['requests'] if r['path'] == '/api/auth/password/change']


async def run(browser):
    await browser.send("Page.navigate", {"url": BASE_URL + "/login"})
    await poll(browser, "document.querySelector('#login-email')", "login loads", 30)
    await input_text(browser, "#login-email", "son@example.test")
    await input_text(browser, "#login-password", "Passw0rd!test")
    await click(browser, ".login-submit")
    await poll(browser, "document.querySelector('#postpost-1')", "signed in", 30)
    await browser.send("Page.navigate", {"url": BASE_URL + "/settings"})
    await poll(browser, "document.querySelector('#change-current-password')", "change password form on settings", 30)

    await submit_change(browser, "Passw0rd!test", "NewPassw0rd!test", "Mismatch0!test")
    await poll(browser, f"{FORM}.querySelector('[role=alert]')?.textContent.includes('không khớp')", "confirmation mismatch caught locally")
    assert not change_requests(), 'Mismatched confirmation must not reach the API'

    await submit_change(browser, "WrongPass0!test", "NewPassw0rd!test")
    await poll(browser, f"{FORM}.querySelector('[role=alert]')?.textContent.includes('Mật khẩu hiện tại không đúng')", "wrong current password shown")
    assert await browser.evaluate("location.pathname === '/settings'"), 'A rejected change must keep the user signed in'

    control("/__test/fail-next", {"path": "/api/auth/password/change", "method": "POST", "status": 429,
                                   "message": "Đã nhập sai mật khẩu hiện tại quá số lần cho phép"})
    await submit_change(browser, "Passw0rd!test", "NewPassw0rd!test")
    await poll(browser, f"{FORM}.querySelector('[role=alert]')?.textContent.includes('quá số lần')", "throttled change explained")

    await submit_change(browser, "Passw0rd!test", "NewPassw0rd!test")
    await poll(browser, "document.querySelector('[data-change-password-status]')", "change succeeded")
    assert await browser.evaluate("['#change-current-password','#change-new-password','#change-confirm-password']"
                                  ".every(s => document.querySelector(s).value === '')"), 'Passwords must be cleared after success'
    stored = await browser.evaluate("JSON.stringify(sessionStorage) + JSON.stringify(localStorage)")
    assert 'NewPassw0rd!test' not in stored and 'Passw0rd!test' not in stored, 'Passwords must never reach browser storage'
    sent = change_requests()[-1]
    assert sent['body'] == {"currentPassword": "Passw0rd!test", "newPassword": "NewPassw0rd!test"}, json.dumps(sent)

    await click(browser, ".sign-in-link")
    await poll(browser, "document.querySelector('#login-email')", "signed out")
    await input_text(browser, "#login-email", "son@example.test")
    await input_text(browser, "#login-password", "Passw0rd!test")
    await click(browser, ".login-submit")
    await poll(browser, "document.querySelector('#login-error')", "old password no longer logs in")
    await input_text(browser, "#login-password", "NewPassw0rd!test")
    await click(browser, ".login-submit")
    await poll(browser, "document.querySelector('#postpost-1')", "new password logs in", 30)
    print('PASS change password: local mismatch, wrong current, 429, success clears secrets, old password rejected, new password works', flush=True)
