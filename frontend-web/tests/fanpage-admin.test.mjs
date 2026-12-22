import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';
import * as i18n from '../src/lib/i18n.ts';
import * as contract from '../src/lib/fanpage-contract.ts';

const jsx = (type, props, key) => ({ type, props, key });
const flatten = tree =>
  Array.isArray(tree)
    ? tree.flatMap(flatten)
    : tree && typeof tree === 'object'
      ? [tree, ...flatten(tree.props?.children)]
      : [];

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

function makeStateHarness(initialStates = []) {
  let idx = 0;
  const states = [...initialStates];
  const useState = init => {
    const i = idx++;
    if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
    const setter = next => {
      states[i] = typeof next === 'function' ? next(states[i]) : next;
    };
    return [states[i], setter];
  };
  return {
    reset() {
      idx = 0;
    },
    states,
    react: {
      useState,
      useEffect() {},
      useRef: v => ({ current: v }),
      useCallback: fn => fn,
      useMemo: fn => fn(),
    },
  };
}

const samplePending = {
  id: 'ver-1',
  fanpageId: 'pg-2',
  placeId: 'place-cafe-1',
  applicantId: 'u-2',
  status: 'PENDING',
  evidenceMediaIds: ['m-1', 'm-2'],
  businessCategory: 'cafe',
  businessRegistration: null,
  contactPhone: null,
  contactEmail: null,
  note: null,
  rejectionReason: null,
  reviewedBy: null,
  reviewedAt: null,
  createdAt: '2026-11-25T00:00:00Z',
  updatedAt: null,
};

test('FanpageVerificationAdmin denies non-admin with role="alert" and never calls listAdminVerifications', () => {
  let listCalled = false;
  const harness = makeStateHarness();
  const mod = loadTsx('../src/components/fanpage-verification-admin.tsx', {
    react: harness.react,
    'next/link': { __esModule: true, default: 'a' },
    'lucide-react': new Proxy({}, { get: (_, k) => String(k) }),
    './social-provider': { useSocial: () => ({ locale: 'vi', setLocale() {} }) },
    './system-admin-access': {
      useSystemAdminAccess: () => ({ version: 1, authorized: false, loading: false, error: '', retry() {} }),
    },
    '@/lib/api-client': { api: { getVersion: () => 1 } },
    '@/lib/i18n': i18n,
    '@/lib/fanpage-contract': contract,
    '@/lib/fanpage-api': {
      listAdminVerifications: async () => {
        listCalled = true;
        return { content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, last: true };
      },
      getVerification: async () => samplePending,
      decideVerification: async () => samplePending,
      getMediaMetadata: async () => ({ id: 'm-1', url: '/api/media/m-1/content/a.png' }),
      getFanpage: async () => ({ id: 'pg-2', name: 'Clone' }),
      getOfficialPlace: async () => null,
    },
    './secure-media': { SecureImage: 'img' },
    '@/components/ui/button': { Button: 'button' },
    '@/components/ui/textarea': { Textarea: 'textarea' },
  });

  const tree = mod.FanpageVerificationAdmin();
  const nodes = flatten(tree);
  assert.ok(nodes.some(n => n.props?.role === 'alert'), 'renders access denied alert');
  assert.equal(listCalled, false);
});

