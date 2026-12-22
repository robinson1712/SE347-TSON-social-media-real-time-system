import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAdminDashboardApi } from '../src/lib/admin-dashboard-api.ts';

function sampleReport(overrides = {}) {
  return {
    id: 'rep-1',
    reporterId: 'user-2',
    targetType: 'POST',
    targetId: 'post-1',
    reason: 'SPAM',
    description: 'Spam content',
    status: 'PENDING',
    reviewedBy: null,
    reviewedAt: null,
    resolutionNote: null,
    createdAt: '2026-11-28T08:00:00Z',
    ...overrides,
  };
}

function sampleAuditLog(overrides = {}) {
  return {
    id: 'log-1',
    actorId: 'admin-1',
    action: 'REPORT_DISMISS',
    targetType: 'REPORT',
    targetId: 'rep-1',
    outcome: 'SUCCESS',
    reason: 'Checked',
    detail: 'POST:post-1',
    sourceService: 'moderation-service',
    occurredAt: '2026-11-28T08:10:00Z',
    ...overrides,
  };
}

test('listModerationReports, getModerationReport, and resolveModerationReport call exact backend routes and validate responses', async () => {
  const calls = [];
  const client = {
    async request(path, options) {
      calls.push({ path, options });
      if (path.startsWith('/api/moderation/reports?')) {
        return { content: [sampleReport()], page: 0, size: 20, totalElements: 1, totalPages: 1, last: true };
      }
      if (path === '/api/moderation/reports/rep-1') {
        return sampleReport();
      }
      if (path === '/api/moderation/reports/rep-1/resolve') {
        return sampleReport({ status: 'ACTION_TAKEN', reviewedBy: 'admin-1', resolutionNote: 'Removed spam' });
      }
      throw new Error(`Unexpected path: ${path}`);
    },
  };
  const adminApi = createAdminDashboardApi(client);

  const list = await adminApi.listModerationReports({ status: 'PENDING', targetType: 'POST', page: 0, size: 20 });
  assert.equal(list.totalElements, 1);
  assert.equal(calls[0].path, '/api/moderation/reports?status=PENDING&targetType=POST&page=0&size=20');

  const detail = await adminApi.getModerationReport('rep-1');
  assert.equal(detail.id, 'rep-1');

  const resolved = await adminApi.resolveModerationReport('rep-1', { action: 'REMOVE_CONTENT', note: '  Removed spam  ' });
  assert.equal(resolved.status, 'ACTION_TAKEN');
  assert.equal(calls[2].options.method, 'PUT');
  assert.deepEqual(calls[2].options.body, { action: 'REMOVE_CONTENT', note: 'Removed spam' });
});

test('listAdminAuditLogs clamps size <= 100 and passes optional filter parameters', async () => {
  const calls = [];
  const client = {
    async request(path) {
      calls.push(path);
      return { content: [sampleAuditLog()], page: 0, size: 100, totalElements: 1, totalPages: 1, last: true };
    },
  };
  const adminApi = createAdminDashboardApi(client);
  const logs = await adminApi.listAdminAuditLogs({
    actorId: ' admin-1 ',
    targetType: 'ACCOUNT',
    targetId: 'user-2',
    action: 'ACCOUNT_BAN',
    page: 1,
    size: 500,
  });
  assert.equal(logs.content[0].id, 'log-1');
  assert.equal(
    calls[0],
    '/api/moderation/audit-logs?actorId=admin-1&targetType=ACCOUNT&targetId=user-2&action=ACCOUNT_BAN&page=1&size=100',
  );
});

