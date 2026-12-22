import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { createFixture } from './backend-fixture.mjs';

const validPng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64',
);
const user1 = 'Bearer access-user-1';
const user2 = 'Bearer access-user-2';
const admin = 'Bearer access-admin-1';

let fixture, origin, keySeq = 0;
const nextKey = (prefix = 'idem') => `${prefix}-${++keySeq}`;

async function call(path, { method = 'GET', token = user1, body, idempotencyKey, headers = {} } = {}) {
  const reqHeaders = {
    ...(token ? { Authorization: token } : {}),
    ...(idempotencyKey !== undefined ? { 'Idempotency-Key': idempotencyKey } : {}),
    ...(body instanceof FormData ? {} : body === undefined ? {} : { 'Content-Type': 'application/json' }),
    ...headers,
  };
  const response = await fetch(origin + path, {
    method,
    headers: reqHeaders,
    ...(body === undefined ? {} : { body: body instanceof FormData ? body : JSON.stringify(body) }),
  });
  return { response, payload: await response.json() };
}

async function rawCall(path, { method = 'POST', token = user1, rawBody, idempotencyKey } = {}) {
  const response = await fetch(origin + path, {
    method,
    headers: {
      ...(token ? { Authorization: token } : {}),
      ...(idempotencyKey !== undefined ? { 'Idempotency-Key': idempotencyKey } : {}),
      'Content-Type': 'application/json',
    },
    body: rawBody,
  });
  return { response, payload: await response.json() };
}

async function upload({ token = user1, purpose = 'POST', type = 'image/png', bytes = validPng, filename = 'tiny.png' } = {}) {
  const form = new FormData();
  form.append('purpose', purpose);
  form.append('file', new Blob([bytes], { type }), filename);
  return call('/api/media/upload', { method: 'POST', token, body: form });
}

function createBody(imageIds, overrides = {}) {
  return {
    name: 'Branch B',
    primaryCategoryId: 'cafe',
    imageIds,
    address: '268 Ly Thuong Kiet',
    ...overrides,
  };
}

async function getState() {
  return (await call('/__test/state', { token: null })).payload;
}

async function snapshotState(proposalId) {
  const state = await getState();
  const detail = proposalId ? (await call(`/api/place-proposals/${proposalId}`, { token: admin })).payload.data : null;
  return {
    proposalCount: state.placeProposals.length,
    placeCount: state.places.length,
    detail,
  };
}

async function createPending({ token = user1, overrides = {}, key = nextKey('create') } = {}) {
  const uploaded = await upload({ token });
  assert.equal(uploaded.response.status, 200);
  const created = await call('/api/place-proposals', {
    method: 'POST',
    token,
    idempotencyKey: key,
    body: createBody([uploaded.payload.data.id], overrides),
  });
  assert.equal(created.response.status, 201);
  return { uploaded: uploaded.payload.data, proposal: created.payload.data, key };
}

before(async () => {
  fixture = createFixture({ port: 0 });
  await fixture.listen();
  origin = 'http://127.0.0.1:' + fixture.server.address().port;
});

after(async () => fixture.close());

beforeEach(async () => {
  keySeq = 0;
  await call('/__test/reset', { method: 'POST', token: null, body: {} });
});

test('CORS preflight advertises Idempotency-Key and valid create/decision smoke succeeds first', async () => {
  const preflight = await fetch(origin + '/api/place-proposals', { method: 'OPTIONS' });
  assert.equal(preflight.status, 204);
  const allowedHeaders = (preflight.headers.get('access-control-allow-headers') || '').split(',').map(item => item.trim());
  assert.ok(allowedHeaders.includes('Content-Type'));
  assert.ok(allowedHeaders.includes('Authorization'));
  assert.ok(allowedHeaders.includes('Idempotency-Key'));
  assert.ok(allowedHeaders.includes('X-Fanpage-Id'));

  const uploaded = await upload();
  assert.equal(uploaded.response.status, 200);
  assert.match(uploaded.payload.data.id, /^media-/);
  assert.match(uploaded.payload.data.url, /^\/api\/media\/media-\d+\/content\/tiny\.png$/);

  const createKey = 'smoke-create-1';
  const created = await call('/api/place-proposals', {
    method: 'POST',
    idempotencyKey: createKey,
    body: {
      name: '  Cafe Smoke  ',
      primaryCategoryId: 'cafe',
      secondaryCategoryIds: ['restaurant-food'],
      imageIds: [uploaded.payload.data.id],
      address: '  268 Ly Thuong Kiet  ',
      latitude: 10.7735,
      longitude: 106.659,
    },
  });
  assert.equal(created.response.status, 201);
  assert.equal(created.payload.success, true);
  const view = created.payload.data;
  assert.deepEqual(view, {
    id: view.id,
    status: 'PENDING',
    name: 'Cafe Smoke',
    primaryCategoryId: 'cafe',
    secondaryCategoryIds: ['restaurant-food'],
    imageIds: [uploaded.payload.data.id],
    address: '268 Ly Thuong Kiet',
    latitude: 10.7735,
    longitude: 106.659,
    createdAt: view.createdAt,
  });
  for (const forbidden of ['ownerId', 'proposerId', 'requestId', 'image', 'coordinates', 'placeId', 'rejectionReason']) {
    assert.equal(Object.hasOwn(view, forbidden), false, `ProposalView must omit ${forbidden}`);
  }

  const decisionKey = 'smoke-decision-1';
  const decided = await call(`/api/place-proposals/${view.id}/decision`, {
    method: 'POST',
    token: admin,
    idempotencyKey: decisionKey,
    body: {
      decision: 'APPROVE',
      location: { address: '268 Ly Thuong Kiet, Q10', latitude: 10.7736, longitude: 106.6591 },
    },
  });
  assert.equal(decided.response.status, 200);
  assert.equal(decided.payload.data.status, 'APPROVED');
  assert.equal(decided.payload.data.address, '268 Ly Thuong Kiet, Q10');
  assert.equal(decided.payload.data.latitude, 10.7736);
  assert.equal(decided.payload.data.longitude, 106.6591);
  assert.match(decided.payload.data.placeId, /^place-/);

  const state = await getState();
  const createReq = state.requests.find(r => r.method === 'POST' && r.path === '/api/place-proposals');
  const decideReq = state.requests.find(r => r.method === 'POST' && r.path === `/api/place-proposals/${view.id}/decision`);
  assert.equal(createReq.headers.idempotencyKey, createKey);
  assert.equal(decideReq.headers.idempotencyKey, decisionKey);
});

