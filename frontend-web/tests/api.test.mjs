import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createFixture } from './backend-fixture.mjs';

const { ApiClient, ApiError, SessionChangedError } = await import('../src/lib/api-client.ts');
const adapters = await import('../src/lib/adapters.ts');
test('HTTP client for the real backend exists', () => assert.equal(typeof ApiClient, 'function'));

const session = { accountId: 'user-1', email: 'one@example.test', accessToken: 'access-old', refreshToken: 'refresh-old' };
function storage() {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
}
async function fixture(t, handler, clientOptions = {}) {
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
  return { calls, client: new ApiClient({ baseUrl: `http://127.0.0.1:${server.address().port}`, storage: storage(), ...clientOptions }) };
}
const available = { skip: !ApiClient };
test('login sends credentials, unwraps data and attaches Bearer to subsequent requests', available, async t => {
  const { client, calls } = await fixture(t, c => ({ body: { success: true, data: c.path.endsWith('/login') ? session : { id: 'user-1' } } }));
  assert.deepEqual(await client.login('one@example.test', 'password'), session);
  assert.deepEqual(await client.request('/api/users/me'), { id: 'user-1' });
  assert.equal(calls[0].path, '/api/auth/me');
  assert.equal(calls[0].authorization, undefined);
  assert.deepEqual(calls[1].body, { email: 'one@example.test', password: 'password' });
  assert.equal(calls[2].authorization, 'Bearer access-old');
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
test('temporary refresh server failure preserves the session for retry', available, async t => {
  let clock = 10_000;
  let refreshFails = true;
  const { client } = await fixture(
    t,
    c => {
      if (c.path === '/api/auth/refresh' && refreshFails) return { status: 503, body: { success: false, message: 'temporarily unavailable' } };
      if (c.path === '/api/auth/refresh') return { body: { success: true, data: { accessToken: 'access-new' } } };
      return c.authorization === 'Bearer access-new'
        ? { body: { success: true, data: 'loaded' } }
        : { status: 401, body: { success: false, message: 'expired' } };
    },
    { now: () => clock, refreshBackoffMs: 1_000 },
  );
  client.setSession(session);

  await assert.rejects(client.request('/api/feed/me'), error => error instanceof ApiError && error.status === 503);
  assert.deepEqual(client.getSession(), session);

  clock += 1_000;
  refreshFails = false;
  assert.equal(await client.request('/api/feed/me'), 'loaded');
  assert.equal(client.getSession().accessToken, 'access-new');
});
test('JSON and HTML 403 on /api/auth/refresh preserve session while 401 clears it', available, async t => {
  for (const response of [
    { status: 403, body: { success: false, message: 'WAF blocked' } },
    { status: 403, raw: '<html>403 Forbidden</html>', type: 'text/html' },
  ]) {
    const { client, calls } = await fixture(t, c =>
      c.path === '/api/auth/refresh' ? response : { status: 401, body: { success: false, message: 'expired' } },
    );
    client.setSession(session);
    await assert.rejects(client.request('/api/feed/me'), err => err instanceof ApiError && err.status === 403);
    assert.deepEqual(client.getSession(), session, 'transient 403 on refresh must not log out');
    assert.equal(calls.filter(c => c.path === '/api/auth/refresh').length, 1);
  }
  const { client: client401 } = await fixture(t, () => ({ status: 401, body: { success: false, message: 'expired' } }));
  client401.setSession(session);
  await assert.rejects(client401.request('/api/feed/me'), err => err instanceof ApiError && err.status === 401);
  assert.equal(client401.getSession(), null);
});
test('transient refresh failures apply exponential backoff (1s, 2s, 4s, capped) and reset on success or setSession', available, async t => {
  let clock = 10_000;
  let refreshMode = '503';
  const { client, calls } = await fixture(
    t,
    c => {
      if (c.path === '/api/auth/refresh') {
        if (refreshMode === '503') return { status: 503, body: { success: false, message: 'outage' } };
        return { body: { success: true, data: { accessToken: 'access-recovered' } } };
      }
      return c.authorization === 'Bearer access-recovered'
        ? { body: { success: true, data: 'ok' } }
        : { status: 401, body: { success: false, message: 'expired' } };
    },
    { now: () => clock, refreshBackoffMs: 1_000, maxRefreshBackoffMs: 4_000 },
  );
  client.setSession(session);
  const refreshCount = () => calls.filter(c => c.path === '/api/auth/refresh').length;

  await assert.rejects(client.request('/api/feed/me'), err => err instanceof ApiError && err.status === 503);
  assert.equal(refreshCount(), 1);
  clock += 999;
  await assert.rejects(client.request('/api/feed/me'), err => err instanceof ApiError && err.status === 503);
  assert.equal(refreshCount(), 1, 'suppressed inside 1s backoff window');

  clock += 1;
  await assert.rejects(client.request('/api/feed/me'), err => err instanceof ApiError && err.status === 503);
  assert.equal(refreshCount(), 2);
  clock += 1_999;
  await assert.rejects(client.request('/api/feed/me'), err => err instanceof ApiError && err.status === 503);
  assert.equal(refreshCount(), 2, 'suppressed inside 2s backoff window');

  clock += 1;
  await assert.rejects(client.request('/api/feed/me'), err => err instanceof ApiError && err.status === 503);
  assert.equal(refreshCount(), 3);
  clock += 3_999;
  await assert.rejects(client.request('/api/feed/me'), err => err instanceof ApiError && err.status === 503);
  assert.equal(refreshCount(), 3, 'suppressed inside capped 4s backoff window');

  clock += 1;
  refreshMode = 'ok';
  assert.equal(await client.request('/api/feed/me'), 'ok');
  assert.equal(refreshCount(), 4);

  // Backoff counter reset to 0 on recovery -> next failure waits 1s, not 4s
  refreshMode = '503';
  client.setSession(session);
  await assert.rejects(client.request('/api/feed/me'), err => err instanceof ApiError && err.status === 503);
  assert.equal(refreshCount(), 5);
  refreshMode = 'ok';
  client.setSession({ ...session, accessToken: 'access-stale-2' });
  assert.equal(await client.request('/api/feed/me'), 'ok');
  assert.equal(refreshCount(), 6, 'setSession resets backoff immediately without waiting 1s');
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
    : c.path.endsWith('vector.svg')
      ? { raw: '<svg onload="alert(1)"/>', type: 'image/svg+xml' }
      : { raw: Buffer.alloc(50 * 1024 * 1024 + 1), type: 'video/mp4' });
  client.setSession(session);
  await assert.rejects(client.requestBlob('/api/media/media-1/content/html.png'), error => error instanceof ApiError && error.status === 200);
  await assert.rejects(client.requestBlob('/api/media/media-1/content/vector.svg'), error => error instanceof ApiError && error.status === 200);
  await assert.rejects(client.requestBlob('/api/media/media-1/content/large.mp4'), error => error instanceof ApiError && error.status === 200 && /50 MB/.test(error.message));
});
test('requestBlob accepts private CHAT audio and document attachments while keeping 50 MB and HTML checks', async t => {
  const { client } = await fixture(t, c => {
    if (c.path.endsWith('voice.mp3')) return { raw: 'audio-bytes', type: 'audio/mpeg' };
    if (c.path.endsWith('menu.pdf')) return { raw: '%PDF-1.7', type: 'application/pdf' };
    return { raw: '<!doctype html>', type: 'text/html' };
  });
  client.setSession(session);
  const audio = await client.requestBlob('/api/media/chat-1/content/voice.mp3');
  assert.equal(audio.type, 'audio/mpeg');
  assert.equal(await audio.text(), 'audio-bytes');
  const doc = await client.requestBlob('/api/media/chat-2/content/menu.pdf');
  assert.equal(doc.type, 'application/pdf');
  assert.equal(await doc.text(), '%PDF-1.7');
  await assert.rejects(client.requestBlob('/api/media/chat-3/content/index.html'), error => error instanceof ApiError && error.status === 200);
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

test('ApiError captures plain-object error envelope details and ignores non-object details', async t => {
  const { client } = await fixture(t, c => c.path.endsWith('/conflict')
    ? { status: 409, body: { success: false, code: 'CONCURRENT_MODIFICATION', message: 'stale', details: { currentVersion: 3, editCount: 1 } } }
    : { status: 409, body: { success: false, code: 'CONCURRENT_MODIFICATION', message: 'stale', details: ['not-an-object'] } });
  await assert.rejects(
    client.request('/api/posts/conflict'),
    error => error instanceof ApiError && error.code === 'CONCURRENT_MODIFICATION' && error.details?.currentVersion === 3 && error.details?.editCount === 1,
  );
  await assert.rejects(
    client.request('/api/posts/bad-details'),
    error => error instanceof ApiError && error.details === undefined,
  );
});

test('adapters.toPost hydrates editCount and reviewAttributes when present and omits them when absent', () => {
  const person = { id: 'author-1', name: 'Author', avatar: 'share_avatar_circle.png', bio: '', location: '' };
  const rich = adapters.toPost({
    id: 'post-rich',
    authorId: 'author-1',
    postType: 'REVIEW',
    placeId: 'place-1',
    publishStatus: 'PUBLISHED',
    version: 2,
    editCount: 1,
    content: 'Great coffee',
    review: { authorScore: 5, attributes: [{ attributeId: 'drink-quality', score: 5 }] },
  }, [person], 'author-1');
  assert.equal(rich.editCount, 1);
  assert.deepEqual(rich.reviewAttributes, [{ attributeId: 'drink-quality', score: 5 }]);

  const plain = adapters.toPost({
    id: 'post-plain',
    authorId: 'author-1',
    content: 'Hello',
  }, [person], 'author-1');
  assert.equal('editCount' in plain, false);
  assert.equal('reviewAttributes' in plain, false);
});

test('backend-fixture GET /api/places/{id}/attributes enforces D-02 deduplication and AT-25..29 rules', async t => {
  const fx = createFixture({ port: 0 });
  await fx.listen();
  t.after(() => fx.close());
  const baseUrl = `http://127.0.0.1:${fx.server.address().port}`;

  const call = async (path, { method = 'GET', token, body, idempotencyKey } = {}) => {
    const res = await fetch(baseUrl + path, {
      method,
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, json: await res.json() };
  };

  const seedPlace = async (id, extra = {}) => {
    const res = await call('/__test/seed-place', {
      method: 'POST',
      body: {
        place: {
          id,
          name: `Place ${id}`,
          primaryCategoryId: 'cafe',
          secondaryCategoryIds: [],
          businessStatus: 'ACTIVE',
          recordStatus: 'ACTIVE',
          location: { address: '227 Nguyễn Văn Cừ', latitude: 10.77, longitude: 106.66 },
          ...extra,
        },
      },
    });
    assert.equal(res.status, 200);
  };

  const postReview = async (placeId, token, attributes, key) => {
    const res = await call('/api/posts', {
      method: 'POST',
      token,
      idempotencyKey: key,
      body: {
        postType: 'REVIEW',
        visibility: 'PUBLIC',
        placeId,
        content: `Review ${key}`,
        review: { authorScore: 4, attributes },
      },
    });
    assert.equal(res.status, 201, JSON.stringify(res));
    return res.json.data.postId;
  };

  // 1. AT-27 exact vectors: [5,4,2,3] -> 50% excluded; +[5] -> 60% pro; [1,2,2,4] -> 75% con
  await seedPlace('place-at27');
  const tokens = ['access-user-1', 'access-user-2', 'access-user-3', 'access-user-4'];
  for (const [idx, score] of [5, 4, 2, 3].entries()) {
    await postReview('place-at27', tokens[idx], [{ attributeId: 'drink-quality', score }], `at27-1-${idx}`);
  }
  const at50 = await call('/api/places/place-at27/attributes');
  assert.equal(at50.status, 200);
  assert.deepEqual(at50.json.data, { placeId: 'place-at27', advantages: [], disadvantages: [], hasMore: false });

  await postReview('place-at27', 'access-admin-1', [{ attributeId: 'drink-quality', score: 5 }], 'at27-1-4');
  const at60 = await call('/api/places/place-at27/attributes');
  assert.deepEqual(at60.json.data.advantages, [
    { attributeId: 'drink-quality', name: 'Chất lượng đồ uống', averageScore: 3.8, respondents: 5, positiveRatio: 0.6 },
  ]);
  assert.deepEqual(at60.json.data.disadvantages, []);

  await seedPlace('place-at27-neg');
  for (const [idx, score] of [1, 2, 2, 4].entries()) {
    await postReview('place-at27-neg', tokens[idx], [{ attributeId: 'quiet-space', score }], `at27-neg-${idx}`);
  }
  const at75neg = await call('/api/places/place-at27-neg/attributes');
  assert.deepEqual(at75neg.json.data.advantages, []);
  assert.deepEqual(at75neg.json.data.disadvantages, [
    { attributeId: 'quiet-space', name: 'Không gian yên tĩnh', averageScore: 2.25, respondents: 4, negativeRatio: 0.75 },
  ]);

  // 2. AT-25 & AT-26: per-author latest published review wins; editing older review never overrides; deleting newer falls back
  await seedPlace('place-dedup');
  const r1 = await postReview(
    'place-dedup',
    'access-user-1',
    [
      { attributeId: 'drink-quality', score: 2 },
      { attributeId: 'quiet-space', score: 5 },
    ],
    'dedup-r1',
  );
  const r2 = await postReview(
    'place-dedup',
    'access-user-1',
    [{ attributeId: 'drink-quality', score: 5 }],
    'dedup-r2',
  );
  const dedupInitial = await call('/api/places/place-dedup/attributes');
  assert.equal(dedupInitial.json.data.advantages.length, 2);
  assert.equal(dedupInitial.json.data.advantages.find(a => a.attributeId === 'drink-quality')?.averageScore, 5);
  assert.equal(dedupInitial.json.data.advantages.find(a => a.attributeId === 'drink-quality')?.respondents, 1);
  assert.equal(dedupInitial.json.data.advantages.find(a => a.attributeId === 'quiet-space')?.averageScore, 5);

  const patchOld = await call(`/api/reviews/${r1}`, {
    method: 'PATCH',
    token: 'access-user-1',
    idempotencyKey: 'dedup-patch-r1',
    body: { expectedVersion: 1, attributes: [{ attributeId: 'drink-quality', score: 1 }] },
  });
  assert.equal(patchOld.status, 200);
  const afterOldEdit = await call('/api/places/place-dedup/attributes');
  assert.equal(afterOldEdit.json.data.advantages.find(a => a.attributeId === 'drink-quality')?.averageScore, 5);

  const delNew = await call(`/api/posts/${r2}`, { method: 'DELETE', token: 'access-user-1' });
  assert.equal(delNew.status, 200);
  const afterDelete = await call('/api/places/place-dedup/attributes');
  assert.deepEqual(afterDelete.json.data.advantages, []);
  assert.deepEqual(afterDelete.json.data.disadvantages, [
    { attributeId: 'drink-quality', name: 'Chất lượng đồ uống', averageScore: 1, respondents: 1, negativeRatio: 1 },
  ]);

  // 3. AT-28 & AT-29: multi-category 7 Pros, 3 Cons, 2 exact-50% unclassified -> 5/2 default cap + 2-group expanded + 400/404 validation
  await seedPlace('place-cap', {
    primaryCategoryId: 'cafe',
    secondaryCategoryIds: ['restaurant-food', 'fashion-store'],
  });
  // Author 1 answers all 12 attributes across primary + secondary categories
  await postReview(
    'place-cap',
    'access-user-1',
    [
      { attributeId: 'drink-quality', score: 5 },
      { attributeId: 'quiet-space', score: 5 },
      { attributeId: 'study-work-friendly', score: 5 },
      { attributeId: 'service-quality', score: 4 },
      { attributeId: 'food-quality', score: 5 },
      { attributeId: 'hygiene', score: 4 },
      { attributeId: 'comfortable-space', score: 4 },
      { attributeId: 'staff-attitude', score: 1 },
      { attributeId: 'style-variety', score: 2 },
      { attributeId: 'value-for-money', score: 2 },
      { attributeId: 'fitting-room', score: 5 },
      { attributeId: 'fashion-staff-attitude', score: 4 },
    ],
    'cap-u1',
  );
  // Author 2 boosts top pros/cons and balances fitting-room & fashion-staff-attitude to 50%
  await postReview(
    'place-cap',
    'access-user-2',
    [
      { attributeId: 'drink-quality', score: 5 },
      { attributeId: 'quiet-space', score: 5 },
      { attributeId: 'study-work-friendly', score: 4 },
      { attributeId: 'service-quality', score: 4 },
      { attributeId: 'food-quality', score: 5 },
      { attributeId: 'staff-attitude', score: 1 },
      { attributeId: 'style-variety', score: 2 },
      { attributeId: 'fitting-room', score: 2 },
      { attributeId: 'fashion-staff-attitude', score: 2 },
    ],
    'cap-u2',
  );
  // Author 3 pushes drink-quality & staff-attitude to top count=3
  await postReview(
    'place-cap',
    'access-user-3',
    [
      { attributeId: 'drink-quality', score: 5 },
      { attributeId: 'staff-attitude', score: 1 },
    ],
    'cap-u3',
  );

  const collapsed = await call('/api/places/place-cap/attributes');
  assert.equal(collapsed.status, 200);
  assert.equal(collapsed.json.data.advantages.length, 5);
  assert.equal(collapsed.json.data.disadvantages.length, 2);
  assert.equal(collapsed.json.data.hasMore, true);
  assert.equal(collapsed.json.data.advantages[0].attributeId, 'drink-quality');
  assert.equal(collapsed.json.data.disadvantages[0].attributeId, 'staff-attitude');

  const expanded = await call('/api/places/place-cap/attributes?expanded=true');
  assert.equal(expanded.status, 200);
  assert.equal(expanded.json.data.advantages.length, 7);
  assert.equal(expanded.json.data.disadvantages.length, 3);
  assert.equal(expanded.json.data.hasMore, false);
  const allReturnedIds = new Set([
    ...expanded.json.data.advantages.map(a => a.attributeId),
    ...expanded.json.data.disadvantages.map(a => a.attributeId),
  ]);
  assert.equal(allReturnedIds.has('fitting-room'), false);
  assert.equal(allReturnedIds.has('fashion-staff-attitude'), false);

  const invalid = await call('/api/places/place-cap/attributes?expanded=invalid');
  assert.equal(invalid.status, 400);
  const missing = await call('/api/places/non-existent-place/attributes');
  assert.equal(missing.status, 404);
});

test('deduped /api/auth/me recovers from 401 refresh without deadlock and shares in-flight reads', async t => {
  let meCalls = 0;
  const { client, calls } = await fixture(t, c => {
    if (c.path === '/api/auth/me') {
      meCalls++;
      if (c.authorization === 'Bearer expired') return { status: 401, body: { success: false, message: 'expired' } };
      return { body: { success: true, data: { id: 'u-1', roles: ['USER'] } } };
    }
    if (c.path === '/api/auth/refresh') {
      return { body: { success: true, data: { accessToken: 'fresh', refreshToken: 'r-2' } } };
    }
    return { body: { success: true, data: null } };
  });
  client.setSession({ accountId: 'u-1', email: 'u1@example.test', accessToken: 'expired', refreshToken: 'r-1' });
  const [first, second] = await Promise.all([
    client.request('/api/auth/me'),
    client.request('/api/auth/me'),
  ]);
  assert.deepEqual(first, { id: 'u-1', roles: ['USER'] });
  assert.deepEqual(second, { id: 'u-1', roles: ['USER'] });
  assert.equal(meCalls, 2, 'one expired call + one retried call after refresh, shared across concurrent callers');
  assert.equal(calls.filter(c => c.path === '/api/auth/refresh').length, 1);
});

test('anonymous requestBlob loads public place cover media without Authorization header', async t => {
  const seenAuth = [];
  const { client } = await fixture(t, c => {
    seenAuth.push(c.authorization);
    return { status: 200, headers: { 'Content-Type': 'image/jpeg' }, raw: 'fake-jpg' };
  });
  const blob = await client.requestBlob('/api/media/cover-1/content/media.jpg', { anonymous: true });
  assert.equal(blob.type, 'image/jpeg');
  assert.deepEqual(seenAuth, [undefined]);
});

test('deduped /api/auth/me shares one HTTP request across callers with and without AbortSignal', async t => {
  let meCalls = 0;
  let releaseResponse;
  const gate = new Promise(resolve => { releaseResponse = resolve; });
  const { client } = await fixture(t, async c => {
    if (c.path === '/api/auth/me') {
      meCalls++;
      await gate;
      return { body: { success: true, data: { id: 'u-1', roles: ['ADMIN'] } } };
    }
    return { body: { success: true, data: null } };
  });
  client.setSession({ accountId: 'u-1', email: 'admin@example.test', accessToken: 'tok-1', refreshToken: 'r-1' });

  const abortController = new AbortController();
  const withoutSignal = client.request('/api/auth/me');
  const withSignal = client.request('/api/auth/me', { signal: abortController.signal });

  abortController.abort(new DOMException('Aborted', 'AbortError'));
  await assert.rejects(withSignal, { name: 'AbortError' });

  releaseResponse();
  const result = await withoutSignal;
  assert.deepEqual(result, { id: 'u-1', roles: ['ADMIN'] });
  assert.equal(meCalls, 1, 'callers with and without AbortSignal share a single HTTP request');
});

test('deduped /api/auth/me clears aborted entry synchronously so next caller starts a fresh request', async t => {
  let meCalls = 0;
  let notifyFirstArrived;
  const firstArrived = new Promise(resolve => { notifyFirstArrived = resolve; });
  let releaseFirst;
  const firstGate = new Promise(resolve => { releaseFirst = resolve; });
  const { client } = await fixture(t, async c => {
    if (c.path === '/api/auth/me') {
      const callNum = ++meCalls;
      if (callNum === 1) {
        notifyFirstArrived();
        await firstGate;
      }
      return { body: { success: true, data: { id: 'u-1', roles: ['ADMIN'], callNum } } };
    }
    return { body: { success: true, data: null } };
  });
  client.setSession({ accountId: 'u-1', email: 'admin@example.test', accessToken: 'tok-1', refreshToken: 'r-1' });

  const abortController = new AbortController();
  const firstCall = client.request('/api/auth/me', { signal: abortController.signal });
  await firstArrived;
  // Abort the lone in-flight caller, then synchronously start a second caller before first settles.
  abortController.abort(new DOMException('Aborted', 'AbortError'));
  const secondCall = client.request('/api/auth/me');

  await assert.rejects(firstCall, { name: 'AbortError' });
  const secondResult = await secondCall;
  assert.equal(secondResult.id, 'u-1');
  assert.equal(meCalls, 2, 'second caller must not reuse the aborted in-flight /api/auth/me promise');
  releaseFirst();
});

test('logout clears vibesocial.recentProposals.* keys from storage', async t => {
  const store = new Map([
    ['vibesocial.recentProposals.u-1', '[{"id":"prop-1"}]'],
    ['vibesocial.recentProposals.legacy', '[{"id":"prop-2"}]'],
    ['vibesocial.theme.mode', 'dark'],
  ]);
  const storage = {
    get length() { return store.size; },
    key: i => Array.from(store.keys())[i] ?? null,
    getItem: k => store.get(k) ?? null,
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: k => { store.delete(k); },
  };
  const prevWin = globalThis.window;
  globalThis.window = { localStorage: storage, sessionStorage: storage };
  try {
    const { client } = await fixture(t, () => ({ body: { success: true, data: null } }));
    client.setSession({ accountId: 'u-1', email: 'u1@example.test', accessToken: 'tok-1', refreshToken: 'r-1' });
    await client.logout();
    assert.equal(store.has('vibesocial.recentProposals.u-1'), false);
    assert.equal(store.has('vibesocial.recentProposals.legacy'), false);
    assert.equal(store.get('vibesocial.theme.mode'), 'dark');
  } finally {
    if (prevWin === undefined) delete globalThis.window;
    else globalThis.window = prevWin;
  }
});

test('adapters.toPost preserves pageId and masks manager personal identity for Fanpage posts (C-13 / BR-17)', () => {
  const post = adapters.toPost(
    {
      id: 'post-fp-1',
      authorId: 'u-owner',
      pageId: 'fp-roastery',
      content: 'Hello from our official page',
      privacy: 'PUBLIC',
      createdAt: '2026-12-18T00:00:00Z',
    },
    [{ id: 'u-owner', name: 'Private Admin Name', avatar: '', bio: '', location: '' }],
  );
  assert.equal(post.pageId, 'fp-roastery');
  assert.equal(post.author, 'Fanpage');
});

test('adapters.toMessage preserves readBy for STOMP read-receipt display (C-12)', () => {
  const msg = adapters.toMessage(
    {
      id: 'm-read-1',
      conversationId: 'dm:u1:u2',
      senderId: 'u1',
      content: 'Hello',
      sentAt: '2026-12-18T00:00:00Z',
      readBy: ['u1', 'u2'],
    },
    'u1',
  );
  assert.equal(msg.own, true);
  assert.deepEqual(msg.readBy, ['u1', 'u2']);
});

test('BR-17 & ReportReason behavioral tests: Viewers links Fanpage media to /pages/{id} without leaking manager and RelationshipActions only offers backend ReportReason enum', async () => {
  const jsx = (type, props, key) => ({ type, props, key });
  const flatten = tree => {
    if (Array.isArray(tree)) return tree.flatMap(flatten);
    if (!tree || typeof tree !== 'object') return [];
    if (typeof tree.type === 'function') return flatten(tree.type(tree.props ?? {}));
    return [tree, ...flatten(tree.props?.children)];
  };
  const textOf = node =>
    flatten(node)
      .flatMap(n => {
        const c = n.props?.children;
        if (typeof c === 'string' || typeof c === 'number') return [String(c)];
        if (Array.isArray(c)) return c.filter(x => typeof x === 'string' || typeof x === 'number').map(String);
        return [];
      })
      .join(' ');
  const runTsx = (relPath, mocks) => {
    const exports = {};
    runInNewContext(
      ts.transpileModule(readFileSync(new URL(relPath, import.meta.url), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
      }).outputText,
      {
        exports,
        process: { env: {} },
        window: { addEventListener() {}, removeEventListener() {} },
        require: name => {
          if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'fragment' };
          if (name in mocks) return mocks[name];
          return new Proxy({}, { get: (_, k) => String(k) });
        },
      },
    );
    return exports;
  };

  // 1) Viewers BR-17: Fanpage post lightbox must link to /pages/{pageId}, never manager's personal profile
  let currentPreview = {
    type: 'image',
    url: '/api/media/fp-img-1.jpg',
    name: 'fp-img-1.jpg',
    postId: 'post-fp',
    pageId: 'page-99',
  };
  const viewersHooks = {
    useState: init => [typeof init === 'function' ? init() : init, () => {}],
    useRef: init => ({ current: init }),
    useEffect: () => {},
  };
  const viewersMod = runTsx('../src/components/viewers.tsx', {
    react: viewersHooks,
    'next/link': { __esModule: true, default: 'a' },
    'motion/react': { AnimatePresence: 'div', motion: new Proxy({}, { get: () => 'div' }) },
    'lucide-react': new Proxy({}, { get: (_, k) => String(k) }),
    '@/components/ui/dialog': { Dialog: 'div', DialogContent: 'div', DialogHeader: 'div', DialogTitle: 'h3', DialogDescription: 'p' },
    '@/components/ui/button': { Button: 'button' },
    '@/lib/i18n': { resolveLocaleTools: () => ({ locale: 'vi' }) },
    './secure-media': { SecureImage: 'img', SecureVideo: 'video' },
    './social-provider': {
      useSocial: () => ({
        locale: 'vi',
        preview: currentPreview,
        setPreview: next => { currentPreview = next; },
        previewFocus: { current: null },
        posts: [{
          id: 'post-fp',
          authorId: 'mgr-secret',
          pageId: 'page-99',
          author: 'Fanpage',
          media: [
            { type: 'image', url: '/api/media/fp-img-1.jpg', name: 'fp-img-1.jpg' },
            { type: 'image', url: '/api/media/fp-img-2.jpg', name: 'fp-img-2.jpg' },
          ],
        }],
        people: [{ id: 'mgr-secret', name: 'Secret Manager Name' }],
        fanpageProfiles: { 'page-99': { id: 'page-99', name: 'Quán Trà Đạo' } },
      }),
    },
  });

  const viewerNodes = flatten(viewersMod.Viewers());
  const fanpageLink = viewerNodes.find(n => n.props?.['data-testid'] === 'media-source-fanpage');
  assert.ok(fanpageLink, 'BR-17: renders media-source-fanpage link');
  assert.equal(fanpageLink.props.href, '/pages/page-99');
  assert.ok(textOf(fanpageLink).includes('Quán Trà Đạo'));
  assert.equal(viewerNodes.find(n => n.props?.['data-testid'] === 'media-source-author'), undefined, 'BR-17: never renders personal author link');
  assert.equal(textOf(viewerNodes).includes('Secret Manager Name'), false, 'BR-17: never leaks manager name');

  // Navigating to next image preserves pageId and still never leaks manager
  const nextBtn = viewerNodes.find(n => n.props?.['data-testid'] === 'media-next-image');
  assert.ok(nextBtn, 'next image button rendered');
  nextBtn.props.onClick();
  assert.equal(currentPreview.pageId, 'page-99');
  assert.equal(currentPreview.author, undefined);

  // 2) RelationshipActions report modal: options match backend ReportReason enum exactly and toast fires on submit
  const states = [];
  let sCursor = 0;
  const relHooks = {
    useState: init => {
      const i = sCursor++;
      if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
      return [states[i], next => { states[i] = typeof next === 'function' ? next(states[i]) : next; }];
    },
    useRef: init => ({ current: init }),
  };
  const reportCalls = [];
  const toasts = [];
  const relSocialMock = {
    useSocial: () => ({
      locale: 'vi',
      friends: [],
      following: [],
      friendshipStatuses: {},
      blocked: [],
      requestFriend: async () => {},
      cancelFriendRequest: async () => {},
      acceptFriend: async () => {},
      declineFriend: async () => {},
      removeFriend: async () => {},
      toggleFollow: async () => {},
      blockUser: async () => {},
      unblockUser: async () => {},
      loadProfile: async () => {},
      reportTarget: async (...args) => { reportCalls.push(args); },
      setToast: msg => { toasts.push(msg); },
    }),
  };
  const relMod = runTsx('../src/components/relationship-actions.tsx', {
    react: relHooks,
    '@/components/ui/button': { Button: 'button' },
    '@/components/ui/dialog': { Dialog: 'div', DialogContent: 'div', DialogHeader: 'div', DialogTitle: 'h3', DialogDescription: 'p', DialogFooter: 'div' },
    '@/lib/i18n': { resolveLocaleTools: () => ({ locale: 'vi' }) },
    '@/lib/social-relationship-contract': {
      relationshipBadgeText: () => ({ tone: 'none', label: 'Chưa kết bạn', detail: '' }),
      mapRelationshipError: () => 'err',
    },
    '@/lib/ui-error': { sanitizeUiError: () => 'err' },
    './social-provider': relSocialMock,
    '@/components/social-provider': relSocialMock,
  });

  sCursor = 0;
  let relNodes = flatten(relMod.RelationshipActions({ person: { id: 'u-target', name: 'Target User' } }));
  relNodes.find(n => n.props?.['data-testid'] === 'relationship-report-user-btn').props.onClick({ currentTarget: {} });
  sCursor = 0;
  relNodes = flatten(relMod.RelationshipActions({ person: { id: 'u-target', name: 'Target User' } }));
  const reasonSelect = relNodes.find(n => n.props?.['data-testid'] === 'relationship-report-reason');
  const optionValues = flatten(reasonSelect.props.children).filter(n => n.type === 'option').map(n => n.props.value);
  const validBackendEnums = ['SPAM', 'HARASSMENT', 'HATE_SPEECH', 'NUDITY', 'VIOLENCE', 'MISINFORMATION', 'OTHER'];
  assert.deepEqual([...optionValues].sort(), [...validBackendEnums].sort(), 'RelationshipActions report options match backend ReportReason enum');
  reasonSelect.props.onChange({ target: { value: 'OTHER' } });
  sCursor = 0;
  relNodes = flatten(relMod.RelationshipActions({ person: { id: 'u-target', name: 'Target User' } }));
  relNodes.find(n => n.props?.['data-testid'] === 'relationship-report-submit').props.onClick();
  for (let i = 0; i < 6; i++) await Promise.resolve();
  assert.equal(reportCalls.length, 1);
  assert.deepEqual(Array.from(reportCalls[0]), ['USER', 'u-target', 'OTHER', '']);
  assert.equal(toasts.length, 1, 'toast confirmation fires after submitting user report');
});

test('password change is authenticated and switches this tab to the new session', async t => {
  const renewed = { ...session, accessToken: 'access-new', refreshToken: 'refresh-new' };
  const { client, calls } = await fixture(t, () => ({ body: { success: true, data: renewed } }));
  client.setSession(session);
  const version = client.getVersion();
  assert.deepEqual(await client.changePassword('old-password', 'new-password'), renewed);
  assert.equal(client.getVersion(), version, 'rotating tokens for the same account must not remount the signed-in UI');
  assert.equal(calls[0].path, '/api/auth/password/change');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].authorization, 'Bearer access-old');
  assert.deepEqual(calls[0].body, { currentPassword: 'old-password', newPassword: 'new-password' });
  assert.deepEqual(client.getSession(), renewed);
});
test('wrong current password or throttling keeps the existing session', async t => {
  for (const status of [400, 429]) {
    const { client } = await fixture(t, () => ({ status, body: { success: false, code: status === 429 ? 'RATE_LIMITED' : undefined, message: 'Mật khẩu hiện tại không đúng' } }));
    client.setSession(session);
    await assert.rejects(client.changePassword('wrong', 'new-password'), e => e instanceof ApiError && e.status === status);
    assert.deepEqual(client.getSession(), session);
  }
});
test('password change response is ignored when the user signed out meanwhile', async t => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const { client } = await fixture(t, async () => { await gate; return { body: { success: true, data: { ...session, refreshToken: 'refresh-new' } } }; });
  client.setSession(session);
  const pending = client.changePassword('old-password', 'new-password');
  await new Promise(resolve => setTimeout(resolve, 50));
  client.setSession(null);
  release();
  await assert.rejects(pending, e => e instanceof SessionChangedError);
  assert.equal(client.getSession(), null);
});
test('a refresh sent with the token replaced by a password change cannot sign this tab out', async t => {
  let releaseRefresh;
  const refreshGate = new Promise(resolve => { releaseRefresh = resolve; });
  let refreshArrived;
  const refreshSeen = new Promise(resolve => { refreshArrived = resolve; });
  const { client, calls } = await fixture(t, async c => {
    if (c.path === '/api/auth/refresh') {
      refreshArrived();
      await refreshGate;
      // The change revoked every earlier refresh token.
      return { status: 401, body: { success: false, message: 'Refresh token expired or revoked' } };
    }
    if (c.path === '/api/auth/password/change') {
      return { body: { success: true, data: { ...session, accessToken: 'access-new', refreshToken: 'refresh-new' } } };
    }
    return c.authorization === 'Bearer access-new'
      ? { body: { success: true, data: c.path } }
      : { status: 401, body: { success: false, message: 'expired' } };
  });
  client.setSession(session);
  const version = client.getVersion();
  const feed = client.request('/api/feed/me');
  await refreshSeen;
  await client.changePassword('old-password', 'new-password');
  releaseRefresh();
  assert.equal(await feed, '/api/feed/me', 'the original request is retried with the new token');
  assert.equal(client.getSession()?.refreshToken, 'refresh-new');
  assert.equal(client.getSession()?.accessToken, 'access-new');
  assert.equal(client.getVersion(), version);
  assert.equal(calls.at(-1).authorization, 'Bearer access-new');
});
test('a successful refresh with the replaced token does not overwrite the new session', async t => {
  let releaseRefresh;
  const refreshGate = new Promise(resolve => { releaseRefresh = resolve; });
  let refreshArrived;
  const refreshSeen = new Promise(resolve => { refreshArrived = resolve; });
  const { client } = await fixture(t, async c => {
    if (c.path === '/api/auth/refresh') {
      refreshArrived();
      await refreshGate;
      return { body: { success: true, data: { accessToken: 'access-from-old-refresh' } } };
    }
    if (c.path === '/api/auth/password/change') {
      return { body: { success: true, data: { ...session, accessToken: 'access-new', refreshToken: 'refresh-new' } } };
    }
    return c.authorization === 'Bearer access-new'
      ? { body: { success: true, data: c.path } }
      : { status: 401, body: { success: false, message: 'expired' } };
  });
  client.setSession(session);
  const feed = client.request('/api/feed/me');
  await refreshSeen;
  await client.changePassword('old-password', 'new-password');
  releaseRefresh();
  assert.equal(await feed, '/api/feed/me');
  assert.deepEqual(client.getSession(), { ...session, accessToken: 'access-new', refreshToken: 'refresh-new' });
});