test('banAccount and unbanAccount enforce non-blank <=500 reason and call PUT /api/auth/admin/accounts/{id}/{ban|unban}', async () => {
  const calls = [];
  const client = {
    async request(path, options) {
      calls.push({ path, options });
      return { accountId: 'user-2', status: path.endsWith('/ban') ? 'BANNED' : 'ACTIVE' };
    },
  };
  const adminApi = createAdminDashboardApi(client);

  await assert.rejects(() => adminApi.banAccount('user-2', '   '));
  await assert.rejects(() => adminApi.unbanAccount('   ', 'Appeal accepted'));
  await assert.rejects(() => adminApi.banAccount('user-2', 'a'.repeat(501)));
  assert.equal(calls.length, 0);

  const banned = await adminApi.banAccount(' user-2 ', ' Repeated spam ');
  assert.deepEqual(banned, { accountId: 'user-2', status: 'BANNED' });
  assert.equal(calls[0].path, '/api/auth/admin/accounts/user-2/ban');
  assert.equal(calls[0].options.method, 'PUT');
  assert.deepEqual(calls[0].options.body, { reason: 'Repeated spam' });

  const unbanned = await adminApi.unbanAccount('user-2', 'Appeal verified');
  assert.deepEqual(unbanned, { accountId: 'user-2', status: 'ACTIVE' });
  assert.equal(calls[1].path, '/api/auth/admin/accounts/user-2/unban');
  assert.equal(calls[1].options.method, 'PUT');
});

test('fetchAdminQueueOverview fetches both queues via allSettled and tolerates partial failure or array/page responses', async () => {
  const okClient = {
    async request(path) {
      if (path.startsWith('/api/place-proposals')) {
        return [{ id: 'p1', status: 'PENDING' }, { id: 'p2', status: 'PENDING' }];
      }
      if (path.startsWith('/api/fanpage-verifications')) {
        return { content: [], page: 0, size: 1, totalElements: 4, totalPages: 4, last: false };
      }
      throw new Error(`Unexpected ${path}`);
    },
  };
  const overview = await createAdminDashboardApi(okClient).fetchAdminQueueOverview();
  assert.equal(overview.pendingProposals.ok, true);
  assert.equal(overview.pendingProposals.count, 2);
  assert.equal(overview.pendingVerifications.ok, true);
  assert.equal(overview.pendingVerifications.count, 4);

  const partialFailClient = {
    async request(path) {
      if (path.startsWith('/api/place-proposals')) {
        throw Object.assign(new Error('Post service down'), { status: 503 });
      }
      return { content: [], page: 0, size: 1, totalElements: 3, totalPages: 3, last: false };
    },
  };
  const partial = await createAdminDashboardApi(partialFailClient).fetchAdminQueueOverview();
  assert.equal(partial.pendingProposals.ok, false);
  assert.equal(partial.pendingProposals.count, null);
  assert.equal(partial.pendingVerifications.ok, true);
  assert.equal(partial.pendingVerifications.count, 3);
});

test('place merge, relocate and patch send the bodies post-service accepts', async () => {
  const calls = [];
  const adminApi = createAdminDashboardApi({
    async request(path, options) {
      calls.push({ path, options });
      return {};
    },
  });

  await adminApi.mergeAdminPlace('src-1', { targetPlaceId: ' dst-1 ', reason: 'Duplicate' }, 'key-1');
  assert.equal(calls[0].path, '/api/places/src-1/merge');
  assert.deepEqual(calls[0].options.body, { targetId: 'dst-1', confirmedSamePhysicalPlace: true });
  assert.equal(calls[0].options.headers['Idempotency-Key'], 'key-1');

  await adminApi.relocateAdminPlace(
    'src-1',
    { location: { address: ' 1 Lê Lợi ', latitude: 10.5, longitude: 106.7 }, reason: 'Moved' },
    'key-2',
  );
  assert.equal(calls[1].path, '/api/places/src-1/relocate');
  assert.deepEqual(calls[1].options.body, { address: '1 Lê Lợi', latitude: 10.5, longitude: 106.7 });

  await assert.rejects(() => adminApi.patchAdminPlace('src-1', { priceLevel: 'UPSCALE', areaId: null }));
  assert.deepEqual(calls[2].options.body, { priceLevel: 3 });
});