test('POST media upload validation, 1-20 image limits, foreign/video/forged rejection, and media ACLs', async () => {
  // Fake PLACE_PROPOSAL purpose is removed; only Java MediaPurpose values are accepted.
  const fakePurpose = await upload({ purpose: 'PLACE_PROPOSAL' });
  assert.equal(fakePurpose.response.status, 400);

  // Forged bytes, header-only/truncated PNG, empty file, and >10MB image rejected before recording media.
  const forged = await upload({ bytes: Buffer.from('this is text, not a PNG'), filename: 'forged.png' });
  assert.equal(forged.response.status, 400);
  for (const len of [0, 8, 33, 45]) {
    const truncated = await upload({ bytes: validPng.subarray(0, len), filename: `trunc-${len}.png` });
    assert.equal(truncated.response.status, 400, `${len}-byte PNG must fail`);
  }
  const tooBig = await upload({ bytes: Buffer.alloc(10 * 1024 * 1024 + 1), filename: 'huge.png' });
  assert.equal(tooBig.response.status, 400);
  assert.equal((await getState()).uploads.length, 0);

  // Video upload with purpose=POST still works (up to 50MB), but proposals reject non-image media with 422.
  const postVideo = await upload({ type: 'video/mp4', bytes: Buffer.from('mp4-bytes'), filename: 'clip.mp4' });
  assert.equal(postVideo.response.status, 200);
  const videoProposal = await call('/api/place-proposals', {
    method: 'POST',
    idempotencyKey: nextKey(),
    body: createBody([postVideo.payload.data.id]),
  });
  assert.equal(videoProposal.response.status, 422);
  assert.equal(videoProposal.payload.code, 'INVALID_MEDIA');

  // Upload 21 valid images for user-1 and 1 image for user-2.
  const user1Images = [];
  for (let i = 0; i < 21; i++) {
    const res = await upload({ filename: `img-${i}.png` });
    assert.equal(res.response.status, 200);
    user1Images.push(res.payload.data);
  }
  const user2Image = (await upload({ token: user2, filename: 'u2.png' })).payload.data;

  // Empty, duplicate, 21 images -> 422 INVALID_PROPOSAL; missing media -> 422 INVALID_MEDIA; foreign media -> 403 FORBIDDEN.
  for (const imageIds of [[], [user1Images[0].id, user1Images[0].id], user1Images.map(m => m.id)]) {
    const res = await call('/api/place-proposals', {
      method: 'POST',
      idempotencyKey: nextKey(),
      body: createBody(imageIds),
    });
    assert.equal(res.response.status, 422);
    assert.equal(res.payload.code, 'INVALID_PROPOSAL');
  }
  const missingMedia = await call('/api/place-proposals', {
    method: 'POST',
    idempotencyKey: nextKey(),
    body: createBody(['media-does-not-exist']),
  });
  assert.equal(missingMedia.response.status, 422);
  assert.equal(missingMedia.payload.code, 'INVALID_MEDIA');

  const foreignMedia = await call('/api/place-proposals', {
    method: 'POST',
    idempotencyKey: nextKey(),
    body: createBody([user2Image.id]),
  });
  assert.equal(foreignMedia.response.status, 403);
  assert.equal(foreignMedia.payload.code, 'FORBIDDEN');

  // Exactly 20 unique owned images succeeds.
  const maxProposal = await call('/api/place-proposals', {
    method: 'POST',
    idempotencyKey: nextKey(),
    body: createBody(user1Images.slice(0, 20).map(m => m.id)),
  });
  assert.equal(maxProposal.response.status, 201);
  assert.equal(maxProposal.payload.data.imageIds.length, 20);

  // Proposal media visibility: owner & Admin can read metadata and bytes; unrelated user-2 denied.
  const linkedMedia = user1Images[0];
  assert.equal((await call(`/api/media/${linkedMedia.id}`, { token: user1 })).response.status, 200);
  assert.equal((await call(`/api/media/${linkedMedia.id}`, { token: admin })).response.status, 200);
  assert.equal((await call(`/api/media/${linkedMedia.id}`, { token: user2 })).response.status, 404);

  const ownerBytes = await fetch(origin + linkedMedia.url, { headers: { Authorization: user1 } });
  const adminBytes = await fetch(origin + linkedMedia.url, { headers: { Authorization: admin } });
  const outsiderBytes = await fetch(origin + linkedMedia.url, { headers: { Authorization: user2 } });
  assert.equal(ownerBytes.status, 200);
  assert.equal(adminBytes.status, 200);
  assert.equal(outsiderBytes.status, 403);

  // Unlinked private POST media ACL remains intact (SE214-28): user-2 gets 403 on bytes and 404 on metadata.
  const privateMedia = user1Images[20];
  const privatePost = await call('/api/posts', {
    method: 'POST',
    token: user1,
    body: { content: 'Private post', mediaUrls: [privateMedia.url], privacy: 'PRIVATE' },
  });
  assert.equal(privatePost.response.status, 201);
  assert.equal((await fetch(origin + privateMedia.url, { headers: { Authorization: user1 } })).status, 200);
  assert.equal((await fetch(origin + privateMedia.url, { headers: { Authorization: user2 } })).status, 403);
  assert.equal((await call(`/api/media/${privateMedia.id}`, { token: user2 })).response.status, 404);
});

