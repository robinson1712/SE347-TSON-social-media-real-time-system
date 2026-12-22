import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { createFixture } from './backend-fixture.mjs';

let fixture;
let origin;

async function call(path, { body, token, method = 'GET' } = {}) {
  const response = await fetch(origin + path, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(token === undefined ? {} : { Authorization: token }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { response, payload: await response.json() };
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

test('Moderation reports, resolve 409/403, audit-logs filters, and admin ban/unban enforce backend contracts', async () => {
  const userToken = 'Bearer access-user-2';
  const adminToken = 'Bearer access-admin-1';

  // Non-admin creates a public POST report (non-PII, non-FRIENDS)
  const created = await call('/api/moderation/reports', {
    method: 'POST',
    token: userToken,
    body: { targetType: 'POST', targetId: 'post-1', reason: 'SPAM', description: 'Promotional link spam' },
  });
  assert.equal(created.response.status, 201);
  const reportId = created.payload.data.id;
  assert.equal(created.payload.data.status, 'PENDING');

  // Non-admin cannot list, inspect, resolve reports, read audit logs, or ban accounts (403 PERMISSION_DENIED)
  assert.equal((await call('/api/moderation/reports', { token: userToken })).response.status, 403);
  assert.equal((await call(`/api/moderation/reports/${reportId}`, { token: userToken })).response.status, 403);
  assert.equal((await call('/api/moderation/audit-logs', { token: userToken })).response.status, 403);
  const deniedResolve = await call(`/api/moderation/reports/${reportId}/resolve`, {
    method: 'PUT',
    token: userToken,
    body: { action: 'DISMISS', note: 'Attempt' },
  });
  assert.equal(deniedResolve.response.status, 403);
  assert.equal(deniedResolve.payload.code, 'PERMISSION_DENIED');

  const deniedBan = await call('/api/auth/admin/accounts/user-4/ban', {
    method: 'PUT',
    token: userToken,
    body: { reason: 'Non-admin attempt' },
  });
  assert.equal(deniedBan.response.status, 403);
  assert.equal(deniedBan.payload.code, 'PERMISSION_DENIED');

  // Admin lists, inspects, and resolves report -> 2nd resolve gets 409 REPORT_ALREADY_RESOLVED
  const listed = await call('/api/moderation/reports?status=PENDING&targetType=POST', { token: adminToken });
  assert.equal(listed.response.status, 200);
  assert.equal(listed.payload.data.totalElements, 1);

  const detail = await call(`/api/moderation/reports/${reportId}`, { token: adminToken });
  assert.equal(detail.response.status, 200);
  assert.equal(detail.payload.data.targetId, 'post-1');

  const resolved = await call(`/api/moderation/reports/${reportId}/resolve`, {
    method: 'PUT',
    token: adminToken,
    body: { action: 'REMOVE_CONTENT', note: 'Confirmed spam' },
  });
  assert.equal(resolved.response.status, 200);
  assert.equal(resolved.payload.data.status, 'ACTION_TAKEN');
  assert.equal(resolved.payload.data.reviewedBy, 'admin-1');

  const secondResolve = await call(`/api/moderation/reports/${reportId}/resolve`, {
    method: 'PUT',
    token: adminToken,
    body: { action: 'DISMISS' },
  });
  assert.equal(secondResolve.response.status, 409);
  assert.equal(secondResolve.payload.code, 'REPORT_ALREADY_RESOLVED');

  // Admin account ban/unban: CANNOT_BAN_SELF (400), ban -> BANNED (no PII), 409 duplicate ban, unban -> ACTIVE, 409 duplicate unban
  const selfBan = await call('/api/auth/admin/accounts/admin-1/ban', {
    method: 'PUT',
    token: adminToken,
    body: { reason: 'Self ban check' },
  });
  assert.equal(selfBan.response.status, 400);
  assert.equal(selfBan.payload.code, 'CANNOT_BAN_SELF');

  const ban = await call('/api/auth/admin/accounts/user-4/ban', {
    method: 'PUT',
    token: adminToken,
    body: { reason: 'Repeated policy violations' },
  });
  assert.equal(ban.response.status, 200);
  assert.deepEqual(ban.payload.data, { accountId: 'user-4', status: 'BANNED' });

  const dupBan = await call('/api/auth/admin/accounts/user-4/ban', {
    method: 'PUT',
    token: adminToken,
    body: { reason: 'Duplicate ban' },
  });
  assert.equal(dupBan.response.status, 409);
  assert.equal(dupBan.payload.code, 'ACCOUNT_ALREADY_BANNED');

  const unban = await call('/api/auth/admin/accounts/user-4/unban', {
    method: 'PUT',
    token: adminToken,
    body: { reason: 'Appeal approved' },
  });
  assert.equal(unban.response.status, 200);
  assert.deepEqual(unban.payload.data, { accountId: 'user-4', status: 'ACTIVE' });

  const dupUnban = await call('/api/auth/admin/accounts/user-4/unban', {
    method: 'PUT',
    token: adminToken,
    body: { reason: 'Duplicate unban' },
  });
  assert.equal(dupUnban.response.status, 409);
  assert.equal(dupUnban.payload.code, 'ACCOUNT_NOT_BANNED');

  // Audit logs record DENIED, FAILED, and SUCCESS newest-first and honor filters
  const filteredAudit = await call('/api/moderation/audit-logs?targetType=ACCOUNT&targetId=user-4&action=ACCOUNT_BAN', {
    token: adminToken,
  });
  assert.equal(filteredAudit.response.status, 200);
  assert.equal(filteredAudit.payload.data.content.length, 3);
  assert.deepEqual(
    filteredAudit.payload.data.content.map(l => l.outcome),
    ['FAILED', 'SUCCESS', 'DENIED'],
  );
});

test('PR #248 Suggestion #10: fixture enforces Admin Place Lifecycle (PATCH/RELOCATED)', async () => {
  const adminToken = 'Bearer access-admin-1';

  await call('/__test/seed-place', {
    method: 'POST',
    body: {
      place: {
        id: 'place-life-1',
        name: 'Quán Cà Phê Phố',
        primaryCategoryId: 'cafe',
        secondaryCategoryIds: [],
        businessStatus: 'ACTIVE',
        recordStatus: 'ACTIVE',
        location: { address: '12 Lê Lợi, Q.1', latitude: 10.77, longitude: 106.7 },
      },
    },
  });

  // PATCH rejects RELOCATED with 400
  const badStatus = await call('/api/places/place-life-1', {
    method: 'PATCH',
    token: adminToken,
    body: { businessStatus: 'RELOCATED' },
  });
  assert.equal(badStatus.response.status, 400);

  // Relocate place via POST /api/places/{id}/relocate -> subsequent PATCH returns 409 PLACE_STATE_CONFLICT
  const relocateRes = await fetch(origin + '/api/places/place-life-1/relocate', {
    method: 'POST',
    headers: {
      Authorization: adminToken,
      'Content-Type': 'application/json',
      'Idempotency-Key': 'idem-relocate-1',
    },
    body: JSON.stringify({
      location: { address: '99 Nguyễn Huệ, Q.1', latitude: 10.774, longitude: 106.703 },
      reason: 'Moved to larger branch',
    }),
  });
  assert.equal(relocateRes.status, 200);
  const patchRelocated = await call('/api/places/place-life-1', {
    method: 'PATCH',
    token: adminToken,
    body: { name: 'Should fail' },
  });
  assert.equal(patchRelocated.response.status, 409);
  assert.equal(patchRelocated.payload.code, 'PLACE_STATE_CONFLICT');
});
