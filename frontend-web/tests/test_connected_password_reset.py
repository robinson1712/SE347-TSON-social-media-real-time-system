"""Browser contract only; real OTP/SMTP/transaction behavior is tested in Java."""
import json
from test_next import BASE_URL, click, input_text, poll
from test_connected_posts import control

async def run(browser):
    await browser.send("Page.navigate", {"url": BASE_URL + "/login"})
    await poll(browser, "document.querySelector('#login-email')", "login loads", 30)
    await input_text(browser, "#login-email", "son@example.test")
    await click(browser, ".login-help")
    await poll(browser, "document.querySelector('#reset-email')", "reset dialog opens")
    control("/__test/fail-next", {"path":"/api/auth/password-reset/request","method":"POST","status":503,"message":"Chức năng đặt lại mật khẩu chưa được cấu hình đầy đủ"})
    await browser.evaluate("document.querySelector('#reset-email').closest('form').requestSubmit()")
    await poll(browser, "document.querySelector('[role=dialog] [role=alert]')", "global configuration error shown")
    assert await browser.evaluate("document.querySelector('#reset-email').value === 'son@example.test'")
    await browser.evaluate("document.querySelector('#reset-email').closest('form').requestSubmit()")
    await poll(browser, "document.querySelector('#reset-otp')", "OTP step opens")
    await input_text(browser,"#reset-otp","000000")
    await input_text(browser,"#reset-password","NewPassw0rd!test")
    await browser.evaluate("document.querySelector('#reset-otp').closest('form').requestSubmit()")
    await poll(browser,"document.querySelector('[role=dialog] [role=alert]')","wrong OTP shown")
    await input_text(browser,"#reset-otp","246810")
    await browser.evaluate("document.querySelector('#reset-otp').closest('form').requestSubmit()")
    await poll(browser,"[...document.querySelectorAll('[role=dialog] [role=status]')].some(e=>e.textContent.includes('Mật khẩu đã đổi'))","reset succeeded")
    assert await browser.evaluate("!document.querySelector('#reset-otp') && !document.querySelector('#reset-password')")
    state=control('/__test/state')
    assert not any(r['path']=='/api/auth/login' for r in state['requests']), 'Reset submit must not trigger the enclosing login form'
    await browser.evaluate("[...document.querySelectorAll('[role=dialog] button')].find(e=>e.textContent==='Về đăng nhập').click()")
    await input_text(browser,"#login-password","NewPassw0rd!test")
    await click(browser,".login-submit")
    await poll(browser,"document.querySelector('#postpost-1')","new password logs in",30)
    print('PASS OTP dialog: unavailable configuration/retry, wrong OTP, success, secret clearing and login with new password',flush=True)
