import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';

const { ApiClient, ApiError, SessionChangedError } = await import('../src/lib/api-client.ts');
const adapters = await import('../src/lib/adapters.ts');
test('HTTP client for the real backend exists', () => assert.equal(typeof ApiClient, 'function'));

const session = { accountId: 'user-1', email: 'one@example.test', accessToken: 'access-old', refreshToken: 'refresh-old' };
function storage() {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
}
async function fixture(t, handler) {
  const calls = [];
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const call = { path: req.url, method: req.method, authorization: req.headers.authorization, body: raw ? JSON.parse(raw) : undefined };
    calls.push(call);
    const result = await handler(call);
    res.writeHead(result.status ?? 200, { 'Content-Type': result.type ?? 'application/json', ...result.headers });
    res.end(result.raw ?? JSON.stringify(result.body ?? { success: true, data: null }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { calls, client: new ApiClient({ baseUrl: `http://127.0.0.1:${server.address().port}`, storage: storage() }) };
}
const available = { skip: !ApiClient };
test('login sends credentials, unwraps data and attaches Bearer to subsequent requests', available, async t => {
  const { client, calls } = await fixture(t, c => ({ body: { success: true, data: c.path.endsWith('/login') ? session : { id: 'user-1' } } }));
  assert.deepEqual(await client.login('one@example.test', 'password'), session);
  assert.deepEqual(await client.request('/api/users/me'), { id: 'user-1' });
  assert.deepEqual(calls[0].body, { email: 'one@example.test', password: 'password' });
  assert.equal(calls[1].authorization, 'Bearer access-old');
});
test('simultaneous 401s refresh once and retry each request with the new token', available, async t => {
  let refreshes = 0;
  const { client } = await fixture(t, async c => {
    if (c.path === '/api/auth/refresh') {
      refreshes++;
      await new Promise(resolve => setTimeout(resolve, 30));
      assert.deepEqual(c.body, { refreshToken: 'refresh-old' });
      return { body: { success: true, data: { accessToken: 'access-new' } } };
    }
    return c.authorization === 'Bearer access-new'
      ? { body: { success: true, data: c.path } }
      : { status: 401, body: { success: false, message: 'expired' } };
  });
  client.setSession(session);
  assert.deepEqual(await Promise.all([client.request('/api/posts/one'), client.request('/api/posts/two')]), ['/api/posts/one', '/api/posts/two']);
  assert.equal(refreshes, 1);
  assert.equal(client.getSession().accessToken, 'access-new');
});
test('failed refresh clears the session without retry loops', available, async t => {
  const { client, calls } = await fixture(t, () => ({ status: 401, body: { success: false, message: 'expired' } }));
  client.setSession(session);
  await assert.rejects(client.request('/api/feed/me'), error => error instanceof ApiError && error.status === 401);
  assert.equal(client.getSession(), null);
  assert.equal(calls.length, 2);
});
test('a temporary failure during refresh preserves the saved session and succeeds on retry', async t => {
  let refreshes = 0;
  const { client, calls } = await fixture(t, c => {
    if (c.path === '/api/auth/refresh') {
      if (++refreshes === 1) return { status: 503, raw: 'Service unavailable', type: 'text/plain' };
      return { body: { success: true, data: { accessToken: 'access-new' } } };
    }
    return c.authorization === 'Bearer access-new'
      ? { body: { success: true, data: { id: 'saved-post', authorId: 'user-1' } } }
      : { status: 401, body: { success: false } };
  });
  client.setSession(session);
  await assert.rejects(client.request('/api/posts/saved-post'), { status: 503 });
  assert.equal(calls.length, 2);
  assert.equal(client.getSession()?.accountId, 'user-1');
  client.restoreSession();
  assert.deepEqual(await client.request('/api/posts/saved-post'), { id: 'saved-post', authorId: 'user-1' });
  assert.equal(refreshes, 2);
});
test('a non-JSON 401 on the retried request ends the session', async t => {
  const { client, calls } = await fixture(t, c => c.path === '/api/auth/refresh'
    ? { body: { success: true, data: { accessToken: 'access-new' } } }
    : { status: 401, raw: 'Unauthorized', type: 'text/plain' });
  client.setSession(session);
  await assert.rejects(client.request('/api/feed/me'), { status: 401 });
  assert.equal(client.getSession(), null);
  assert.equal(calls.length, 3);
});
test('critical reads retry a rate limit once and writes are never replayed', async t => {
  let reads = 0;
  const { client, calls } = await fixture(t, c => {
    if (c.method === 'GET' && ++reads === 2) return { body: { success: true, data: { id: 'saved-post' } } };
    return { status: 429, raw: '', type: 'text/plain' };
  });
  client.setSession(session);
  assert.deepEqual(await client.request('/api/posts/saved-post', { retryRateLimit: true }), { id: 'saved-post' });
  await assert.rejects(client.request('/api/users/me', { retryRateLimit: true }), { status: 429 });
  await assert.rejects(client.request('/api/posts', { method: 'POST', retryRateLimit: true }), { status: 429 });
  assert.equal(reads, 4);
  assert.equal(calls.filter(call => call.method === 'POST').length, 1);
  assert.equal(client.getSession()?.accountId, 'user-1');
});
test('logout clears a copy of the same session in another tab, including after reload', async t => {
  const key = 'vibesocial.session.v1';
  const firstStorage = storage(), secondStorage = storage(), sharedStorage = storage();
  const first = new ApiClient({ storage: firstStorage, logoutStorage: sharedStorage });
  const second = new ApiClient({ storage: secondStorage, logoutStorage: sharedStorage });
  first.setSession(session);
  secondStorage.setItem(key, firstStorage.getItem(key));
  second.restoreSession();
  assert.equal(second.getSession()?.accountId, 'user-1');
  await first.logout();
  const callsBefore = second.getVersion();
  second.checkLogout();
  assert.equal(second.getSession(), null);
  assert.ok(second.getVersion() > callsBefore);
  second.setSession({ ...session, accountId: 'user-2' });
  second.restoreSession();
  assert.equal(second.getSession()?.accountId, 'user-2');
});
test('temporary refresh server failure preserves the session for retry', available, async t => {
  let refreshFails = true;
  const { client } = await fixture(t, c => {
    if (c.path === '/api/auth/refresh' && refreshFails) return { status: 503, body: { success: false, message: 'temporarily unavailable' } };
    if (c.path === '/api/auth/refresh') return { body: { success: true, data: { accessToken: 'access-new' } } };
    return c.authorization === 'Bearer access-new'
      ? { body: { success: true, data: 'loaded' } }
      : { status: 401, body: { success: false, message: 'expired' } };
  });
  client.setSession(session);

  await assert.rejects(client.request('/api/feed/me'), error => error instanceof ApiError && error.status === 503);
  assert.deepEqual(client.getSession(), session);

  refreshFails = false;
  assert.equal(await client.request('/api/feed/me'), 'loaded');
  assert.equal(client.getSession().accessToken, 'access-new');
});
test('a delayed 401 for an old token uses the token already refreshed by another request', available, async t => {
  let refreshes = 0;
  const { client } = await fixture(t, async c => {
    if (c.path === '/api/auth/refresh') { refreshes++; return { body: { success: true, data: { accessToken: 'new' } } }; }
    if (c.authorization === 'Bearer new') return { body: { success: true, data: true } };
    if (c.path.endsWith('/slow')) await new Promise(resolve => setTimeout(resolve, 70));
    return { status: 401, body: { success: false } };
  });
  client.setSession(session);
  await Promise.all([client.request('/api/fast'), client.request('/api/slow')]);
  assert.equal(refreshes, 1);
});
test('server errors and HTML proxy failures remain errors, never empty success', available, async t => {
  const { client } = await fixture(t, c => c.path.endsWith('/html')
    ? { raw: '<html>SPA fallback</html>', type: 'text/html' }
    : { status: 403, body: { success: false, message: 'Access denied' } });
  await assert.rejects(client.request('/api/forbidden'), error => error instanceof ApiError && error.status === 403 && error.message === 'Access denied');
  await assert.rejects(client.request('/api/html'), error => error instanceof ApiError && /JSON|gateway|API/i.test(error.message));
});
test('invalid JSON envelope remains an API error', available, async t => {
  const { client } = await fixture(t, () => ({ raw: 'null' }));
  await assert.rejects(client.request('/api/feed/me'), error => error instanceof ApiError);
});
test('protected media returns bytes with Bearer only in the header', async t => {
  const nativeFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (url, init) => {
    assert.equal(init.cache, 'no-store');
    assert.equal(init.redirect, 'error');
    assert.ok(init.signal instanceof AbortSignal);
    return nativeFetch(url, init);
  });
  const { client, calls } = await fixture(t, () => ({ raw: Buffer.from([137, 80, 78, 71]), type: 'image/png' }));
  client.setSession(session);
  const blob = await client.requestBlob('/api/media/media-1/content/photo.png');
  assert.equal(blob.type, 'image/png');
  assert.deepEqual([...new Uint8Array(await blob.arrayBuffer())], [137, 80, 78, 71]);
  assert.equal(calls[0].authorization, 'Bearer access-old');
  assert.equal(calls[0].path, '/api/media/media-1/content/photo.png');
  await assert.rejects(client.requestBlob('/api/media/media-1/content/photo.png?token=secret'), ApiError);
  await assert.rejects(client.requestBlob('https://example.test/api/media/media-1/content/photo.png'), ApiError);
  assert.equal(calls.length, 1, 'unsafe destinations must not receive a request');
});
test('denied media never returns image bytes or clears an otherwise active session', async t => {
  for (const status of [401, 403, 404]) {
    const { client, calls } = await fixture(t, c => c.path === '/api/auth/refresh'
      ? { body: { success: true, data: { accessToken: 'access-old' } } }
      : { status, raw: 'denied bytes', type: 'image/png' });
    client.setSession(session);
    await assert.rejects(client.requestBlob('/api/media/media-1/content/photo.png'), error => error instanceof ApiError && error.status === status);
    assert.deepEqual(client.getSession(), session);
    assert.equal(calls.length, status === 401 ? 3 : 1, 'media denial must not trigger a refresh loop');
  }
});
test('concurrent expired media shares one refresh and retries with the refreshed Bearer', async t => {
  let refreshes = 0;
  const { client, calls } = await fixture(t, async c => {
    if (c.path === '/api/auth/refresh') {
      refreshes++;
      await new Promise(resolve => setTimeout(resolve, 20));
      return { body: { success: true, data: { accessToken: 'access-new' } } };
    }
    return c.authorization === 'Bearer access-new'
      ? { raw: 'allowed bytes', type: 'image/png' }
      : { status: 401, raw: 'denied bytes', type: 'image/png' };
  });
  client.setSession(session);
  const blobs = await Promise.all([client.requestBlob('/api/media/media-1/content/a.png'), client.requestBlob('/api/media/media-2/content/b.png')]);
  assert.deepEqual(await Promise.all(blobs.map(blob => blob.text())), ['allowed bytes', 'allowed bytes']);
  assert.equal(refreshes, 1);
  assert.equal(calls.filter(c => c.authorization === 'Bearer access-new').length, 2);
});
test('media rejects HTML fallback and bodies over the existing 50 MB ceiling', async t => {
  const { client } = await fixture(t, c => c.path.endsWith('html.png')
    ? { raw: '<html>proxy fallback</html>', type: 'text/html' }
    : { raw: Buffer.alloc(50 * 1024 * 1024 + 1), type: 'video/mp4' });
  client.setSession(session);
  await assert.rejects(client.requestBlob('/api/media/media-1/content/html.png'), error => error instanceof ApiError && error.status === 200);
  await assert.rejects(client.requestBlob('/api/media/media-1/content/large.mp4'), error => error instanceof ApiError && error.status === 200 && /50 MB/.test(error.message));
});
test('protected media refuses redirects instead of forwarding the authenticated request', async t => {
  const { client, calls } = await fixture(t, c => c.path.endsWith('redirect.png')
    ? { status: 302, headers: { Location: '/api/media/media-2/content/photo.png' } }
    : { raw: 'unexpected redirect bytes', type: 'image/png' });
  client.setSession(session);
  await assert.rejects(client.requestBlob('/api/media/media-1/content/redirect.png'), ApiError);
  assert.equal(calls.length, 1);
});
test('protected media cancels an active HTTP request when its caller aborts', async t => {
  let started, release;
  const waiting = new Promise(resolve => { started = resolve; });
  const held = new Promise(resolve => { release = resolve; });
  const { client } = await fixture(t, async () => { started(); await held; return { raw: 'late bytes', type: 'image/png' }; });
  client.setSession(session);
  const controller = new AbortController();
  const pending = client.requestBlob('/api/media/media-1/content/photo.png', { signal: controller.signal });
  await waiting;
  controller.abort();
  await assert.rejects(pending, error => error.name === 'AbortError');
  release();
});
test('media aborts and refuses an old account response after the session changes', async t => {
  let release, started;
  const held = new Promise(resolve => { release = resolve; });
  const waiting = new Promise(resolve => { started = resolve; });
  const { client } = await fixture(t, async () => { started(); await held; return { raw: 'old account bytes', type: 'image/png' }; });
  client.setSession(session);
  const pending = client.requestBlob('/api/media/media-1/content/photo.png');
  await waiting;
  client.setSession({ ...session, accountId: 'user-2', accessToken: 'other-account' });
  release();
  await assert.rejects(pending, SessionChangedError);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(client.requestBlob('/api/media/media-1/content/photo.png', { signal: controller.signal }), error => error.name === 'AbortError');
});
test('logout invalidates requests already in flight and clears stored session', available, async t => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  let started;
  const waiting = new Promise(resolve => { started = resolve; });
  const { client } = await fixture(t, async c => {
    if (c.path === '/api/feed/me') { started(); await held; }
    return { body: { success: true, data: [] } };
  });
  client.setSession(session);
  const pending = client.request('/api/feed/me');
  await waiting;
  await client.logout();
  release();
  await assert.rejects(pending, error => error instanceof SessionChangedError);
  assert.equal(client.getSession(), null);
  client.restoreSession();
  assert.equal(client.getSession(), null);
});
test('DTO adapters keep stable IDs, remote media URLs, privacy and ownership', { skip: !adapters.toPerson }, () => {
  const profile = { id: 'author-1', fullName: 'Same name', avatarUrl: 'https://cdn.example/avatar.jpg', bio: 'bio', location: 'HCM' };
  const person = adapters.toPerson(profile);
  assert.equal(person.id, 'author-1');
  assert.equal(adapters.assetUrl(person.avatar), profile.avatarUrl);
  const post = adapters.toPost({ id: 'post-1', authorId: 'author-1', content: 'server content', mediaUrls: ['https://cdn.example/a.mp4'], privacy: 'PRIVATE', reactionCount: 2, createdAt: '2026-10-24T00:00:00Z' }, [person], 'other-user');
  assert.equal(post.authorId, 'author-1');
  assert.equal(post.own, false);
  assert.equal(post.text, 'server content');
  assert.equal(post.media[0].type, 'video');
  assert.equal(post.media[0].url, 'https://cdn.example/a.mp4');
  assert.equal(adapters.privacyToApi('Only Me'), 'PRIVATE');
});