test('create validates V3 categories, secondaryCategoryIds, flat omitted fields, and Idempotency-Key semantics', async () => {
  const img1 = (await upload({ token: user1 })).payload.data;
  const img2 = (await upload({ token: user2 })).payload.data;

  // Missing, blank, and >128 char Idempotency-Key -> 400 INVALID_REQUEST without creating state.
  for (const key of [undefined, '', '   ', 'k'.repeat(129)]) {
    const res = await call('/api/place-proposals', {
      method: 'POST',
      idempotencyKey: key,
      body: createBody([img1.id]),
    });
    assert.equal(res.response.status, 400);
    assert.equal(res.payload.code, 'INVALID_REQUEST');
  }

  // Invalid categories & secondaryCategoryIds -> 422 before claiming idempotency key.
  const reusableKey = 'reusable-after-validation-error';
  for (const overrides of [
    { primaryCategoryId: 'unknown-cat' },
    { primaryCategoryId: 'cafe', secondaryCategoryIds: ['cafe'] },
    { primaryCategoryId: 'cafe', secondaryCategoryIds: ['unknown-cat'] },
  ]) {
    const res = await call('/api/place-proposals', {
      method: 'POST',
      idempotencyKey: reusableKey,
      body: createBody([img1.id], overrides),
    });
    assert.equal(res.response.status, 422);
    assert.equal(res.payload.code, 'INVALID_CATEGORY');
  }
  for (const overrides of [
    { name: '   ' },
    { name: 'x'.repeat(256) },
    { primaryCategoryId: ' ' },
    { secondaryCategoryIds: ['restaurant-food', 'restaurant-food'] },
    { secondaryCategoryIds: [''] },
    { secondaryCategoryIds: 'restaurant-food' },
  ]) {
    const res = await call('/api/place-proposals', {
      method: 'POST',
      idempotencyKey: reusableKey,
      body: createBody([img1.id], overrides),
    });
    assert.equal(res.response.status, 422);
    assert.equal(res.payload.code, 'INVALID_PROPOSAL');
  }
  assert.equal((await getState()).placeProposals.length, 0);

  // All 3 V3 categories work; reusableKey was NOT claimed by earlier 422s.
  for (const [idx, cat] of ['cafe', 'restaurant-food', 'fashion-store'].entries()) {
    const key = idx === 0 ? reusableKey : nextKey('cat');
    const res = await call('/api/place-proposals', {
      method: 'POST',
      idempotencyKey: key,
      body: createBody([img1.id], { primaryCategoryId: cat }),
    });
    assert.equal(res.response.status, 201);
    assert.equal(res.payload.data.primaryCategoryId, cat);
    assert.equal(Object.hasOwn(res.payload.data, 'latitude'), false);
    assert.equal(Object.hasOwn(res.payload.data, 'longitude'), false);
    assert.equal(Object.hasOwn(res.payload.data, 'placeId'), false);
  }

  // Pin-only omits address in response; address-only omits latitude/longitude.
  const pinOnly = await call('/api/place-proposals', {
    method: 'POST',
    idempotencyKey: nextKey('pin-only'),
    body: { name: 'Pin Only', primaryCategoryId: 'cafe', imageIds: [img1.id], latitude: 12, longitude: 34 },
  });
  assert.equal(pinOnly.response.status, 201);
  assert.equal(Object.hasOwn(pinOnly.payload.data, 'address'), false);
  assert.equal(pinOnly.payload.data.latitude, 12);
  assert.equal(pinOnly.payload.data.longitude, 34);

  // Idempotency replay (sequential + concurrent), 409 conflict on different body, independent across actors.
  const sharedKey = 'x'.repeat(128); // exact max 128 chars is valid
  const sameBody = createBody([img1.id], { name: 'Idem Spot' });
  const [c1, c2] = await Promise.all([
    call('/api/place-proposals', { method: 'POST', idempotencyKey: sharedKey, body: sameBody }),
    call('/api/place-proposals', { method: 'POST', idempotencyKey: sharedKey, body: sameBody }),
  ]);
  assert.deepEqual([c1.response.status, c2.response.status], [201, 201]);
  assert.deepEqual(c1.payload.data, c2.payload.data);

  const conflict = await call('/api/place-proposals', {
    method: 'POST',
    idempotencyKey: sharedKey,
    body: createBody([img1.id], { name: 'Different Spot' }),
  });
  assert.equal(conflict.response.status, 409);
  assert.equal(conflict.payload.code, 'IDEMPOTENCY_CONFLICT');

  const otherActor = await call('/api/place-proposals', {
    method: 'POST',
    token: user2,
    idempotencyKey: sharedKey,
    body: createBody([img2.id], { name: 'User2 Spot' }),
  });
  assert.equal(otherActor.response.status, 201);
  assert.notEqual(otherActor.payload.data.id, c1.payload.data.id);
});

