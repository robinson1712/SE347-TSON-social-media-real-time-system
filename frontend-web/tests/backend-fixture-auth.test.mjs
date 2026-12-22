import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { createRequire } from 'node:module';
import { createFixture } from './backend-fixture.mjs';

const require = createRequire(import.meta.url);
const WebSocket = require('next/dist/compiled/ws');
let fixture;
let origin;

async function call(path, { body, token, method = 'GET', headers = {} } = {}) {
  const response = await fetch(origin + path, {
    method,
    headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(token === undefined ? {} : { Authorization: token }), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { response, payload: await response.json() };
}

function stomp(endpoint, token) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(origin.replace(/^http/, 'ws') + endpoint + '?token=' + encodeURIComponent(token));
    const timer = setTimeout(() => { socket.terminate(); reject(new Error('STOMP timeout')); }, 3000);
    socket.once('open', () => socket.send('CONNECT\naccept-version:1.2\n\n\0'));
    socket.on('message', data => {
      if (!data.toString().startsWith('CONNECTED\n')) return;
      clearTimeout(timer);
      resolve(socket);
    });
    socket.once('error', error => { clearTimeout(timer); reject(error); });
  });
}

function rejectedUpgrade(endpoint, token) {
  return new Promise((resolve, reject) => {
    const query = token === undefined ? '' : '?token=' + encodeURIComponent(token);
    const socket = new WebSocket(origin.replace(/^http/, 'ws') + endpoint + query);
    const timer = setTimeout(() => { socket.terminate(); reject(new Error('websocket timeout')); }, 3000);
    socket.once('unexpected-response', (_request, response) => {
      clearTimeout(timer);
      const status = response.statusCode;
      response.resume();
      resolve(status);
    });
    socket.once('open', () => { clearTimeout(timer); socket.close(); resolve(101); });
    socket.once('error', error => { if (error.message.includes('401')) return; clearTimeout(timer); reject(error); });
  });
}

before(async () => {
  fixture = createFixture({ port: 0 });
  await fixture.listen();
  origin = 'http://127.0.0.1:' + fixture.server.address().port;
});
after(async () => fixture.close());
beforeEach(async () => {
  const { response } = await call('/__test/reset', { method: 'POST', body: {} });
  assert.equal(response.status, 200);
});

test('preserves USER accounts and group ADMIN does not imply system ADMIN', async () => {
  for (const [email, id] of [['son@example.test', 'user-1'], ['friend@example.test', 'user-2']]) {
    const login = await call('/api/auth/login', { method: 'POST', body: { email, password: 'Passw0rd!test' } });
    assert.equal(login.response.status, 200);
    assert.equal(login.payload.data.accountId, id);
    const refresh = await call('/api/auth/refresh', { method: 'POST', body: { refreshToken: 'refresh-' + id } });
    assert.equal(refresh.payload.data.accessToken, 'access-' + id);
    const me = await call('/api/auth/me', { token: 'Bearer access-' + id });
    assert.deepEqual(me.payload.data.roles, ['USER']);
    assert.equal(me.payload.data.id, id);
    const profile = await call('/api/users/me', { token: 'Bearer access-' + id });
    assert.equal(profile.payload.data.id, id);
  }
  const state = (await call('/__test/state')).payload;
  assert.ok(state.profiles.some(profile => profile.id === 'user-1'));
  assert.deepEqual((await call('/api/auth/me', { token: 'Bearer access-user-1' })).payload.data.roles, ['USER']);
});

test('Admin login and refresh expose coherent auth and profile identity', async () => {
  const login = await call('/api/auth/login', { method: 'POST', body: { email: 'admin@example.test', password: 'Passw0rd!test' } });
  assert.equal(login.response.status, 200);
  assert.deepEqual(login.payload.data, { accountId: 'admin-1', email: 'admin@example.test', accessToken: 'access-admin-1', refreshToken: 'refresh-admin-1' });
  const refresh = await call('/api/auth/refresh', { method: 'POST', body: { refreshToken: login.payload.data.refreshToken } });
  assert.equal(refresh.response.status, 200);
  const token = 'Bearer ' + refresh.payload.data.accessToken;
  const me = await call('/api/auth/me', { token });
  assert.equal(me.response.status, 200);
  assert.deepEqual(me.payload.data, { id: 'admin-1', email: 'admin@example.test', roles: ['ADMIN'], status: 'ACTIVE' });
  const profile = await call('/api/users/me', { token });
  assert.equal(profile.response.status, 200);
  assert.equal(profile.payload.data.id, 'admin-1');
  assert.equal(profile.payload.data.fullName, 'Fixture Admin');
});