test('password reset calls are anonymous and never create a session', async t => {
  const { client, calls } = await fixture(t, c => ({ status: c.path.endsWith('/request') ? 202 : 200 }));
  await client.requestPasswordReset('one@example.test');
  await client.confirmPasswordReset('one@example.test', '123456', 'new-password');
  assert.equal(calls[0].path, '/api/auth/password-reset/request');
  assert.equal(calls[1].path, '/api/auth/password-reset/confirm');
  assert.deepEqual(calls[1].body, { email: 'one@example.test', otp: '123456', newPassword: 'new-password' });
  assert.equal(calls[0].authorization, undefined);
  assert.equal(client.getSession(), null);
});
test('wrong or exhausted OTP stays an error without an auth refresh', async t => {
  const { client, calls } = await fixture(t, () => ({ status: 429, body: { success: false, message: 'OTP không hợp lệ' } }));
  await assert.rejects(client.confirmPasswordReset('one@example.test', '123456', 'new-password'), e => e.status === 429);
  assert.equal(calls.length, 1);
  assert.equal(client.getSession(), null);
});
test('register exposes backend error codes and field errors as Vietnamese messages', available, async t => {
  const { authErrorMessage } = await import('../src/lib/api-client.ts');
  const responses = [
    { status: 409, body: { success: false, code: 'PHONE_ALREADY_IN_USE', message: 'Phone number already in use' } },
    { status: 409, body: { success: false, code: 'EMAIL_ALREADY_IN_USE', message: 'Email already in use' } },
    { status: 422, body: { success: false, code: 'VALIDATION_ERROR', message: 'Invalid request data', errors: { phone: 'must not be blank', email: 7 } } },
    { status: 422, body: { success: false, code: 'VALIDATION_ERROR', message: 'Invalid request data', errors: ['bad'] } },
  ];
  const { client, calls } = await fixture(t, () => responses.shift());
  const input = { email: 'one@example.test', password: 'secret', fullName: 'One', phone: '0901234567' };
  const errors = [];
  for (let i = 0; i < 4; i++) await client.register(input).catch(error => errors.push(error));
  assert.equal(calls.length, 4);
  assert.deepEqual(calls[0].body, input);
  assert.ok(errors.every(error => error instanceof ApiError));
  assert.deepEqual(errors.map(error => [error.status, error.code]), [[409, 'PHONE_ALREADY_IN_USE'], [409, 'EMAIL_ALREADY_IN_USE'], [422, 'VALIDATION_ERROR'], [422, 'VALIDATION_ERROR']]);
  assert.deepEqual(errors[2].fieldErrors, { phone: 'must not be blank' });
  assert.equal(errors[3].fieldErrors, undefined);
  assert.match(authErrorMessage(errors[0]), /Số điện thoại này đã gắn/);
  assert.match(authErrorMessage(errors[1]), /Email này đã được dùng/);
  assert.equal(authErrorMessage(errors[2]), 'Vui lòng kiểm tra lại số điện thoại.');
  assert.equal(authErrorMessage(errors[3]), 'Thông tin chưa hợp lệ. Vui lòng kiểm tra lại.');
  assert.equal(client.getSession(), null);
  assert.equal(authErrorMessage(new ApiError('Backend says', 500)), 'Backend says');
  assert.equal(authErrorMessage('boom'), 'Không thể kết nối. Hãy thử lại.');
});
