import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';
import * as i18n from '../src/lib/i18n.ts';
import * as contract from '../src/lib/admin-dashboard-contract.ts';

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

function loadTsx(relativePath, mocks = {}) {
  const exports = {};
  runInNewContext(
    ts.transpileModule(readFileSync(new URL(relativePath, import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText,
    {
      exports,
      process: { env: {} },
      require: name => {
        if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'fragment' };
        if (name.endsWith('.css')) return {};
        if (name in mocks) return mocks[name];
        return new Proxy({}, { get: (_, key) => key });
      },
    },
  );
  return exports;
}

function makeHarness(initialStates = []) {
  let stateIdx = 0;
  let effectIdx = 0;
  let refIdx = 0;
  const states = [...initialStates];
  const refs = [];
  const prevDeps = [];
  const cleanups = [];
  const pendingEffects = [];

  const useState = init => {
    const i = stateIdx++;
    if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
    const setter = next => {
      states[i] = typeof next === 'function' ? next(states[i]) : next;
    };
    return [states[i], setter];
  };
  const useRef = init => {
    const i = refIdx++;
    if (!(i in refs)) refs[i] = { current: init };
    return refs[i];
  };
  const useEffect = (cb, deps) => {
    const i = effectIdx++;
    const prev = prevDeps[i];
    const changed = !prev || !deps || prev.length !== deps.length || deps.some((d, j) => !Object.is(d, prev[j]));
    if (changed) {
      prevDeps[i] = deps ? [...deps] : undefined;
      pendingEffects.push({ i, cb });
    }
  };

  return {
    reset() {
      stateIdx = 0;
      effectIdx = 0;
      refIdx = 0;
    },
    states,
    async flushEffects() {
      while (pendingEffects.length > 0) {
        const { i, cb } = pendingEffects.shift();
        if (typeof cleanups[i] === 'function') cleanups[i]();
        cleanups[i] = cb();
      }
      await new Promise(resolve => setTimeout(resolve, 15));
    },
    react: {
      useState,
      useEffect,
      useRef,
      useCallback: fn => fn,
      useMemo: fn => fn(),
    },
  };
}

const sampleReport = {
  id: 'rep-1',
  reporterId: 'user-2',
  targetType: 'POST',
  targetId: 'post-1',
  reason: 'SPAM',
  description: 'Spam link',
  status: 'PENDING',
  reviewedBy: null,
  reviewedAt: null,
  resolutionNote: null,
  createdAt: '2026-11-28T08:00:00Z',
};

const sampleAudit = {
  id: 'aud-1',
  actorId: 'admin-1',
  action: 'ACCOUNT_BAN',
  targetType: 'ACCOUNT',
  targetId: 'user-4',
  outcome: 'SUCCESS',
  reason: 'Spamming',
  detail: 'REFRESH_TOKENS_REVOKED:1',
  sourceService: 'auth-service',
  occurredAt: '2026-11-28T08:10:00Z',
};

function createAdminMocks(harness, { authorized = true, loading = false, error = '', locale = 'vi', apiOverrides = {} } = {}) {
  const apiCalls = [];
  const adminApi = {
    listModerationReports: async params => {
      apiCalls.push({ fn: 'listModerationReports', params });
      return { content: [sampleReport], page: 0, size: params?.size ?? 20, totalElements: 1, totalPages: 1, last: true };
    },
    getModerationReport: async id => {
      apiCalls.push({ fn: 'getModerationReport', id });
      return sampleReport;
    },
    resolveModerationReport: async (id, input) => {
      apiCalls.push({ fn: 'resolveModerationReport', id, input });
      return { ...sampleReport, status: input.action === 'REMOVE_CONTENT' ? 'ACTION_TAKEN' : 'DISMISSED', reviewedBy: 'admin-1', resolutionNote: input.note ?? null };
    },
    listAdminAuditLogs: async params => {
      apiCalls.push({ fn: 'listAdminAuditLogs', params });
      return { content: [sampleAudit], page: 0, size: params?.size ?? 20, totalElements: 1, totalPages: 1, last: true };
    },
    banAccount: async (accountId, reason) => {
      apiCalls.push({ fn: 'banAccount', accountId, reason });
      return { accountId, status: 'BANNED' };
    },
    unbanAccount: async (accountId, reason) => {
      apiCalls.push({ fn: 'unbanAccount', accountId, reason });
      return { accountId, status: 'ACTIVE' };
    },
    fetchAdminQueueOverview: async () => {
      apiCalls.push({ fn: 'fetchAdminQueueOverview' });
      return {
        pendingProposals: { ok: true, count: 2 },
        pendingVerifications: { ok: true, count: 3 },
      };
    },
    ...apiOverrides,
  };

  const mod = loadTsx('../src/components/admin-dashboard.tsx', {
    react: harness.react,
    'next/link': { __esModule: true, default: 'a' },
    'lucide-react': new Proxy({}, { get: (_, k) => String(k) }),
    './social-provider': { useSocial: () => ({ locale, setLocale() {} }) },
    './system-admin-access': {
      useSystemAdminAccess: () => ({ version: 1, authorized, loading, error, retry() {} }),
    },
    '@/lib/api-client': { api: { getVersion: () => 1 } },
    '@/lib/i18n': i18n,
    '@/lib/admin-dashboard-contract': contract,
    '@/lib/admin-dashboard-api': adminApi,
    '@/components/ui/button': { Button: 'button' },
    '@/components/ui/input': { Input: 'input' },
    '@/components/ui/textarea': { Textarea: 'textarea' },
  });
  return { mod, apiCalls };
}

test('AdminDashboard denies non-admin/guest with role="alert" and triggers zero admin API requests', () => {
  const harness = makeHarness();
  const { mod, apiCalls } = createAdminMocks(harness, { authorized: false });
  const tree = mod.AdminDashboard();
  const nodes = flatten(tree);
  assert.ok(nodes.some(n => n.props?.['data-testid'] === 'admin-access-denied' && n.props?.role === 'alert'));
  assert.equal(apiCalls.length, 0);
});

test('AdminDashboard renders loading and retryable role error states before mounting content', () => {
  const loadingHarness = makeHarness();
  const loadingRes = createAdminMocks(loadingHarness, { authorized: false, loading: true });
  assert.ok(flatten(loadingRes.mod.AdminDashboard()).some(n => n.props?.['data-testid'] === 'admin-loading-access'));
  assert.equal(loadingRes.apiCalls.length, 0);

  const errHarness = makeHarness();
  const errRes = createAdminMocks(errHarness, { authorized: false, error: 'Auth service unreachable' });
  const errNodes = flatten(errRes.mod.AdminDashboard());
  assert.ok(errNodes.some(n => n.props?.role === 'alert' && textOf(n).includes('Auth service unreachable')));
  assert.equal(errRes.apiCalls.length, 0);
});

test('AdminDashboardContent renders 4 KPI cards with source/formula badges, quick links, and 4 tabs without refetching on locale toggle', async () => {
  let locale = 'vi';
  const harness = makeHarness();
  const apiCalls = [];
  const mod = loadTsx('../src/components/admin-dashboard.tsx', {
    react: harness.react,
    'next/link': { __esModule: true, default: 'a' },
    'lucide-react': new Proxy({}, { get: (_, k) => String(k) }),
    './social-provider': { useSocial: () => ({ locale, setLocale() {} }) },
    './system-admin-access': {
      useSystemAdminAccess: () => ({ version: 5, authorized: true, loading: false, error: '', retry() {} }),
    },
    '@/lib/api-client': { api: { getVersion: () => 5 } },
    '@/lib/i18n': i18n,
    '@/lib/admin-dashboard-contract': contract,
    '@/lib/admin-dashboard-api': {
      listModerationReports: async params => {
        apiCalls.push(['reports', params]);
        return { content: [sampleReport], page: 0, size: params?.size ?? 20, totalElements: 1, totalPages: 1, last: true };
      },
      getModerationReport: async () => sampleReport,
      resolveModerationReport: async () => sampleReport,
      listAdminAuditLogs: async params => {
        apiCalls.push(['audit', params]);
        return { content: [sampleAudit], page: 0, size: params?.size ?? 20, totalElements: 1, totalPages: 1, last: true };
      },
      banAccount: async () => ({ accountId: 'user-2', status: 'BANNED' }),
      unbanAccount: async () => ({ accountId: 'user-2', status: 'ACTIVE' }),
      fetchAdminQueueOverview: async () => {
        apiCalls.push(['queues']);
        return { pendingProposals: { ok: true, count: 2 }, pendingVerifications: { ok: true, count: 3 } };
      },
    },
    '@/components/ui/button': { Button: 'button' },
    '@/components/ui/input': { Input: 'input' },
    '@/components/ui/textarea': { Textarea: 'textarea' },
  });

  const wrapper = mod.AdminDashboard();
  assert.equal(wrapper.key, 5);
  assert.equal(wrapper.props.version, 5);

  harness.reset();
  mod.AdminDashboardContent({ version: 5 });
  await harness.flushEffects();
  harness.reset();
  const viTree = mod.AdminDashboardContent({ version: 5 });
  const viNodes = flatten(viTree);
  const viText = textOf(viNodes);

  assert.ok(viNodes.some(n => n.props?.['data-testid'] === 'kpi-pending-reports'));
  assert.ok(viNodes.some(n => n.props?.['data-testid'] === 'kpi-total-reports'));
  assert.ok(viNodes.some(n => n.props?.['data-testid'] === 'kpi-audit-logs'));
  assert.ok(viNodes.some(n => n.props?.['data-testid'] === 'kpi-pending-queues'));
  assert.ok(viNodes.some(n => n.props?.['data-testid'] === 'admin-quicklink-proposals' && n.props?.href === '/proposals/admin'));
  assert.ok(viNodes.some(n => n.props?.['data-testid'] === 'admin-quicklink-verifications' && n.props?.href === '/pages/verifications/admin'));
  assert.match(viText, /\/api\/moderation\/reports/);
  assert.match(viText, /\/api\/moderation\/audit-logs/);
  assert.equal(viNodes.filter(n => n.props?.['data-admin-tab']).length, 4);

  const callsBeforeLocale = apiCalls.length;
  locale = 'en';
  harness.reset();
  const enTree = mod.AdminDashboardContent({ version: 5 });
  await harness.flushEffects();
  assert.equal(apiCalls.length, callsBeforeLocale, 'locale toggle must not trigger extra API fetches');
  assert.match(textOf(enTree), /Pending reports/);
});

test('AdminDashboardContent validates account ban reason client-side and handles CANNOT_BAN_SELF / 409 errors', async () => {
  const harness = makeHarness();
  const { mod, apiCalls } = createAdminMocks(harness, {
    apiOverrides: {
      banAccount: async () => {
        throw { status: 400, code: 'CANNOT_BAN_SELF', message: 'Admins cannot ban their own account' };
      },
    },
  });

  harness.reset();
  mod.AdminDashboardContent({ version: 1 });
  await harness.flushEffects();

  // Switch to accounts tab
  harness.reset();
  let nodes = flatten(mod.AdminDashboardContent({ version: 1 }));
  const accountsTab = nodes.find(n => n.props?.['data-admin-tab'] === 'accounts');
  assert.ok(accountsTab);
  accountsTab.props.onClick();

  // Submit blank account reason -> blocked client-side, zero banAccount call
  harness.reset();
  nodes = flatten(mod.AdminDashboardContent({ version: 1 }));
  const idInput = nodes.find(n => n.props?.['data-testid'] === 'account-id-input');
  assert.ok(idInput);
  idInput.props.onChange({ target: { value: 'admin-1' } });
  harness.reset();
  nodes = flatten(mod.AdminDashboardContent({ version: 1 }));
  await nodes.find(n => n.props?.['data-testid'] === 'account-ban-btn').props.onClick();
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(apiCalls.some(c => c.fn === 'banAccount'), false);

  // Fill reason and trigger CANNOT_BAN_SELF -> surfaces alert
  harness.reset();
  nodes = flatten(mod.AdminDashboardContent({ version: 1 }));
  nodes.find(n => n.props?.['data-testid'] === 'account-reason-input').props.onChange({ target: { value: 'Self test' } });
  harness.reset();
  nodes = flatten(mod.AdminDashboardContent({ version: 1 }));
  await nodes.find(n => n.props?.['data-testid'] === 'account-ban-btn').props.onClick();
  await new Promise(resolve => setTimeout(resolve, 15));
  harness.reset();
  const errNodes = flatten(mod.AdminDashboardContent({ version: 1 }));
  const alertNode = errNodes.find(n => n.props?.role === 'alert');
  assert.ok(alertNode && /tự khóa|own account/i.test(textOf(alertNode)));
});

test('AdminDashboardContent disables REMOVE_CONTENT for retired targetTypes and syncs 409 REPORT_ALREADY_RESOLVED', async () => {
  const retiredReport = { ...sampleReport, id: 'rep-retired', targetType: 'REEL', targetId: 'reel-1' };
  const harness = makeHarness();
  let getCalls = 0;
  const { mod } = createAdminMocks(harness, {
    apiOverrides: {
      listModerationReports: async params => ({
        content: [sampleReport, retiredReport],
        page: 0,
        size: params?.size ?? 20,
        totalElements: 2,
        totalPages: 1,
        last: true,
      }),
      getModerationReport: async id => {
        getCalls++;
        if (id === 'rep-1') {
          return { ...sampleReport, status: 'DISMISSED', reviewedBy: 'admin-1', resolutionNote: 'Already handled' };
        }
        return retiredReport;
      },
      resolveModerationReport: async () => {
        throw { status: 409, code: 'REPORT_ALREADY_RESOLVED', message: 'Report has already been resolved' };
      },
    },
  });

  harness.reset();
  mod.AdminDashboardContent({ version: 1 });
  await harness.flushEffects();

  // Trigger 409 REPORT_ALREADY_RESOLVED on rep-1 -> reloads detail via getModerationReport and updates status
  harness.reset();
  let nodes = flatten(mod.AdminDashboardContent({ version: 1 }));
  await nodes.find(n => n.props?.['data-testid'] === 'report-dismiss-btn').props.onClick();
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.ok(getCalls >= 1);

  harness.reset();
  nodes = flatten(mod.AdminDashboardContent({ version: 1 }));
  assert.equal(nodes.find(n => n.props?.['data-testid'] === 'selected-report-status')?.props?.['data-status'], 'DISMISSED');
  assert.ok(nodes.some(n => n.props?.role === 'alert' && /đã được xử lý|resolved/i.test(textOf(n))));

  // Select retired REEL report -> REMOVE_CONTENT button is disabled
  await nodes.find(n => n.props?.['data-testid'] === 'report-row-rep-retired').props.onClick();
  await new Promise(resolve => setTimeout(resolve, 15));
  harness.reset();
  nodes = flatten(mod.AdminDashboardContent({ version: 1 }));
  assert.equal(nodes.find(n => n.props?.['data-testid'] === 'report-remove-btn')?.props?.disabled, true);
});

test('AdminDashboardContent clears draft resolutionNote when switching to a different report', async () => {
  const secondReport = { ...sampleReport, id: 'rep-2', targetId: 'post-2' };
  const harness = makeHarness();
  const { mod } = createAdminMocks(harness, {
    apiOverrides: {
      listModerationReports: async params => ({
        content: [sampleReport, secondReport],
        page: 0,
        size: params?.size ?? 20,
        totalElements: 2,
        totalPages: 1,
        last: true,
      }),
      getModerationReport: async id => (id === 'rep-2' ? secondReport : sampleReport),
    },
  });

  harness.reset();
  mod.AdminDashboardContent({ version: 1 });
  await harness.flushEffects();

  // Type a draft resolutionNote on rep-1
  harness.reset();
  let nodes = flatten(mod.AdminDashboardContent({ version: 1 }));
  const noteField = nodes.find(n => n.props?.['data-testid'] === 'report-resolution-note');
  assert.ok(noteField);
  noteField.props.onChange({ target: { value: 'Draft note for rep-1' } });

  harness.reset();
  nodes = flatten(mod.AdminDashboardContent({ version: 1 }));
  assert.equal(
    nodes.find(n => n.props?.['data-testid'] === 'report-resolution-note')?.props?.value,
    'Draft note for rep-1',
  );

  // Switch to rep-2 -> draft resolutionNote must clear
  await nodes.find(n => n.props?.['data-testid'] === 'report-row-rep-2').props.onClick();
  await new Promise(resolve => setTimeout(resolve, 15));
  harness.reset();
  nodes = flatten(mod.AdminDashboardContent({ version: 1 }));
  assert.equal(
    nodes.find(n => n.props?.['data-testid'] === 'report-resolution-note')?.props?.value,
    '',
  );
});

test('AdminDashboardContent renders chart partial-window truncation badge when totalElements exceeds loaded window', async () => {
  const secondReport = { ...sampleReport, id: 'rep-2', targetId: 'post-2' };
  const harness = makeHarness();
  const { mod } = createAdminMocks(harness, {
    apiOverrides: {
      listModerationReports: async params => ({
        content: [sampleReport, secondReport],
        page: params?.page ?? 0,
        size: params?.size ?? 30,
        totalElements: 120,
        totalPages: params?.size === 30 ? 4 : 2,
        last: false,
      }),
    },
  });

  harness.reset();
  mod.AdminDashboardContent({ version: 1 });
  await harness.flushEffects();
  harness.reset();
  const nodes = flatten(mod.AdminDashboardContent({ version: 1 }));

  const badge = nodes.find(n => n.props?.['data-testid'] === 'chart-reports-status-truncated');
  assert.ok(badge, 'expected chart-reports-status-truncated badge when 2 loaded < 120 total');
  assert.match(textOf(badge), /2\/120|2 of 120/);
});

test('AdminDashboardContent supports Reports and Audit Logs pagination and resets page on filter change', async () => {
  const harness = makeHarness();
  const { mod, apiCalls } = createAdminMocks(harness, {
    apiOverrides: {
      listModerationReports: async params => {
        apiCalls.push({ fn: 'listModerationReports', params });
        return {
          content: [sampleReport],
          page: params?.page ?? 0,
          size: params?.size ?? 30,
          totalElements: 35,
          totalPages: 2,
          last: (params?.page ?? 0) >= 1,
        };
      },
      listAdminAuditLogs: async params => {
        apiCalls.push({ fn: 'listAdminAuditLogs', params });
        return {
          content: [sampleAudit],
          page: params?.page ?? 0,
          size: params?.size ?? 50,
          totalElements: 60,
          totalPages: 2,
          last: (params?.page ?? 0) >= 1,
        };
      },
    },
  });

  harness.reset();
  mod.AdminDashboardContent({ version: 1 });
  await harness.flushEffects();

  harness.reset();
  let nodes = flatten(mod.AdminDashboardContent({ version: 1 }));
  assert.ok(nodes.some(n => n.props?.['data-testid'] === 'reports-pagination'));
  assert.equal(nodes.find(n => n.props?.['data-testid'] === 'reports-prev-btn')?.props?.disabled, true);
  const reportsNext = nodes.find(n => n.props?.['data-testid'] === 'reports-next-btn');
  assert.equal(reportsNext?.props?.disabled, false);

  reportsNext.props.onClick();
  harness.reset();
  mod.AdminDashboardContent({ version: 1 });
  await harness.flushEffects();
  assert.ok(
    apiCalls.some(c => c.fn === 'listModerationReports' && c.params?.size === 30 && c.params?.page === 1),
    'clicking reports-next-btn must request page 1',
  );

  // Changing report status filter must reset page back to 0
  harness.reset();
  nodes = flatten(mod.AdminDashboardContent({ version: 1 }));
  nodes.find(n => n.props?.['data-testid'] === 'reports-status-filter').props.onChange({ target: { value: 'PENDING' } });
  harness.reset();
  mod.AdminDashboardContent({ version: 1 });
  await harness.flushEffects();
  const lastStatusFilterCall = [...apiCalls]
    .reverse()
    .find(c => c.fn === 'listModerationReports' && c.params?.status === 'PENDING' && c.params?.size === 30);
  assert.equal(lastStatusFilterCall?.params?.page, 0);

  // Switch to Audit Logs tab and test pagination + filter submit reset
  harness.reset();
  nodes = flatten(mod.AdminDashboardContent({ version: 1 }));
  nodes.find(n => n.props?.['data-admin-tab'] === 'audit').props.onClick();
  harness.reset();
  nodes = flatten(mod.AdminDashboardContent({ version: 1 }));
  assert.ok(nodes.some(n => n.props?.['data-testid'] === 'audit-pagination'));
  const auditNext = nodes.find(n => n.props?.['data-testid'] === 'audit-next-btn');
  assert.equal(auditNext?.props?.disabled, false);
  auditNext.props.onClick();

  harness.reset();
  mod.AdminDashboardContent({ version: 1 });
  await harness.flushEffects();
  assert.ok(
    apiCalls.some(c => c.fn === 'listAdminAuditLogs' && c.params?.size === 50 && c.params?.page === 1),
    'clicking audit-next-btn must request page 1',
  );

  // Submitting audit filter resets audit page back to 0
  harness.reset();
  nodes = flatten(mod.AdminDashboardContent({ version: 1 }));
  nodes.find(n => n.props?.['data-testid'] === 'audit-filter-actor').props.onChange({ target: { value: 'admin-1' } });
  harness.reset();
  nodes = flatten(mod.AdminDashboardContent({ version: 1 }));
  nodes.find(n => n.props?.['data-form'] === 'audit-filter').props.onSubmit({ preventDefault() {} });
  harness.reset();
  mod.AdminDashboardContent({ version: 1 });
  await harness.flushEffects();
  const lastAuditFilterCall = [...apiCalls]
    .reverse()
    .find(c => c.fn === 'listAdminAuditLogs' && c.params?.actorId === 'admin-1' && c.params?.size === 50);
  assert.equal(lastAuditFilterCall?.params?.page, 0);
});

test('AdminDashboardContent clamps back to previous non-empty page when current trailing page becomes empty', async () => {
  const reportPagesRequested = [];
  const auditPagesRequested = [];
  const harness = makeHarness();
  const { mod } = createAdminMocks(harness, {
    apiOverrides: {
      listModerationReports: async params => {
        if ((params?.size ?? 30) === 30) {
          reportPagesRequested.push(params?.page ?? 0);
          if ((params?.page ?? 0) === 1 && reportPagesRequested.filter(p => p === 1).length >= 2) {
            return { content: [], page: 1, size: 30, totalElements: 30, totalPages: 1, last: true };
          }
          if ((params?.page ?? 0) === 1) {
            return { content: [sampleReport], page: 1, size: 30, totalElements: 31, totalPages: 2, last: true };
          }
        }
        return { content: [sampleReport], page: params?.page ?? 0, size: params?.size ?? 30, totalElements: 31, totalPages: 2, last: false };
      },
      listAdminAuditLogs: async params => {
        if ((params?.size ?? 50) === 50) {
          auditPagesRequested.push(params?.page ?? 0);
          if ((params?.page ?? 0) === 1 && auditPagesRequested.filter(p => p === 1).length >= 2) {
            return { content: [], page: 1, size: 50, totalElements: 50, totalPages: 1, last: true };
          }
          if ((params?.page ?? 0) === 1) {
            return { content: [sampleAudit], page: 1, size: 50, totalElements: 51, totalPages: 2, last: true };
          }
        }
        return { content: [sampleAudit], page: params?.page ?? 0, size: params?.size ?? 50, totalElements: 51, totalPages: 2, last: false };
      },
    },
  });

  harness.reset();
  mod.AdminDashboardContent({ version: 1 });
  await harness.flushEffects();

  // Navigate to page 1 on Reports and page 1 on Audit Logs
  harness.reset();
  let nodes = flatten(mod.AdminDashboardContent({ version: 1 }));
  nodes.find(n => n.props?.['data-testid'] === 'reports-next-btn').props.onClick();
  nodes.find(n => n.props?.['data-admin-tab'] === 'audit').props.onClick();
  harness.reset();
  nodes = flatten(mod.AdminDashboardContent({ version: 1 }));
  nodes.find(n => n.props?.['data-testid'] === 'audit-next-btn').props.onClick();
  harness.reset();
  mod.AdminDashboardContent({ version: 1 });
  await harness.flushEffects();
  assert.equal(reportPagesRequested.at(-1), 1);
  assert.equal(auditPagesRequested.at(-1), 1);

  // Trigger refresh when both trailing pages became empty -> both clamp back to page 0
  harness.reset();
  nodes = flatten(mod.AdminDashboardContent({ version: 1 }));
  nodes.find(n => n.props?.['data-testid'] === 'admin-refresh-btn').props.onClick();
  harness.reset();
  mod.AdminDashboardContent({ version: 1 });
  await harness.flushEffects();
  harness.reset();
  mod.AdminDashboardContent({ version: 1 });
  await harness.flushEffects();
  assert.equal(reportPagesRequested.at(-1), 0);
  assert.equal(auditPagesRequested.at(-1), 0);
});

test('C-02 / C-14 / C-07: USER report jumps to prefilled Accounts tab, POST report links to target, and Places lifecycle tab mounts', async () => {
  const userReport = {
    ...sampleReport,
    id: 'rep-user-1',
    targetType: 'USER',
    targetId: 'u-suspect-42',
    status: 'PENDING',
  };
  const postReport = {
    ...sampleReport,
    id: 'rep-post-1',
    targetType: 'POST',
    targetId: 'post-99',
    status: 'PENDING',
  };
  const harness = makeHarness();
  const { mod } = createAdminMocks(harness, {
    apiOverrides: {
      listModerationReports: async () => ({
        content: [userReport, postReport],
        page: 0,
        size: 30,
        totalElements: 2,
        totalPages: 1,
        last: true,
      }),
      getModerationReport: async id => (id === 'rep-user-1' ? userReport : postReport),
      searchAdminPlaces: async () => ({
        content: [
          {
            id: 'pl-1',
            name: 'Cafe Admin Test',
            primaryCategoryId: 'cafe',
            secondaryCategoryIds: [],
            businessStatus: 'ACTIVE',
            recordStatus: 'ACTIVE',
            location: { address: '123 Lê Lợi', latitude: 10.77, longitude: 106.7 },
          },
        ],
        page: 0,
        size: 20,
        totalElements: 1,
        totalPages: 1,
        last: true,
      }),
      listAdminAreas: async () => [{ id: 'q1', name: 'Quận 1' }],
    },
  });

  harness.reset();
  mod.AdminDashboardContent({ version: 1 });
  await harness.flushEffects();

  // Select USER report -> REMOVE_CONTENT replaced with jump-to-Accounts CTA
  harness.reset();
  let nodes = flatten(mod.AdminDashboardContent({ version: 1 }));
  assert.equal(
    nodes.some(n => n.props?.['data-testid'] === 'report-resolve-remove'),
    false,
    'USER report does not show REMOVE_CONTENT button',
  );
  const targetLink = nodes.find(n => n.props?.['data-testid'] === 'report-target-link');
  assert.equal(targetLink?.props?.href, '/profile/u-suspect-42', 'USER report links to /profile/{targetId}');
  const jumpBtn = nodes.find(n => n.props?.['data-testid'] === 'report-goto-accounts-btn');
  assert.ok(jumpBtn, 'USER report shows jump-to-Accounts button');
  jumpBtn.props.onClick();

  harness.reset();
  nodes = flatten(mod.AdminDashboardContent({ version: 1 }));
  const accountIdInput = nodes.find(n => n.props?.['data-testid'] === 'account-id-input');
  assert.equal(accountIdInput?.props?.value, 'u-suspect-42', 'Accounts tab pre-filled with USER report targetId');

  // Switch to Places Lifecycle tab (C-07)
  const placesTab = nodes.find(n => n.props?.['data-admin-tab'] === 'places');
  assert.ok(placesTab, 'Places tab exists');
  placesTab.props.onClick();
  harness.reset();
  nodes = flatten(mod.AdminDashboardContent({ version: 1 }));
  assert.ok(nodes.some(n => n.props?.['data-testid'] === 'admin-panel-places'), 'Places lifecycle panel mounts');
});

test('PR #248 Blockers #3 & #4: AdminPlacesLifecyclePanel omits RELOCATED option, sends businessStatus only when changed, and locks RELOCATED places', async () => {
  const harness = makeHarness();
  const patchCalls = [];
  const activePlace = {
    id: 'pl-active',
    name: 'Cafe Sáng',
    primaryCategoryId: 'cafe',
    secondaryCategoryIds: [],
    businessStatus: 'ACTIVE',
    recordStatus: 'ACTIVE',
    location: { address: '12 Lê Lợi', latitude: 10.77, longitude: 106.7 },
    priceLevel: 'MODERATE',
    area: { id: 'q1', name: 'Quận 1', city: 'TP.HCM' },
  };
  const relocatedPlace = {
    id: 'pl-relocated',
    name: 'Cafe Cũ',
    primaryCategoryId: 'cafe',
    secondaryCategoryIds: [],
    businessStatus: 'RELOCATED',
    recordStatus: 'ACTIVE',
    relocatedToPlaceId: 'pl-active',
    location: { address: '10 Lê Lợi', latitude: 10.77, longitude: 106.7 },
  };

  const { mod } = createAdminMocks(harness, {
    locale: 'en',
    apiOverrides: {
      searchAdminPlaces: async () => ({
        content: [activePlace, relocatedPlace],
        page: 0,
        size: 20,
        totalElements: 2,
        totalPages: 1,
        last: true,
      }),
      listAdminAreas: async () => [{ id: 'q1', name: 'Quận 1' }],
      patchAdminPlace: async (id, patch) => {
        patchCalls.push({ id, patch });
        return { ...activePlace, ...patch };
      },
    },
  });

  // Mount and switch to Places tab
  harness.reset();
  mod.AdminDashboardContent({ version: 1 });
  await harness.flushEffects();
  harness.reset();
  let nodes = flatten(mod.AdminDashboardContent({ version: 1 }));
  nodes.find(n => n.props?.['data-admin-tab'] === 'places').props.onClick();

  harness.reset();
  nodes = flatten(mod.AdminDashboardContent({ version: 1 }));
  await harness.flushEffects();
  harness.reset();
  nodes = flatten(mod.AdminDashboardContent({ version: 1 }));

  // Blocker #3: RELOCATED option removed from PATCH status dropdown
  const statusSelect = nodes.find(n => n.props?.['data-testid'] === 'admin-place-status-select');
  assert.ok(statusSelect, 'status select rendered');
  const statusOptions = flatten(statusSelect.props.children)
    .filter(n => n.type === 'option')
    .map(n => n.props.value);
  assert.deepEqual(Array.from(statusOptions), ['ACTIVE', 'TEMPORARILY_CLOSED', 'PERMANENTLY_CLOSED']);

  const flushAsync = () => new Promise(resolve => setTimeout(resolve, 15));

  // Blocker #3: PATCH omits businessStatus when unchanged
  const patchForm = nodes.find(n => n.props?.['data-form'] === 'admin-place-patch');
  patchForm.props.onSubmit({ preventDefault() {} });
  await flushAsync();
  assert.equal(patchCalls.length, 1);
  assert.equal('businessStatus' in patchCalls[0].patch, false, 'unchanged businessStatus omitted');

  // Changing status sends businessStatus
  harness.reset();
  nodes = flatten(mod.AdminDashboardContent({ version: 1 }));
  nodes.find(n => n.props?.['data-testid'] === 'admin-place-status-select').props.onChange({ target: { value: 'TEMPORARILY_CLOSED' } });
  harness.reset();
  nodes = flatten(mod.AdminDashboardContent({ version: 1 }));
  nodes.find(n => n.props?.['data-form'] === 'admin-place-patch').props.onSubmit({ preventDefault() {} });
  await flushAsync();
  assert.equal(patchCalls.length, 2);
  assert.equal(patchCalls[1].patch.businessStatus, 'TEMPORARILY_CLOSED');

  // Blocker #3: Selecting RELOCATED place locks every form and renders read-only notice
  harness.reset();
  nodes = flatten(mod.AdminDashboardContent({ version: 1 }));
  nodes.find(n => n.props?.['data-testid'] === 'admin-place-row-pl-relocated').props.onClick();
  harness.reset();
  nodes = flatten(mod.AdminDashboardContent({ version: 1 }));
  assert.ok(nodes.find(n => n.props?.['data-testid'] === 'admin-place-relocated-notice'), 'RELOCATED notice rendered');
  for (const testId of [
    'admin-place-patch-submit',
    'admin-place-relocate-submit',
    'admin-place-merge-submit',
  ]) {
    assert.equal(nodes.find(n => n.props?.['data-testid'] === testId)?.props?.disabled, true, `${testId} locked for RELOCATED place`);
  }
});

test('C-14 AdminDashboardContent report-target-preview handles public image-only post (no /api/media leak), hidden FRIENDS post, and FANPAGE', async () => {
  const mountSingleReport = async (report, apiResponses) => {
    const apiCalls = [];
    const harness = makeHarness();
    let locale = 'vi';
    const mod = loadTsx('../src/components/admin-dashboard.tsx', {
      react: harness.react,
      'next/link': { __esModule: true, default: 'a' },
      'lucide-react': new Proxy({}, { get: (_, k) => String(k) }),
      '@/lib/api-client': {
        api: {
          getVersion: () => 1,
          request: async path => {
            apiCalls.push(path);
            return apiResponses[path] ?? {};
          },
        },
        ApiError: class ApiError extends Error {},
      },
      '@/lib/i18n': i18n,
      '@/lib/admin-dashboard-contract': contract,
      '@/lib/admin-dashboard-api': {
        listModerationReports: async () => ({ content: [report], page: 0, size: 20, totalElements: 1, totalPages: 1, last: true }),
        getModerationReport: async () => report,
        resolveModerationReport: async () => report,
        listAdminAuditLogs: async () => ({ content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, last: true }),
        banAccount: async () => ({}),
        unbanAccount: async () => ({}),
        fetchAdminQueueOverview: async () => ({
          pendingProposals: { ok: true, count: 0 },
          pendingVerifications: { ok: true, count: 0 },
        }),
      },
      '@/lib/place-contract': {
        parsePlacePage: () => ({ content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, last: true }),
      },
      '@/lib/place-admin-api': {
        patchAdminPlace: async () => ({}),
        putAdminPlaceOutingFacts: async () => ({}),
        relocateAdminPlace: async () => ({}),
        mergeAdminPlace: async () => ({}),
      },
      './social-provider': {
        useSocial: () => ({
          locale,
          t: key => i18n.translate(locale, key),
          session: { accountId: 'admin-1', accessToken: 'tok' },
          setToast() {},
        }),
      },
      './ui/button': { Button: 'button' },
      './ui/card': { Card: 'div', CardContent: 'div', CardHeader: 'div', CardTitle: 'h3' },
      './ui/input': { Input: 'input' },
      './ui/skeleton': { Skeleton: 'div' },
      './ui/dialog': { Dialog: 'div', DialogContent: 'div', DialogHeader: 'div', DialogTitle: 'h3', DialogDescription: 'p', DialogFooter: 'div' },
    });
    const renderNodes = () => {
      harness.reset();
      return flatten(mod.AdminDashboardContent({ version: 1 }));
    };
    renderNodes();
    await harness.flushEffects();
    renderNodes();
    await harness.flushEffects();
    return {
      apiCalls,
      setLocale: next => { locale = next; },
      nodes: renderNodes,
    };
  };

  // 1) Public image-only post shows media attachment notice without leaking /api/media/ URLs or refetching on locale toggle
  const pubImg = await mountSingleReport(
    {
      id: 'rep-pub-img',
      reporterId: 'u-1',
      targetType: 'POST',
      targetId: 'post-img-only',
      reason: 'SPAM',
      description: 'image spam',
      status: 'PENDING',
      reviewedBy: null,
      reviewedAt: null,
      resolutionNote: null,
      createdAt: '2026-12-18T10:00:00Z',
    },
    {
      '/api/posts/post-img-only': {
        id: 'post-img-only',
        visibility: 'PUBLIC',
        content: '',
        mediaUrls: ['/api/media/secret-1.jpg', '/api/media/secret-2.jpg'],
      },
    },
  );
  const imgPreviewText = textOf(pubImg.nodes().find(n => n.props?.['data-testid'] === 'report-target-preview'));
  assert.ok(imgPreviewText.includes('2 tệp đính kèm'), 'image-only public post renders non-empty attachment summary');
  assert.equal(imgPreviewText.includes('/api/media/'), false, 'AC2: never exposes /api/media URL');
  const callsBeforeLocale = pubImg.apiCalls.filter(p => p === '/api/posts/post-img-only').length;
  assert.equal(callsBeforeLocale, 1);
  pubImg.setLocale('en');
  assert.ok(textOf(pubImg.nodes().find(n => n.props?.['data-testid'] === 'report-target-preview')).includes('2 media attachment'));
  assert.equal(pubImg.apiCalls.filter(p => p === '/api/posts/post-img-only').length, callsBeforeLocale, 'locale toggle does not refetch post preview');

  // 2) FRIENDS post must never display body text or email PII (AC2)
  const friendsPost = await mountSingleReport(
    {
      id: 'rep-friends',
      reporterId: 'u-1',
      targetType: 'POST',
      targetId: 'post-friends-secret',
      reason: 'HARASSMENT',
      description: 'private',
      status: 'PENDING',
      reviewedBy: null,
      reviewedAt: null,
      resolutionNote: null,
      createdAt: '2026-12-18T10:01:00Z',
    },
    {
      '/api/posts/post-friends-secret': {
        id: 'post-friends-secret',
        visibility: 'FRIENDS',
        content: 'Private friends text secret@example.test',
      },
    },
  );
  const friendsPreviewText = textOf(friendsPost.nodes().find(n => n.props?.['data-testid'] === 'report-target-preview'));
  assert.equal(friendsPreviewText.includes('Private friends text'), false, 'AC2: FRIENDS post text stays hidden');
  assert.equal(friendsPreviewText.includes('secret@example.test'), false, 'AC2: email stays hidden');
  assert.ok(friendsPreviewText.includes('Không tải được xem nhanh'));

  // 3) FANPAGE report previews public Fanpage title + description
  const fanpageRep = await mountSingleReport(
    {
      id: 'rep-fanpage',
      reporterId: 'u-1',
      targetType: 'FANPAGE',
      targetId: 'fp-1',
      reason: 'OTHER',
      description: 'fake page',
      status: 'PENDING',
      reviewedBy: null,
      reviewedAt: null,
      resolutionNote: null,
      createdAt: '2026-12-18T10:02:00Z',
    },
    {
      '/api/pages/fp-1': {
        id: 'fp-1',
        name: 'Cà phê Chính Chủ',
        description: 'Mô tả quán công khai',
      },
    },
  );
  const fpPreviewText = textOf(fanpageRep.nodes().find(n => n.props?.['data-testid'] === 'report-target-preview'));
  assert.ok(fpPreviewText.includes('Cà phê Chính Chủ'));
  assert.ok(fpPreviewText.includes('Mô tả quán công khai'));
});
