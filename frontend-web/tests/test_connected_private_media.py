"""Browser contract for protected Post media; local HTTP fixture, not live Java."""
import base64
import json
import urllib.error
import urllib.request

from test_next import BASE_URL, click, escape, input_text, poll
from test_connected_posts import FIXTURE, control


def upload_image(token):
    boundary = 'private-media-test-boundary'
    png = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=')
    body = (f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="private-photo.png"\r\nContent-Type: image/png\r\n\r\n'.encode()
            + png + f'\r\n--{boundary}--\r\n'.encode())
    request = urllib.request.Request(FIXTURE + '/api/media/upload?purpose=POST', data=body,
        headers={'Content-Type': f'multipart/form-data; boundary={boundary}', 'Authorization': f'Bearer {token}'})
    with urllib.request.urlopen(request, timeout=10) as response:
        return json.load(response)['data']['url']


async def login(browser, email):
    await poll(browser, "document.querySelector('#login-email')", 'login form', 30)
    await input_text(browser, '#login-email', email)
    await input_text(browser, '#login-password', 'Passw0rd!test')
    await click(browser, '.login-submit')
    await poll(browser, "document.querySelector('#postpost-1')", 'authenticated feed', 30)


async def run(browser):
    token = control('/api/auth/login', {'email': 'son@example.test', 'password': 'Passw0rd!test'})['data']['accessToken']
    path = upload_image(token)
    assert path.endswith('/content/media.png') and 'private-photo' not in path, 'Post media URL must not carry the original file name'
    # PB-16: new Posts must be place-linked (PUBLIC/FRIENDS only), so PRIVATE media lives on legacy rows.
    try:
        control('/api/posts', {'content': 'Unlinked post', 'mediaUrls': [path], 'privacy': 'PRIVATE'}, token)
        raise AssertionError('an unlinked legacy create must be rejected')
    except urllib.error.HTTPError as error:
        assert error.code == 422 and json.load(error)['code'] == 'INVALID_PLACE_REFERENCE', error.code
    post = control('/__test/seed-legacy-post', {'authorId': 'user-1', 'content': 'Protected media regression', 'mediaUrls': [path], 'privacy': 'PRIVATE'})['data']
    selector = f'#post{post["id"]} .post-photo-row img'
    # Observe native resource lifecycle without touching React or injecting a session.
    await browser.send('Page.addScriptToEvaluateOnNewDocument', {'source': """
      window.mediaObjects = {created: [], revoked: []};
      const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
      URL.createObjectURL = blob => { const url = create(blob); window.mediaObjects.created.push(url); return url; };
      URL.revokeObjectURL = url => { window.mediaObjects.revoked.push(url); revoke(url); };
    """})
    await browser.send('Page.navigate', {'url': BASE_URL + '/login'})
    await login(browser, 'son@example.test')
    await poll(browser, f"document.querySelector({json.dumps(selector)})?.src.startsWith('blob:') && document.querySelector({json.dumps(selector)}).naturalWidth > 0", 'protected image loads through a Blob URL')
    owner_url = await browser.evaluate(f'document.querySelector({json.dumps(selector)}).src')
    assert not await browser.evaluate("Boolean(document.querySelector('img[src^=\"/api/media/\"],video[src^=\"/api/media/\"]'))")
    assert not await browser.evaluate("performance.getEntriesByType('resource').some(r => /[?&](token|accessToken|signature)=/i.test(r.name))")
    state = control('/__test/state')
    assert any(item['path'] == path and item['status'] == 200 and item.get('actor') == 'user-1' and item['query'] == {} for item in state['requests'])

    await click(browser, f'#post{post["id"]} .post-photo-thumbnail')
    await poll(browser, "document.querySelector('.attachment-viewer img')?.src.startsWith('blob:') && document.querySelector('.attachment-viewer img').naturalWidth > 0", 'protected preview image loads')
    preview_url = await browser.evaluate("document.querySelector('.attachment-viewer img').src")
    await escape(browser)
    await poll(browser, f'window.mediaObjects.revoked.includes({json.dumps(preview_url)})', 'closing preview revokes its Blob URL')
    assert not await browser.evaluate(f'window.mediaObjects.revoked.includes({json.dumps(owner_url)})'), 'mounted card must retain its own live URL'
    print('PASS protected card and preview image, Bearer header, no URL secrets, preview cleanup', flush=True)

    await click(browser, '[aria-label="Sign out"]')
    await poll(browser, "document.querySelector('#login-email')", 'logout returns to login')
    await poll(browser, f'window.mediaObjects.revoked.includes({json.dumps(owner_url)})', 'logout revokes the old account Blob URL')
    await login(browser, 'friend@example.test')
    # Fixture deliberately returns metadata here to exercise denied-byte handling in the UI.
    await poll(browser, f"document.querySelector('#post{post['id']} [role=status]')?.textContent.includes('403')", 'new account sees the denied media status')
    assert await browser.evaluate(f"!document.querySelector({json.dumps(selector)}).getAttribute('src')"), 'old account blob must never survive into the new session'
    assert await browser.evaluate("Boolean(sessionStorage.getItem('vibesocial.session.v1'))"), 'media ACL denial must preserve the second login'
    assert await browser.evaluate(f"[...document.querySelectorAll('img,video')].every(el => el.src !== {json.dumps(owner_url)})")
    print('PASS logout revocation, account switch clears old bytes, HTTP 403 preserves login', flush=True)