test('GET /api/place-proposals/{id} visibility, /mine removal, and GET /api/place-proposals pagination/auth', async () => {
  const { proposal: p1 } = await createPending({ overrides: { name: 'First', address: 'Addr 1' } });
  const { proposal: p2 } = await createPending({
    overrides: { name: 'Second', address: undefined, latitude: 12, longitude: 34 },
  });
  const { proposal: p3 } = await createPending({ token: user2, overrides: { name: 'Third', address: 'Addr 3' } });

  // Author and Admin see 200; outsider USER gets 404; missing ID gets 404; /mine removed (404); unauth gets 401.
  assert.equal((await call(`/api/place-proposals/${p1.id}`, { token: user1 })).response.status, 200);
  const adminReadP2 = await call(`/api/place-proposals/${p2.id}`, { token: admin });
  assert.equal(adminReadP2.response.status, 200);
  assert.equal(Object.hasOwn(adminReadP2.payload.data, 'address'), false);
  assert.equal(Object.hasOwn(adminReadP2.payload.data, 'placeId'), false);

  const outsider = await call(`/api/place-proposals/${p1.id}`, { token: user2 });
  assert.equal(outsider.response.status, 404);
  assert.equal(outsider.payload.code, 'PROPOSAL_NOT_FOUND');

  const missing = await call('/api/place-proposals/missing-id', { token: admin });
  assert.equal(missing.response.status, 404);
  assert.equal(missing.payload.code, 'PROPOSAL_NOT_FOUND');

  const removedMine = await call('/api/place-proposals/mine', { token: user1 });
  assert.equal(removedMine.response.status, 404);
  assert.equal(removedMine.payload.code, 'PROPOSAL_NOT_FOUND');

  assert.equal((await call(`/api/place-proposals/${p1.id}`, { token: null })).response.status, 401);
  assert.equal((await call('/api/place-proposals', { token: null })).response.status, 401);

  // USER (including group ADMIN user-1) gets 403 on pending queue.
  assert.equal((await call('/api/place-proposals?page=0&size=20', { token: user1 })).response.status, 403);
  assert.equal((await call('/api/place-proposals?page=0&size=20', { token: user2 })).response.status, 403);

  // Invalid page/size -> 400 INVALID_REQUEST.
  for (const query of ['?page=-1&size=20', '?page=abc&size=20', '?page=0&size=0', '?page=0&size=101', '?page=0&size=1.5']) {
    const bad = await call('/api/place-proposals' + query, { token: admin });
    assert.equal(bad.response.status, 400, query);
    assert.equal(bad.payload.code, 'INVALID_REQUEST');
  }

  // Default pagination and ordered createdAt ASC, id ASC across pages.
  const all = await call('/api/place-proposals', { token: admin });
  assert.equal(all.response.status, 200);
  assert.deepEqual(all.payload.data.map(p => p.id), [p1.id, p2.id, p3.id]);

  const page0 = await call('/api/place-proposals?page=0&size=2', { token: admin });
  const page1 = await call('/api/place-proposals?page=1&size=2', { token: admin });
  assert.deepEqual(page0.payload.data.map(p => p.id), [p1.id, p2.id]);
  assert.deepEqual(page1.payload.data.map(p => p.id), [p3.id]);
});