test('rejects missing, malformed, and unknown HTTP credentials', async () => {
  for (const body of [{}, { email: 'admin@example.test' }, { email: 'unknown@example.test', password: 'Passw0rd!test' }, { email: 'admin@example.test', password: 'wrong' }, null]) {
    assert.equal((await call('/api/auth/login', { method: 'POST', body })).response.status, 401);
  }
  assert.equal((await call('/api/auth/refresh', { method: 'POST', body: { refreshToken: 'refresh-unknown' } })).response.status, 401);
  for (const token of [undefined, 'Basic access-admin-1', 'Bearer', 'Bearer access-unknown', 'access-admin-1']) {
    assert.equal((await call('/api/auth/me', { token })).response.status, 401);
  }
});

test('accepts Admin on both real websocket handshakes and records actor identity', async () => {
  const sockets = [];
  try {
    for (const endpoint of ['/ws/websocket', '/ws-notifications/websocket']) sockets.push(await stomp(endpoint, 'access-admin-1'));
    const events = (await call('/__test/state')).payload.wsEvents;
    for (const endpoint of ['/ws/websocket', '/ws-notifications/websocket']) {
      assert.ok(events.some(e => e.event === 'upgrade' && e.endpoint === endpoint && e.tokenValid));
      assert.ok(events.some(e => e.event === 'connected' && e.endpoint === endpoint && e.actor === 'admin-1'));
      assert.ok(events.some(e => e.event === 'frame' && e.endpoint === endpoint && e.actor === 'admin-1' && e.command === 'CONNECT'));
    }
  } finally {
    await Promise.all(sockets.map(socket => new Promise(resolve => {
      if (socket.readyState === WebSocket.CLOSED) return resolve();
      socket.once('close', resolve);
      socket.close();
    })));
  }
});

test('rejects unknown tokens on both websocket endpoints', async () => {
  for (const endpoint of ['/ws/websocket', '/ws-notifications/websocket']) {
    assert.equal(await rejectedUpgrade(endpoint, undefined), 401);
    assert.equal(await rejectedUpgrade(endpoint, 'access-unknown'), 401);
  }
  const events = (await call('/__test/state')).payload.wsEvents;
  assert.ok(events.some(e => e.event === 'upgrade' && e.endpoint === '/ws/websocket' && !e.tokenValid));
  assert.ok(events.some(e => e.event === 'upgrade' && e.endpoint === '/ws-notifications/websocket' && !e.tokenValid));
});

test('SE214-31 & PR108-5: computePlaceRating keeps only each author latest PUBLISHED review and falls back when none exist', async () => {
  await call('/__test/seed-place', {
    method: 'POST',
    body: {
      place: {
        id: 'place-dedup',
        name: 'Dedup Cafe',
        primaryCategoryId: 'cafe',
        secondaryCategoryIds: [],
        businessStatus: 'ACTIVE',
        recordStatus: 'ACTIVE',
        location: { address: '123 Test', latitude: 10.77, longitude: 106.66 },
      },
    },
  });
  await call('/__test/seed-place', {
    method: 'POST',
    body: {
      place: {
        id: 'place-empty',
        name: 'Empty Cafe',
        primaryCategoryId: 'cafe',
        secondaryCategoryIds: [],
        businessStatus: 'ACTIVE',
        recordStatus: 'ACTIVE',
        location: { address: '456 Test', latitude: 10.77, longitude: 106.66 },
      },
      rating: { placeId: 'place-empty', rating: 4.5, nReview: 9, summaryVersion: 2 },
    },
  });

  const first = await call('/api/posts', {
    method: 'POST',
    token: 'Bearer access-user-1',
    headers: { 'Idempotency-Key': 'dedup-r1' },
    body: { postType: 'REVIEW', placeId: 'place-dedup', visibility: 'PUBLIC', content: 'First review', review: { authorScore: 1 } },
  });
  assert.equal(first.response.status, 201);
  await new Promise(resolve => setTimeout(resolve, 15));
  const second = await call('/api/posts', {
    method: 'POST',
    token: 'Bearer access-user-1',
    headers: { 'Idempotency-Key': 'dedup-r2' },
    body: { postType: 'REVIEW', placeId: 'place-dedup', visibility: 'PUBLIC', content: 'Latest review', review: { authorScore: 5 } },
  });
  assert.equal(second.response.status, 201);
  const other = await call('/api/posts', {
    method: 'POST',
    token: 'Bearer access-user-2',
    headers: { 'Idempotency-Key': 'dedup-r3' },
    body: { postType: 'REVIEW', placeId: 'place-dedup', visibility: 'PUBLIC', content: 'Other author', review: { authorScore: 3 } },
  });
  assert.equal(other.response.status, 201);

  const rating = await call('/api/places/place-dedup/rating');
  assert.equal(rating.response.status, 200);
  assert.equal(rating.payload.data.nReview, 2, 'same author must only count once');
  assert.equal(rating.payload.data.rating, 4, 'only latest review (5) and user-2 (3) contribute');

  const fallback = await call('/api/places/place-empty/rating');
  assert.equal(fallback.response.status, 200);
  assert.equal(fallback.payload.data.nReview, 9);
  assert.equal(fallback.payload.data.rating, 4.5);
});
