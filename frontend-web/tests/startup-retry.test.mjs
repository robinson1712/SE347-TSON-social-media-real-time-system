import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { ApiClient, ApiError, DEFAULT_MAX_STARTUP_WAIT_MS, SessionChangedError } from '../src/lib/api-client.ts';

const session = { accountId: 'user-1', email: 'one@example.test', accessToken: 'access', refreshToken: 'refresh' };
async function fixture(t, handler, options = {}) {
  const calls = [];
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const call = { path: req.url, method: req.method, body: raw ? JSON.parse(raw) : undefined };
    calls.push(call);
    const result = await handler(call);
    res.writeHead(result.status ?? 200, { 'Content-Type': result.raw ? 'text/html' : 'application/json' });
    res.end(result.raw ?? JSON.stringify(result.body ?? { success: true, data: 'ready' }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { calls, client: new ApiClient({ baseUrl: `http://127.0.0.1:${server.address().port}`, startupRetryMs: 2, maxStartupWaitMs: 1_000, ...options }) };
}

test('reads recover from gateway 502, 503 and 504 without treating HTML as data', async t => {
  const statuses = [502, 503, 504, 200];
  const { client, calls } = await fixture(t, () => {
    const status = statuses.shift();
    if (status === 200) return { body: { success: true, data: ['loaded'] } };
    return status === 503 ? { status, body: { status: 503, error: 'Service Unavailable' } } : { status, raw: '<html>backend starting</html>' };
  });
  assert.deepEqual(await client.request('/api/feed/me'), ['loaded']);
  assert.equal(calls.length, 4);
  assert.ok(calls.every(call => call.method === 'GET'));
});

test('application errors remain visible without retries', async t => {
  for (const status of [400, 401, 403, 404, 500]) {
    const { client, calls } = await fixture(t, () => ({ status, body: { success: false, message: 'real error' } }));
    await assert.rejects(client.request('/api/areas', { anonymous: true }), error => error instanceof ApiError && error.status === status);
    assert.equal(calls.length, 1);
  }
});

test('GET requests auto-retry transient 429 rate limits and recover silently while POST never replays', async t => {
  let hits = 0;
  const { client, calls } = await fixture(t, () => {
    hits++;
    if (hits === 1) return { status: 429, body: { success: false, message: 'Too many requests' } };
    return { body: { success: true, data: ['recovered'] } };
  }, { maxStartupWaitMs: 3_000 });
  assert.deepEqual(await client.request('/api/areas', { anonymous: true }), ['recovered']);
  assert.equal(calls.length, 2);

  const postFix = await fixture(t, () => ({ status: 429, body: { success: false, message: 'Too many requests' } }));
  await assert.rejects(
    postFix.client.request('/api/posts', { method: 'POST', body: { content: 'once' } }),
    error => error instanceof ApiError && error.status === 429,
  );
  assert.equal(postFix.calls.length, 1);
});

test('writes are never replayed when a proxy returns 502', async t => {
  for (const method of ['POST', 'PATCH', 'PUT', 'DELETE']) {
    const { client, calls } = await fixture(t, () => ({ status: 502, raw: '<html>upstream unavailable</html>' }));
    await assert.rejects(client.request('/api/posts', { method, body: { content: 'once' } }), error => error instanceof ApiError && error.status === 502);
    assert.equal(calls.length, 1);
  }
});

test('login waits for gateway recovery using reads and sends credentials only once', async t => {
  let probes = 0;
  const { client, calls } = await fixture(t, call => {
    if (call.path === '/api/auth/me') {
      probes++;
      return probes < 3 ? { status: 502, raw: '<html>starting</html>' } : { status: 401, body: { success: false, message: 'unauthenticated' } };
    }
    return { body: { success: true, data: session } };
  });
  assert.deepEqual(await client.login('one@example.test', 'password'), session);
  assert.deepEqual(calls.map(call => `${call.method} ${call.path}`), [
    'GET /api/auth/me', 'GET /api/auth/me', 'GET /api/auth/me', 'POST /api/auth/login',
  ]);
  assert.deepEqual(calls.at(-1).body, { email: 'one@example.test', password: 'password' });
  assert.ok(calls.slice(0, -1).every(call => call.body === undefined));
});

test('aborting a pending retry prevents another HTTP request', async t => {
  const controller = new AbortController();
  let timer;
  const { client, calls } = await fixture(t, () => {
    timer = setTimeout(() => controller.abort(), 20);
    return { status: 503, raw: '<html>starting</html>' };
  }, { startupRetryMs: 100 });
  t.after(() => clearTimeout(timer));
  await assert.rejects(client.request('/api/feed/me', { signal: controller.signal }), error => error.name === 'AbortError');
  assert.equal(calls.length, 1);
});

test('session changes stop a pending retry before it can send old account headers', async t => {
  let timer;
  const { client, calls } = await fixture(t, () => {
    timer = setTimeout(() => client.setSession(null), 20);
    return { status: 502, raw: '<html>starting</html>' };
  }, { startupRetryMs: 100 });
  t.after(() => clearTimeout(timer));
  client.setSession(session);
  await assert.rejects(client.request('/api/feed/me'), SessionChangedError);
  assert.equal(calls.length, 1);
});

test('an unavailable backend eventually returns its error instead of retrying forever', { timeout: 2_000 }, async t => {
  const { client, calls } = await fixture(t, () => ({ status: 502, raw: '<html>still unavailable</html>' }), { startupRetryMs: 5, maxStartupWaitMs: 30 });
  await assert.rejects(client.request('/api/feed/me'), error => error instanceof ApiError && error.status === 502);
  assert.ok(calls.length >= 1);
});

test('structured backend errors preserve their message, code and details without retries', async t => {
  for (const status of [502, 503, 504]) {
    const { client, calls } = await fixture(t, () => ({ status, body: {
      success: false, message: 'Amenity filter service is temporarily unavailable',
      code: 'FEATURE_UNAVAILABLE', details: { feature: 'amenity-filter' },
    } }), { maxStartupWaitMs: 30 });
    await assert.rejects(client.request('/api/places'), error => error instanceof ApiError
      && error.status === status && error.code === 'FEATURE_UNAVAILABLE'
      && error.message === 'Amenity filter service is temporarily unavailable'
      && error.details?.feature === 'amenity-filter');
    assert.equal(calls.length, 1);
  }
});

test('native Gateway unavailable envelopes recover while feature services are starting', async t => {
  for (const message of ['Unable to find instance for POST-SERVICE', 'Dịch vụ tạm thời không khả dụng. Vui lòng thử lại sau.']) {
    let starting = true;
    const { client, calls } = await fixture(t, () => {
      if (starting) { starting = false; return { status: 503, body: { success: false, message, timestamp: '2026-12-06T09:00:00Z' } }; }
      return { body: { success: true, data: ['loaded'] } };
    });
    assert.deepEqual(await client.request('/api/places'), ['loaded']);
    assert.equal(calls.length, 2);
  }
});

function makeJwt(expSeconds) {
  const encode = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
  return `${encode({ alg: 'HS512', typ: 'JWT' })}.${encode({ sub: 'user-1', exp: expSeconds })}.sig`;
}

test('ensureFreshAccessToken refreshes expired/expiring JWTs and skips fresh or opaque tokens', async t => {
  const nowSec = Math.floor(Date.now() / 1000);
  const freshJwt = makeJwt(nowSec + 600);
  const expiredJwt = makeJwt(nowSec - 30);
  const renewedJwt = makeJwt(nowSec + 900);

  const { client, calls } = await fixture(t, call => {
    if (call.path === '/api/auth/refresh') {
      return { body: { success: true, data: { accessToken: renewedJwt, refreshToken: 'refresh-2' } } };
    }
    return { status: 404, body: { success: false, message: 'not found' } };
  });

  // 1. Fresh JWT does not trigger /api/auth/refresh
  client.setSession({ ...session, accessToken: freshJwt });
  assert.equal(await client.ensureFreshAccessToken(), freshJwt);
  assert.equal(calls.length, 0);

  // 2. Opaque non-JWT token does not trigger refresh unless forced
  client.setSession({ ...session, accessToken: 'opaque-test-token' });
  assert.equal(await client.ensureFreshAccessToken(), 'opaque-test-token');
  assert.equal(calls.length, 0);

  // 3. Expired JWT proactively triggers single-flight /api/auth/refresh
  client.setSession({ ...session, accessToken: expiredJwt });
  assert.equal(await client.ensureFreshAccessToken(), renewedJwt);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, '/api/auth/refresh');
  assert.equal(client.getSession().accessToken, renewedJwt);
});

test('default maxStartupWaitMs is capped at 15 seconds so Retry never hangs for minutes', () => {
  assert.equal(DEFAULT_MAX_STARTUP_WAIT_MS, 15_000);
});