test('AT-44 coordinate and payload vectors on POST /api/place-proposals (valid + 422 + 400 without mutation)', async () => {
  const uploaded = (await upload()).payload.data;

  // 1. Valid coordinate vectors (including zero and exact boundaries).
  const validCoords = [
    [0, 0],
    [-90, -180],
    [90, 180],
    [-90, 180],
    [90, -180],
    [0, 34],
  ];
  let baselineProposal = null;
  for (const [lat, lon] of validCoords) {
    const res = await call('/api/place-proposals', {
      method: 'POST',
      idempotencyKey: nextKey('valid-create'),
      body: {
        name: `Coord ${lat},${lon}`,
        primaryCategoryId: 'cafe',
        imageIds: [uploaded.id],
        latitude: lat,
        longitude: lon,
      },
    });
    assert.equal(res.response.status, 201, `(${lat}, ${lon}) must succeed`);
    assert.equal(res.payload.data.latitude, lat);
    assert.equal(res.payload.data.longitude, lon);
    assert.equal(Object.hasOwn(res.payload.data, 'address'), false);
    baselineProposal = res.payload.data;
  }

  // 2. Invalid 422 vectors (before & after state must remain untouched).
  const invalid422Bodies = [
    { name: 'No loc', primaryCategoryId: 'cafe', imageIds: [uploaded.id] },
    { name: 'Blank addr', primaryCategoryId: 'cafe', imageIds: [uploaded.id], address: '   ' },
    { name: 'Null addr', primaryCategoryId: 'cafe', imageIds: [uploaded.id], address: null, latitude: 10, longitude: 10 },
    { name: 'Missing lat', primaryCategoryId: 'cafe', imageIds: [uploaded.id], longitude: 34 },
    { name: 'Missing lon', primaryCategoryId: 'cafe', imageIds: [uploaded.id], latitude: 12 },
    { name: 'Null lat', primaryCategoryId: 'cafe', imageIds: [uploaded.id], latitude: null, longitude: 34 },
    { name: 'String lat', primaryCategoryId: 'cafe', imageIds: [uploaded.id], latitude: '12', longitude: 34 },
    { name: 'Lat 91', primaryCategoryId: 'cafe', imageIds: [uploaded.id], latitude: 91, longitude: 10 },
    { name: 'Lat -91', primaryCategoryId: 'cafe', imageIds: [uploaded.id], latitude: -91, longitude: 10 },
    { name: 'Lon 181', primaryCategoryId: 'cafe', imageIds: [uploaded.id], latitude: 10, longitude: 181 },
    { name: 'Lon -181', primaryCategoryId: 'cafe', imageIds: [uploaded.id], latitude: 10, longitude: -181 },
    { name: 'Swapped', primaryCategoryId: 'cafe', imageIds: [uploaded.id], latitude: 106.69, longitude: 10.77 },
  ];
  for (const body of invalid422Bodies) {
    const beforeSnap = await snapshotState(baselineProposal.id);
    const res = await call('/api/place-proposals', {
      method: 'POST',
      idempotencyKey: nextKey('bad-create'),
      body,
    });
    assert.equal(res.response.status, 422, JSON.stringify(body));
    assert.equal(res.payload.code, 'INVALID_LOCATION');
    assert.deepEqual(await snapshotState(baselineProposal.id), beforeSnap);
  }

  // Raw valid-JSON overflow 1e400 -> 422 INVALID_LOCATION.
  {
    const beforeSnap = await snapshotState(baselineProposal.id);
    const raw = `{"name":"Overflow","primaryCategoryId":"cafe","imageIds":["${uploaded.id}"],"latitude":1e400,"longitude":34}`;
    const res = await rawCall('/api/place-proposals', { idempotencyKey: nextKey('overflow'), rawBody: raw });
    assert.equal(res.response.status, 422);
    assert.equal(res.payload.code, 'INVALID_LOCATION');
    assert.deepEqual(await snapshotState(baselineProposal.id), beforeSnap);
  }

  // 3. Malformed 400 vectors: raw NaN and truncated JSON.
  for (const [label, raw] of [
    ['raw-NaN', `{"name":"NaN","primaryCategoryId":"cafe","imageIds":["${uploaded.id}"],"latitude":NaN,"longitude":34}`],
    ['truncated-JSON', `{"name":"Broken","primaryCategoryId":"cafe"`],
  ]) {
    const beforeSnap = await snapshotState(baselineProposal.id);
    const res = await rawCall('/api/place-proposals', { idempotencyKey: nextKey(label), rawBody: raw });
    assert.equal(res.response.status, 400, label);
    assert.equal(res.payload.success, false);
    assert.equal(res.payload.code, 'INVALID_REQUEST');
    assert.deepEqual(await snapshotState(baselineProposal.id), beforeSnap);
  }
});