test('Review Focus #2 & AT-32: FanpageVerificationQueue filters, validates rejection reason, and syncs CONFLICT on 409 FANPAGE_PLACE_CONFLICT', async () => {
  let decideCalls = 0;
  const reloadedIds = [];

  // State order in FanpageVerificationQueue:
  // 0: statusFilter, 1: items, 2: selected, 3: fanpageInfo, 4: placeInfo,
  // 5: mediaItems, 6: mediaWarning, 7: rejectionReason, 8: loading,
  // 9: deciding, 10: error, 11: notice
  const harness = makeStateHarness([
    'PENDING',
    [samplePending],
    samplePending,
    null,
    null,
    [],
    '',
    '   ',
    false,
    false,
    '',
    '',
  ]);

  const mod = loadTsx('../src/components/fanpage-verification-admin.tsx', {
    react: harness.react,
    'next/link': { __esModule: true, default: 'a' },
    'lucide-react': new Proxy({}, { get: (_, k) => String(k) }),
    './social-provider': { useSocial: () => ({ locale: 'vi', setLocale() {} }) },
    './system-admin-access': {
      useSystemAdminAccess: () => ({ version: 1, authorized: true, loading: false, error: '', retry() {} }),
    },
    '@/lib/api-client': { api: { getVersion: () => 1 } },
    '@/lib/i18n': i18n,
    '@/lib/fanpage-contract': contract,
    '@/lib/fanpage-api': {
      listAdminVerifications: async () => ({ content: [samplePending], page: 0, size: 20, totalElements: 1, totalPages: 1, last: true }),
      getVerification: async id => {
        reloadedIds.push(id);
        return {
          ...samplePending,
          status: 'CONFLICT',
          rejectionReason: 'FANPAGE_PLACE_CONFLICT: Place already has an active official fanpage',
        };
      },
      decideVerification: async (_id, input) => {
        decideCalls++;
        if (input.action === 'APPROVE') {
          throw { status: 409, message: 'FANPAGE_PLACE_CONFLICT: Place already has an active official fanpage' };
        }
        return { ...samplePending, status: 'REJECTED', rejectionReason: input.rejectionReason };
      },
      getMediaMetadata: async id => ({ id, url: `/api/media/${id}/content/a.png` }),
      getFanpage: async () => ({ id: 'pg-2', name: 'Clone' }),
      getOfficialPlace: async () => null,
    },
    './secure-media': { SecureImage: 'img' },
    '@/components/ui/button': { Button: 'button' },
    '@/components/ui/textarea': { Textarea: 'textarea' },
  });

  harness.reset();
  const tree = mod.FanpageVerificationQueue({ version: 1 });
  const nodes = flatten(tree);

  // Status filter buttons exist for PENDING, APPROVED, REJECTED, CONFLICT, ALL
  const filterButtons = nodes.filter(n => n.props?.['data-status-filter']);
  assert.deepEqual(
    filterButtons.map(n => n.props['data-status-filter']),
    ['PENDING', 'APPROVED', 'REJECTED', 'CONFLICT', 'ALL'],
  );

  // Rejecting with blank reason blocks decideVerification and sets inline error
  const rejectForm = nodes.find(n => n.props?.['data-form'] === 'fanpage-admin-reject');
  assert.ok(rejectForm);
  await rejectForm.props.onSubmit({ preventDefault() {} });
  assert.equal(decideCalls, 0, 'blank rejection reason must not invoke decideVerification');
  harness.reset();
  const rejectErrTree = mod.FanpageVerificationQueue({ version: 1 });
  const rejectAlert = flatten(rejectErrTree).find(n => n.props?.role === 'alert');
  assert.ok(rejectAlert && textOf(rejectAlert).length > 0);

  // Approving when place already has an active official fanpage triggers 409 FANPAGE_PLACE_CONFLICT + getVerification re-read
  harness.states[10] = null;
  harness.reset();
  const tree2 = mod.FanpageVerificationQueue({ version: 1 });
  const approveBtn = flatten(tree2).find(n => n.props?.['data-testid'] === 'fanpage-admin-approve');
  assert.ok(approveBtn);
  await approveBtn.props.onClick();
  await new Promise(resolve => setTimeout(resolve, 10));

  assert.equal(decideCalls, 1);
  assert.deepEqual(reloadedIds, ['ver-1'], 're-reads verification after 409 conflict');
  harness.reset();
  const conflictTree = mod.FanpageVerificationQueue({ version: 1 });
  const conflictAlert = flatten(conflictTree).find(n => n.props?.role === 'alert');
  assert.ok(conflictAlert);
  assert.match(textOf(conflictAlert), /Official Fanpage|Xung đột/i);
  assert.doesNotMatch(textOf(conflictAlert), /FANPAGE_PLACE_CONFLICT/i);
  assert.equal(harness.states[2].status, 'CONFLICT', 'selected item synced to CONFLICT');
  assert.equal(harness.states[1][0].status, 'CONFLICT', 'list row synced to CONFLICT');
});

test('FanpageVerificationQueue useEffect dependency lists contain only stable primitive values (never unstable t closure)', () => {
  const capturedDeps = [];
  const harness = makeStateHarness(['PENDING', [samplePending], samplePending, null, null, [], '', '', false, false, '', '']);
  const mod = loadTsx('../src/components/fanpage-verification-admin.tsx', {
    react: {
      ...harness.react,
      useEffect: (_cb, deps) => {
        if (deps) capturedDeps.push(deps);
      },
    },
    'next/link': { __esModule: true, default: 'a' },
    'lucide-react': new Proxy({}, { get: (_, k) => String(k) }),
    './social-provider': { useSocial: () => ({ locale: 'vi', setLocale() {} }) },
    './system-admin-access': {
      useSystemAdminAccess: () => ({ version: 1, authorized: true, loading: false, error: '', retry() {} }),
    },
    '@/lib/api-client': { api: { getVersion: () => 1 } },
    '@/lib/i18n': i18n,
    '@/lib/fanpage-contract': contract,
    '@/lib/fanpage-api': {
      listAdminVerifications: async () => ({ content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, last: true }),
      getVerification: async () => samplePending,
      decideVerification: async () => samplePending,
      getMediaMetadata: async () => ({ id: 'm-1', url: '/api/media/m-1/content/a.png' }),
      getFanpage: async () => ({ id: 'pg-2', name: 'Clone' }),
      getOfficialPlace: async () => null,
    },
    './secure-media': { SecureImage: 'img' },
    '@/components/ui/button': { Button: 'button' },
    '@/components/ui/textarea': { Textarea: 'textarea' },
  });
  harness.reset();
  mod.FanpageVerificationQueue({ version: 1 });
  assert.ok(capturedDeps.length >= 2);
  for (const depList of capturedDeps) {
    assert.equal(depList.some(d => typeof d === 'function'), false, 'effect deps must not contain unstable function closures');
  }
});