test('AT-44 & AT-45 decision: auth, omitted vs explicit location, coordinate vectors, idempotency, and 409 conflicts', async () => {
  // 1. Valid decision smoke + all 6 AT-44 valid coordinates (plus omitted location when proposal already complete).
  const validCoords = [
    [0, 0],
    [-90, -180],
    [90, 180],
    [-90, 180],
    [90, -180],
    [0, 34],
  ];
  for (const [idx, [lat, lon]] of validCoords.entries()) {
    const { proposal } = await createPending({ overrides: { name: `Decide ${idx}`, address: `Addr ${idx}` } });
    const dKey = nextKey('approve');
    const body = { decision: 'APPROVE', location: { address: `Verified ${idx}`, latitude: lat, longitude: lon } };
    const [r1, r2] = await Promise.all([
      call(`/api/place-proposals/${proposal.id}/decision`, { method: 'POST', token: admin, idempotencyKey: dKey, body }),
      call(`/api/place-proposals/${proposal.id}/decision`, { method: 'POST', token: admin, idempotencyKey: dKey, body }),
    ]);
    assert.deepEqual([r1.response.status, r2.response.status], [200, 200]);
    assert.deepEqual(r1.payload.data, r2.payload.data);
    assert.equal(r1.payload.data.status, 'APPROVED');
    assert.equal(r1.payload.data.address, `Verified ${idx}`);
    assert.equal(r1.payload.data.latitude, lat);
    assert.equal(r1.payload.data.longitude, lon);
    assert.ok(r1.payload.data.placeId);

    // Same key with different body -> 409 IDEMPOTENCY_CONFLICT.
    const sameKeyConflict = await call(`/api/place-proposals/${proposal.id}/decision`, {
      method: 'POST',
      token: admin,
      idempotencyKey: dKey,
      body: { decision: 'APPROVE', location: { address: 'Other', latitude: 1, longitude: 2 } },
    });
    assert.equal(sameKeyConflict.response.status, 409);
    assert.equal(sameKeyConflict.payload.code, 'IDEMPOTENCY_CONFLICT');

    // New key with different location on already-approved proposal -> 409 PROPOSAL_ALREADY_DECIDED.
    const alreadyDecided = await call(`/api/place-proposals/${proposal.id}/decision`, {
      method: 'POST',
      token: admin,
      idempotencyKey: nextKey('diff'),
      body: { decision: 'APPROVE', location: { address: 'Other', latitude: 1, longitude: 2 } },
    });
    assert.equal(alreadyDecided.response.status, 409);
    assert.equal(alreadyDecided.payload.code, 'PROPOSAL_ALREADY_DECIDED');

    // New key with identical winning location -> 200 without creating a second Place.
    const sameLocNewKey = await call(`/api/place-proposals/${proposal.id}/decision`, {
      method: 'POST',
      token: admin,
      idempotencyKey: nextKey('same-loc'),
      body,
    });
    assert.equal(sameLocNewKey.response.status, 200);
    assert.deepEqual(sameLocNewKey.payload.data, r1.payload.data);
  }
  assert.equal((await getState()).places.length, validCoords.length);

  // 2. Omitted location succeeds ONLY when proposal already has complete saved address + coords.
  const { proposal: completeProp } = await createPending({
    overrides: { name: 'Complete', address: 'Saved Addr', latitude: 10.77, longitude: 106.69 },
  });
  const approveSaved = await call(`/api/place-proposals/${completeProp.id}/decision`, {
    method: 'POST',
    token: admin,
    idempotencyKey: nextKey('saved-loc'),
    body: { decision: 'APPROVE' },
  });
  assert.equal(approveSaved.response.status, 200);
  assert.equal(approveSaved.payload.data.address, 'Saved Addr');
  assert.equal(approveSaved.payload.data.latitude, 10.77);
  assert.equal(approveSaved.payload.data.longitude, 106.69);

  // Incomplete proposals (address-only and pin-only) reject omitted location with 422 INVALID_LOCATION.
  const { proposal: addrOnly } = await createPending({ overrides: { name: 'AddrOnly', address: 'Only Addr' } });
  const { proposal: pinOnly } = await createPending({
    overrides: { name: 'PinOnly', address: undefined, latitude: 12, longitude: 34 },
  });
  for (const prop of [addrOnly, pinOnly]) {
    const beforeSnap = await snapshotState(prop.id);
    const res = await call(`/api/place-proposals/${prop.id}/decision`, {
      method: 'POST',
      token: admin,
      idempotencyKey: nextKey('incomplete'),
      body: { decision: 'APPROVE' },
    });
    assert.equal(res.response.status, 422);
    assert.equal(res.payload.code, 'INVALID_LOCATION');
    assert.deepEqual(await snapshotState(prop.id), beforeSnap);
  }

  // 3. Auth & missing-header & missing-proposal guards.
  const validDecision = { decision: 'APPROVE', location: { address: 'Verified', latitude: 0, longitude: 34 } };
  assert.equal((await call(`/api/place-proposals/${addrOnly.id}/decision`, { method: 'POST', token: null, idempotencyKey: nextKey(), body: validDecision })).response.status, 401);
  for (const nonAdmin of [user1, user2]) {
    const beforeSnap = await snapshotState(addrOnly.id);
    const res = await call(`/api/place-proposals/${addrOnly.id}/decision`, {
      method: 'POST',
      token: nonAdmin,
      idempotencyKey: nextKey(),
      body: validDecision,
    });
    assert.equal(res.response.status, 403);
    assert.equal(res.payload.code, 'FORBIDDEN');
    assert.deepEqual(await snapshotState(addrOnly.id), beforeSnap);
  }
  for (const badKey of [undefined, '', '  ', 'k'.repeat(129)]) {
    const res = await call(`/api/place-proposals/${addrOnly.id}/decision`, {
      method: 'POST',
      token: admin,
      idempotencyKey: badKey,
      body: validDecision,
    });
    assert.equal(res.response.status, 400);
    assert.equal(res.payload.code, 'INVALID_REQUEST');
  }
  assert.equal((await call('/api/place-proposals/does-not-exist/decision', {
    method: 'POST',
    token: admin,
    idempotencyKey: nextKey(),
    body: validDecision,
  })).response.status, 404);

  // 4. Invalid decision bodies (422 INVALID_DECISION) & invalid AT-44 location vectors (422 INVALID_LOCATION).
  for (const badDecision of [{}, { decision: 'REJECT' }, []]) {
    const beforeSnap = await snapshotState(addrOnly.id);
    const res = await call(`/api/place-proposals/${addrOnly.id}/decision`, {
      method: 'POST',
      token: admin,
      idempotencyKey: nextKey(),
      body: badDecision,
    });
    assert.equal(res.response.status, 422);
    assert.equal(res.payload.code, 'INVALID_DECISION');
    assert.deepEqual(await snapshotState(addrOnly.id), beforeSnap);
  }

  const invalidLocations = [
    null,
    {},
    { address: '   ', latitude: 0, longitude: 34 },
    { address: 'Addr', longitude: 34 },
    { address: 'Addr', latitude: 12 },
    { address: 'Addr', latitude: null, longitude: 34 },
    { address: 'Addr', latitude: '12', longitude: 34 },
    { address: 'Addr', latitude: 91, longitude: 34 },
    { address: 'Addr', latitude: -91, longitude: 34 },
    { address: 'Addr', latitude: 0, longitude: 181 },
    { address: 'Addr', latitude: 0, longitude: -181 },
    { address: 'Addr', latitude: 106.69, longitude: 10.77 },
  ];
  for (const location of invalidLocations) {
    const beforeSnap = await snapshotState(addrOnly.id);
    const res = await call(`/api/place-proposals/${addrOnly.id}/decision`, {
      method: 'POST',
      token: admin,
      idempotencyKey: nextKey(),
      body: { decision: 'APPROVE', location },
    });
    assert.equal(res.response.status, 422, JSON.stringify(location));
    assert.equal(res.payload.code, 'INVALID_LOCATION');
    assert.deepEqual(await snapshotState(addrOnly.id), beforeSnap);
  }

  // Raw valid-JSON overflow 1e400 -> 422 INVALID_LOCATION on decision.
  {
    const beforeSnap = await snapshotState(addrOnly.id);
    const raw = '{"decision":"APPROVE","location":{"address":"Addr","latitude":1e400,"longitude":34}}';
    const res = await rawCall(`/api/place-proposals/${addrOnly.id}/decision`, {
      token: admin,
      idempotencyKey: nextKey('overflow'),
      rawBody: raw,
    });
    assert.equal(res.response.status, 422);
    assert.equal(res.payload.code, 'INVALID_LOCATION');
    assert.deepEqual(await snapshotState(addrOnly.id), beforeSnap);
  }

  // Raw NaN and truncated JSON -> 400 INVALID_REQUEST on decision.
  for (const [label, raw] of [
    ['raw-NaN', '{"decision":"APPROVE","location":{"address":"Addr","latitude":NaN,"longitude":34}}'],
    ['truncated-JSON', '{"decision":"APPROVE","location":'],
  ]) {
    const beforeSnap = await snapshotState(addrOnly.id);
    const res = await rawCall(`/api/place-proposals/${addrOnly.id}/decision`, {
      token: admin,
      idempotencyKey: nextKey(label),
      rawBody: raw,
    });
    assert.equal(res.response.status, 400, label);
    assert.equal(res.payload.code, 'INVALID_REQUEST');
    assert.deepEqual(await snapshotState(addrOnly.id), beforeSnap);
  }
});

test('after-write test hooks (status, invalid-json, drop) work on BOTH create and decision and reject invalid hook configs', async () => {
  const uploaded = (await upload()).payload.data;

  // Reject invalid after-write hook configurations without arming failures.
  const baseHook = { path: '/api/place-proposals', method: 'POST', phase: 'after-write', response: 'status' };
  for (const override of [
    { path: '/api/posts' },
    { path: '/api/place-proposals/proposal-11' },
    { method: 'GET' },
    { response: 'unknown' },
    { delayMs: -1 },
    { delayMs: 2001 },
    { status: 400 },
  ]) {
    const bad = await call('/__test/fail-next', { method: 'POST', token: null, body: { ...baseHook, ...override } });
    assert.equal(bad.response.status, 400, JSON.stringify(override));
  }

  // After-write hooks on POST /api/place-proposals: commit once, replay same Idempotency-Key returns 201 with same ID.
  for (const mode of ['status', 'invalid-json', 'drop']) {
    const key = `after-create-${mode}`;
    const body = createBody([uploaded.id], { name: `After Create ${mode}` });
    const arm = await call('/__test/fail-next', {
      method: 'POST',
      token: null,
      body: { path: '/api/place-proposals', method: 'POST', phase: 'after-write', response: mode, status: 502 },
    });
    assert.equal(arm.response.status, 200);

    if (mode === 'drop') {
      await assert.rejects(call('/api/place-proposals', { method: 'POST', idempotencyKey: key, body }), /fetch failed/);
    } else if (mode === 'invalid-json') {
      await assert.rejects(call('/api/place-proposals', { method: 'POST', idempotencyKey: key, body }), SyntaxError);
    } else {
      const failed = await call('/api/place-proposals', { method: 'POST', idempotencyKey: key, body });
      assert.equal(failed.response.status, 502);
    }

    const countBeforeReplay = (await getState()).placeProposals.length;
    const replay = await call('/api/place-proposals', { method: 'POST', idempotencyKey: key, body });
    assert.equal(replay.response.status, 201);
    assert.equal((await getState()).placeProposals.length, countBeforeReplay);
    assert.equal(replay.payload.data.name, `After Create ${mode}`);
  }

  // After-write hooks on POST /api/place-proposals/{id}/decision: commit once, GET confirms APPROVED, replay returns 200.
  for (const mode of ['status', 'invalid-json', 'drop']) {
    const { proposal } = await createPending({ overrides: { name: `After Decision ${mode}` } });
    const path = `/api/place-proposals/${proposal.id}/decision`;
    const key = `after-decide-${mode}`;
    const body = { decision: 'APPROVE', location: { address: 'Verified', latitude: 0, longitude: 34 } };

    // Before-write failure keeps proposal PENDING.
    await call('/__test/fail-next', { method: 'POST', token: null, body: { path, method: 'POST', status: 503 } });
    assert.equal((await call(path, { method: 'POST', token: admin, idempotencyKey: key, body })).response.status, 503);
    assert.equal((await call(`/api/place-proposals/${proposal.id}`, { token: admin })).payload.data.status, 'PENDING');

    const arm = await call('/__test/fail-next', {
      method: 'POST',
      token: null,
      body: { path, method: 'POST', phase: 'after-write', response: mode, status: 502 },
    });
    assert.equal(arm.response.status, 200);

    if (mode === 'drop') {
      await assert.rejects(call(path, { method: 'POST', token: admin, idempotencyKey: key, body }), /fetch failed/);
    } else if (mode === 'invalid-json') {
      await assert.rejects(call(path, { method: 'POST', token: admin, idempotencyKey: key, body }), SyntaxError);
    } else {
      assert.equal((await call(path, { method: 'POST', token: admin, idempotencyKey: key, body })).response.status, 502);
    }

    const confirmed = (await call(`/api/place-proposals/${proposal.id}`, { token: admin })).payload.data;
    assert.equal(confirmed.status, 'APPROVED');
    assert.ok(confirmed.placeId);
    assert.equal((await getState()).places.filter(pl => pl.proposalId === proposal.id).length, 1);

    const replay = await call(path, { method: 'POST', token: admin, idempotencyKey: key, body });
    assert.equal(replay.response.status, 200);
    assert.deepEqual(replay.payload.data, confirmed);
  }
});