function makeEffectHarness(initialStates = []) {
  let stateIdx = 0;
  let effectIdx = 0;
  let refIdx = 0;
  const states = [...initialStates];
  const refs = [];
  const prevDeps = [];
  const cleanups = [];
  const pendingEffects = [];
  const capturedDeps = [];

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
    if (deps) capturedDeps[i] = deps;
    const prev = prevDeps[i];
    const changed =
      !prev ||
      !deps ||
      prev.length !== deps.length ||
      deps.some((d, j) => !Object.is(d, prev[j]));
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
    capturedDeps,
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

test('Finding #1: FanpageVerificationQueue does not refetch on VI->EN toggle, translates warnings/errors on render, and admin wrapper keys queue by access.version', async () => {
  let locale = 'vi';
  let listCalls = 0;
  let pageCalls = 0;
  let placeCalls = 0;
  let mediaCalls = 0;
  const harness = makeEffectHarness();

  const mod = loadTsx('../src/components/fanpage-verification-admin.tsx', {
    react: harness.react,
    'next/link': { __esModule: true, default: 'a' },
    'lucide-react': new Proxy({}, { get: (_, k) => String(k) }),
    './social-provider': { useSocial: () => ({ locale, setLocale() {} }) },
    './system-admin-access': {
      useSystemAdminAccess: () => ({ version: 7, authorized: true, loading: false, error: '', retry() {} }),
    },
    '@/lib/api-client': { api: { getVersion: () => 1 } },
    '@/lib/i18n': i18n,
    '@/lib/fanpage-contract': contract,
    '@/lib/fanpage-api': {
      listAdminVerifications: async () => {
        listCalls++;
        return { content: [samplePending], page: 0, size: 30, totalElements: 1, totalPages: 1, last: true };
      },
      getVerification: async () => samplePending,
      decideVerification: async () => samplePending,
      getMediaMetadata: async id => {
        mediaCalls++;
        if (id === 'm-2') throw new Error('404');
        return { id, url: `/api/media/${id}/content/a.png` };
      },
      getFanpage: async () => {
        pageCalls++;
        return { id: 'pg-2', name: 'Clone' };
      },
      getOfficialPlace: async () => {
        placeCalls++;
        return null;
      },
    },
    './secure-media': { SecureImage: 'img' },
    '@/components/ui/button': { Button: 'button' },
    '@/components/ui/textarea': { Textarea: 'textarea' },
  });

  // Admin wrapper must key FanpageVerificationQueue by access.version
  const adminEl = mod.FanpageVerificationAdmin();
  assert.equal(adminEl.key, 7, 'FanpageVerificationQueue must have key={access.version}');
  assert.equal(adminEl.props.version, 7);

  // Mount queue in VI -> loads list, then loads selected details + media (1 fails -> mediaWarning)
  harness.reset();
  mod.FanpageVerificationQueue({ version: 1 });
  await harness.flushEffects();
  harness.reset();
  mod.FanpageVerificationQueue({ version: 1 });
  await harness.flushEffects();
  harness.reset();
  const viTree = mod.FanpageVerificationQueue({ version: 1 });

  assert.equal(listCalls, 1);
  assert.equal(pageCalls, 1);
  assert.equal(placeCalls, 1);
  assert.equal(mediaCalls, 2);
  assert.match(textOf(viTree), /Không thể tải một số ảnh minh chứng/);

  // Toggle VI -> EN: zero extra refetches, warning dynamically translates
  locale = 'en';
  harness.reset();
  const enTree = mod.FanpageVerificationQueue({ version: 1 });
  await harness.flushEffects();
  assert.equal(listCalls, 1, 'locale toggle must not refetch listAdminVerifications');
  assert.equal(pageCalls, 1, 'locale toggle must not refetch getFanpage');
  assert.equal(placeCalls, 1, 'locale toggle must not refetch getOfficialPlace');
  assert.equal(mediaCalls, 2, 'locale toggle must not refetch getMediaMetadata');
  assert.match(textOf(enTree), /Some evidence images could not be loaded/);
  for (const deps of harness.capturedDeps) {
    assert.equal(deps.includes('vi') || deps.includes('en'), false, 'queue effect deps must not include locale');
  }

  // Error translation on VI -> EN toggle without refetching
  let errLocale = 'vi';
  let errListCalls = 0;
  const errHarness = makeEffectHarness();
  const errMod = loadTsx('../src/components/fanpage-verification-admin.tsx', {
    react: errHarness.react,
    'next/link': { __esModule: true, default: 'a' },
    'lucide-react': new Proxy({}, { get: (_, k) => String(k) }),
    './social-provider': { useSocial: () => ({ locale: errLocale, setLocale() {} }) },
    './system-admin-access': {
      useSystemAdminAccess: () => ({ version: 1, authorized: true, loading: false, error: '', retry() {} }),
    },
    '@/lib/api-client': { api: { getVersion: () => 1 } },
    '@/lib/i18n': i18n,
    '@/lib/fanpage-contract': contract,
    '@/lib/fanpage-api': {
      listAdminVerifications: async () => {
        errListCalls++;
        throw { status: 403 };
      },
      getVerification: async () => samplePending,
      decideVerification: async () => samplePending,
      getMediaMetadata: async id => ({ id, url: `/api/media/${id}/content/a.png` }),
      getFanpage: async () => ({ id: 'pg-2', name: 'Clone' }),
      getOfficialPlace: async () => null,
    },
    './secure-media': { SecureImage: 'img' },
    '@/components/ui/button': { Button: 'button' },
    '@/components/ui/textarea': { Textarea: 'textarea' },
  });
  errHarness.reset();
  errMod.FanpageVerificationQueue({ version: 1 });
  await errHarness.flushEffects();
  errHarness.reset();
  const viErrTree = errMod.FanpageVerificationQueue({ version: 1 });
  assert.match(textOf(viErrTree), /Cần quyền Quản trị hệ thống/);

  errLocale = 'en';
  errHarness.reset();
  const enErrTree = errMod.FanpageVerificationQueue({ version: 1 });
  await errHarness.flushEffects();
  assert.equal(errListCalls, 1, 'error locale toggle must not refetch queue');
  assert.match(textOf(enErrTree), /System ADMIN permission is required/);
});

test('PR109-1: FanpageVerificationQueue translates queue item, request metadata, and evidence alt in VI and EN', () => {
  const renderQueue = locale => {
    const harness = makeStateHarness([
      'PENDING',
      [samplePending],
      samplePending,
      null,
      null,
      [{ id: 'm-1', url: '/api/media/m-1/content/a.png' }],
      '',
      '',
      false,
      false,
      '',
      '',
    ]);
    const mod = loadTsx('../src/components/fanpage-verification-admin.tsx', {
      react: harness.react,
      'next/link': { __esModule: true, default: 'a' },
      'lucide-react': new Proxy({}, { get: (_, k) => String(k) }),
      './social-provider': { useSocial: () => ({ locale, setLocale() {} }) },
      './system-admin-access': {
        useSystemAdminAccess: () => ({ version: 1, authorized: true, loading: false, error: '', retry() {} }),
      },
      '@/lib/api-client': { api: { getVersion: () => 1 } },
      '@/lib/i18n': i18n,
      '@/lib/fanpage-contract': contract,
      '@/lib/fanpage-api': {},
      './secure-media': { SecureImage: 'img' },
      '@/components/ui/button': { Button: 'button' },
      '@/components/ui/textarea': { Textarea: 'textarea' },
    });
    harness.reset();
    return flatten(mod.FanpageVerificationQueue({ version: 1 }));
  };

  const viNodes = renderQueue('vi');
  const viText = textOf(viNodes);
  assert.match(viText, /Hồ sơ ver-1 · Người nộp u-2/);
  assert.match(viText, /Fanpage: pg-2 · Địa điểm: place-cafe-1/);
  assert.doesNotMatch(viText, /Request /);
  assert.doesNotMatch(viText, /Applicant /);
  assert.equal(viNodes.find(n => n.type === 'img')?.props?.alt, 'Ảnh minh chứng m-1');

  const enNodes = renderQueue('en');
  const enText = textOf(enNodes);
  assert.match(enText, /Request ver-1 · Applicant u-2/);
  assert.match(enText, /Fanpage: pg-2 · Place: place-cafe-1/);
  assert.equal(enNodes.find(n => n.type === 'img')?.props?.alt, 'Evidence m-1');
});