test('competing coordinate decisions keep one winner and reset clears proposals, places, uploads, and idempotency', async () => {
  const { proposal } = await createPending({ overrides: { name: 'Race Spot', address: 'Race Addr' } });
  const path = `/api/place-proposals/${proposal.id}/decision`;
  const results = await Promise.all([
    call(path, { method: 'POST', token: admin, idempotencyKey: nextKey('race-a'), body: { decision: 'APPROVE', location: { address: 'Race Addr A', latitude: 0, longitude: 34 } } }),
    call(path, { method: 'POST', token: admin, idempotencyKey: nextKey('race-b'), body: { decision: 'APPROVE', location: { address: 'Race Addr B', latitude: 12, longitude: 34 } } }),
  ]);
  assert.deepEqual(results.map(r => r.response.status).sort(), [200, 409]);
  const winner = results.find(r => r.response.status === 200).payload.data;

  // Invalid replay on already-approved proposal still fails validation (422) without mutating winner.
  const badReplay = await call(path, {
    method: 'POST',
    token: admin,
    idempotencyKey: nextKey('bad-after-approve'),
    body: { decision: 'APPROVE', location: { address: 'Bad', latitude: 91, longitude: 34 } },
  });
  assert.equal(badReplay.response.status, 422);
  assert.deepEqual((await call(`/api/place-proposals/${proposal.id}`, { token: admin })).payload.data, winner);
  const stateBeforeReset = await getState();
  assert.equal(stateBeforeReset.places.length, 1);
  assert.equal(stateBeforeReset.places[0].id, winner.placeId);

  await call('/__test/reset', { method: 'POST', token: null, body: {} });
  const stateAfterReset = await getState();
  assert.deepEqual(stateAfterReset.placeProposals, []);
  assert.deepEqual(stateAfterReset.places, []);
  assert.deepEqual(stateAfterReset.uploads, []);
  assert.deepEqual(stateAfterReset.proposalIdempotency, {});
});
