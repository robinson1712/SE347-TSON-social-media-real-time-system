import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';
import * as i18n from '../src/lib/i18n.ts';
import * as contract from '../src/lib/fanpage-contract.ts';
import * as placeContract from '../src/lib/place-contract.ts';
import * as proposalContract from '../src/lib/proposal-contract.ts';
import * as uiError from '../src/lib/ui-error.ts';

const jsx = (type, props) => ({ type, props });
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
        if (name === '@/lib/ui-error') return uiError;
        if (name === '@/components/ui/skeleton') return { Skeleton: 'skeleton' };
        return new Proxy({}, { get: (_, key) => key });
      },
    },
  );
  return exports;
}

function makeStateHarness(initialStates = []) {
  let idx = 0;
  const states = [...initialStates];
  const setters = [];
  const useState = init => {
    const i = idx++;
    if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
    const setter = next => {
      states[i] = typeof next === 'function' ? next(states[i]) : next;
    };
    setters[i] = setter;
    return [states[i], setter];
  };
  return {
    reset() {
      idx = 0;
    },
    states,
    setters,
    react: {
      useState,
      useEffect() {},
      useRef: v => ({ current: v }),
      useCallback: fn => fn,
      useMemo: fn => fn(),
    },
  };
}

test('fanpage.css enforces wrapping and contains zero forbidden hexes or transition: all', () => {
  const css = readFileSync(new URL('../src/app/pages/fanpage.css', import.meta.url), 'utf8');
  assert.match(css, /overflow-wrap:\s*anywhere/i);
  assert.doesNotMatch(css, /#cc3d53/i);
  assert.doesNotMatch(css, /#ddecff/i);
  assert.doesNotMatch(css, /#fff5e3/i);
  assert.doesNotMatch(css, /transition\s*:\s*all/i);
  assert.match(css, /\[data-theme="dark"\]/);
});

test('FanpageHub renders semantic tablist, search form, verified badge, and admin shortcut ONLY for authorized admin', () => {
  const renderHub = ({ authorized = false, locale = 'vi', pages = [] }) => {
    const harness = makeStateHarness([
      'discover', // activeTab
      '', // searchInput
      '', // searchQuery
      pages, // discoverItems
      [], // managedItems
      [], // followedItems
      [], // verifications
      false, // loading
      '', // error
      false, // createOpen
    ]);
    const mod = loadTsx('../src/components/fanpage-hub.tsx', {
      react: harness.react,
      'next/link': { __esModule: true, default: 'a' },
      'lucide-react': new Proxy({}, { get: (_, k) => String(k) }),
      './social-provider': { useSocial: () => ({ locale, setLocale() {}, self: { id: 'u1' } }) },
      '@/lib/i18n': i18n,
      '@/lib/fanpage-contract': contract,
      '@/lib/fanpage-api': {
        listFanpages: async () => ({ content: pages, page: 0, size: 20, totalElements: pages.length, totalPages: 1, last: true }),
        listMyManagedFanpages: async () => ({ content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, last: true }),
        listMyFollowedFanpages: async () => ({ content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, last: true }),
        listMyVerifications: async () => ({ content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, last: true }),
      },
      '@/lib/place-contract': placeContract,
      './system-admin-access': { useSystemAdminAccess: () => ({ authorized }) },
      './fanpage-create-dialog': { FanpageCreateDialog: 'fanpage-create-dialog' },
      '@/components/ui/button': { Button: 'button' },
      '@/components/ui/input': { Input: 'input' },
    });
    harness.reset();
    return flatten(mod.FanpageHub());
  };

  const samplePage = {
    id: 'pg-1',
    name: 'Sài Gòn Roastery',
    category: 'cafe',
    description: 'Cà phê đặc sản',
    avatarUrl: null,
    coverUrl: null,
    ownerId: 'u1',
    followerCount: 12,
    verified: true,
    officialPlaceId: 'pl-1',
    verifiedAt: '2026-11-25T00:00:00Z',
    createdAt: '2026-11-25T00:00:00Z',
  };

  const userNodes = renderHub({ authorized: false, locale: 'vi', pages: [samplePage] });
  assert.ok(userNodes.some(n => n.props?.role === 'tablist'));
  const tabs = userNodes.filter(n => n.props?.role === 'tab');
  assert.equal(tabs.length, 4);
  assert.equal(tabs.filter(n => n.props?.['aria-selected'] === true).length, 1);
  assert.ok(userNodes.some(n => n.props?.['data-form'] === 'fanpage-search'));
  assert.ok(userNodes.some(n => n.props?.['data-testid'] === 'fanpage-verified-badge'));
  assert.equal(userNodes.some(n => n.props?.href === '/pages/verifications/admin'), false, 'non-admin does not see admin shortcut');

  const adminNodes = renderHub({ authorized: true, locale: 'en', pages: [samplePage] });
  assert.ok(adminNodes.some(n => n.props?.href === '/pages/verifications/admin'), 'admin sees shortcut');
  assert.match(textOf(adminNodes), /Discover/);
});

test('FanpageCreateDialog enforces mandatory SRS info (place, description, hours, phone, BR-15 photos), surfaces server 400 error, and supports VI/EN', async () => {
  let createdCalled = false;
  let verifyCalled = false;
  const pushed = [];
  const fakeFile = name => ({ name, type: 'image/jpeg', size: 1024 });
  const samplePlace = {
    id: 'pl-cafe-1',
    name: 'Cà phê Góc Sân',
    primaryCategoryId: 'cafe',
    secondaryCategoryIds: [],
    businessStatus: 'ACTIVE',
    recordStatus: 'ACTIVE',
    location: { address: '18B Nguyễn Thị Minh Khai, Q1', latitude: 10.78, longitude: 106.7 },
  };
  const harness = makeStateHarness([
    '   ', // 0: name
    'cafe', // 1: category
    '', // 2: description
    false, // 3: submitting
    '', // 4: error
    '', // 5: placeQuery
    [samplePlace], // 6: places
    false, // 7: loadingPlaces
    null, // 8: selectedPlace
    '', // 9: openingHours
    '', // 10: contactPhone
    [], // 11: selectedAmenities
    {}, // 12: evidenceFiles
  ]);

  const loadDialog = (locale, createImpl) =>
    loadTsx('../src/components/fanpage-create-dialog.tsx', {
      react: harness.react,
      'next/navigation': { useRouter: () => ({ push: p => pushed.push(p) }) },
      'lucide-react': new Proxy({}, { get: (_, k) => String(k) }),
      './social-provider': { useSocial: () => ({ locale, setLocale() {} }) },
      '@/lib/i18n': i18n,
      '@/lib/fanpage-contract': contract,
      '@/lib/fanpage-api': {
        createFanpage: createImpl,
        searchPlaces: async () => ({ content: [samplePlace], page: 0, size: 12, totalElements: 1, totalPages: 1, last: true }),
        uploadFanpageMedia: async file => ({ id: `media-${file.name}`, url: `/api/media/${file.name}` }),
        submitPageVerification: async () => {
          verifyCalled = true;
          return { id: 'ver-1', status: 'PENDING' };
        },
      },
      '@/lib/proposal-contract': proposalContract,
      '@/components/ui/dialog': {
        Dialog: ({ open, children }) => (open ? jsx('dialog-root', { children }) : null),
        DialogContent: ({ children }) => jsx('dialog-content', { children }),
        DialogHeader: ({ children }) => jsx('dialog-header', { children }),
        DialogTitle: ({ children }) => jsx('h2', { children }),
        DialogDescription: ({ children }) => jsx('p', { children }),
        DialogFooter: ({ children }) => jsx('footer', { children }),
      },
      '@/components/ui/button': { Button: 'button' },
      '@/components/ui/input': { Input: 'input' },
      '@/components/ui/textarea': { Textarea: 'textarea' },
    });

  const modEn = loadDialog('en', async () => {
    createdCalled = true;
    throw { status: 400, message: 'Profanity detected' };
  });
  harness.reset();
  const treeEn = modEn.FanpageCreateDialog({ open: true, onOpenChange() {} });
  assert.match(textOf(treeEn), /Create a new Fanpage/);
  const form = flatten(treeEn).find(n => n.type === 'form');
  assert.ok(form);
  await form.props.onSubmit({ preventDefault() {} });
  assert.equal(createdCalled, false, 'blank name blocked before API call');
  assert.match(String(harness.states[4]), /required/i);

  // Valid name alone without Place/BR-15 evidence must still be blocked
  harness.states[0] = 'Bad Word Page';
  harness.states[2] = 'Cozy garden coffee shop with cold brew';
  harness.states[8] = samplePlace;
  harness.states[9] = '07:00 - 22:00';
  harness.states[10] = '0901234567';
  harness.states[12] = { SPACE: fakeFile('space.jpg') }; // Missing MENU for cafe
  harness.states[4] = '';
  harness.reset();
  const treeMissingMenu = modEn.FanpageCreateDialog({ open: true, onOpenChange() {} });
  await flatten(treeMissingMenu).find(n => n.type === 'form').props.onSubmit({ preventDefault() {} });
  assert.equal(createdCalled, false, 'missing MENU evidence for cafe must block creation');
  assert.match(String(harness.states[4]), /MENU/);

  // Complete all required fields + SPACE & MENU photos -> hits API and surfaces server 400 profanity rejection
  harness.states[12] = { SPACE: fakeFile('space.jpg'), MENU: fakeFile('menu.jpg') };
  harness.states[4] = '';
  harness.reset();
  const tree2 = modEn.FanpageCreateDialog({ open: true, onOpenChange() {} });
  const form2 = flatten(tree2).find(n => n.type === 'form');
  await form2.props.onSubmit({ preventDefault() {} });
  assert.equal(createdCalled, true);
  assert.equal(verifyCalled, false);
  assert.match(String(harness.states[4]), /Profanity detected/);

  // Re-render with error populated and verify role="alert"
  harness.reset();
  const treeErr = modEn.FanpageCreateDialog({ open: true, onOpenChange() {} });
  assert.ok(flatten(treeErr).some(n => n.props?.role === 'alert'));

  // Verify VI label rendering & full success path submitting verification
  const modVi = loadDialog('vi', async () => ({ id: 'pg-2' }));
  harness.states[4] = '';
  harness.reset();
  const treeVi = modVi.FanpageCreateDialog({ open: true, onOpenChange() {} });
  assert.match(textOf(treeVi), /Tạo Fanpage mới/);
  await flatten(treeVi).find(n => n.type === 'form').props.onSubmit({ preventDefault() {} });
  assert.equal(verifyCalled, true, 'creating Fanpage submits BR-15 verification automatically');
});

function makeEffectHarness(initialStates = []) {
  let stateIdx = 0;
  let effectIdx = 0;
  const states = [...initialStates];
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
      useRef: v => ({ current: v }),
      useCallback: fn => fn,
      useMemo: fn => fn(),
    },
  };
}

test('Finding #1: FanpageHub does not refetch on VI->EN toggle and dynamically translates visible fetch errors', async () => {
  let locale = 'vi';
  let listCalls = 0;
  const harness = makeEffectHarness();
  const mod = loadTsx('../src/components/fanpage-hub.tsx', {
    react: harness.react,
    'next/link': { __esModule: true, default: 'a' },
    'lucide-react': new Proxy({}, { get: (_, k) => String(k) }),
    './social-provider': { useSocial: () => ({ locale, setLocale() {}, self: { id: 'u1' } }) },
    '@/lib/i18n': i18n,
    '@/lib/fanpage-contract': contract,
    '@/lib/fanpage-api': {
      listFanpages: async () => {
        listCalls++;
        throw { status: 404 };
      },
      listMyManagedFanpages: async () => ({ content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, last: true }),
      listMyFollowedFanpages: async () => ({ content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, last: true }),
      listMyVerifications: async () => ({ content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, last: true }),
    },
    '@/lib/place-contract': { categoryLabel: c => c },
    './system-admin-access': { useSystemAdminAccess: () => ({ authorized: false }) },
    './fanpage-create-dialog': { FanpageCreateDialog: 'fanpage-create-dialog' },
    '@/components/ui/button': { Button: 'button' },
    '@/components/ui/input': { Input: 'input' },
  });

  harness.reset();
  mod.FanpageHub();
  await harness.flushEffects();
  assert.equal(listCalls, 1);

  harness.reset();
  const viTree = mod.FanpageHub();
  assert.match(textOf(viTree), /Không tìm thấy/);

  locale = 'en';
  harness.reset();
  const enTree = mod.FanpageHub();
  await harness.flushEffects();
  assert.equal(listCalls, 1, 'locale toggle must not trigger redundant listFanpages refetch');
  assert.equal(harness.states[7], false, 'loading must remain false on locale toggle');
  assert.match(textOf(enTree), /not found/i);
  for (const deps of harness.capturedDeps) {
    assert.equal(deps.includes('vi') || deps.includes('en'), false, 'fetch useEffect deps must not include locale');
  }
});

test('PR109-1 & PR109-2: FanpageHub localizes verification card metadata and FanpageCreateDialog clears error on close and reopen', async () => {
  const sampleVerification = {
    id: 'ver-9',
    fanpageId: 'pg-1',
    placeId: 'pl-1',
    applicantId: 'u1',
    status: 'PENDING',
    evidenceMediaIds: ['m1', 'm2'],
    rejectionReason: null,
    createdAt: '2026-11-25T00:00:00Z',
  };
  const renderVerifications = locale => {
    const harness = makeStateHarness([
      'verifications', '', '', [], [], [], [sampleVerification], false, '', false,
    ]);
    const mod = loadTsx('../src/components/fanpage-hub.tsx', {
      react: harness.react,
      'next/link': { __esModule: true, default: 'a' },
      'lucide-react': new Proxy({}, { get: (_, k) => String(k) }),
      './social-provider': { useSocial: () => ({ locale, setLocale() {}, self: { id: 'u1' } }) },
      '@/lib/i18n': i18n,
      '@/lib/fanpage-contract': contract,
      '@/lib/fanpage-api': {},
      '@/lib/place-contract': placeContract,
      './system-admin-access': { useSystemAdminAccess: () => ({ authorized: false }) },
      './fanpage-create-dialog': { FanpageCreateDialog: 'fanpage-create-dialog' },
      '@/components/ui/button': { Button: 'button' },
      '@/components/ui/input': { Input: 'input' },
    });
    harness.reset();
    return textOf(mod.FanpageHub());
  };

  const viText = renderVerifications('vi');
  assert.match(viText, /Mã địa điểm: pl-1 · 2 tệp/);
  assert.doesNotMatch(viText, /Place ID:/);
  assert.doesNotMatch(viText, /2 files/);
  assert.match(renderVerifications('en'), /Place ID: pl-1 · 2 files/);

  // PR109-2: FanpageCreateDialog clears error on Cancel / onOpenChange(false) and on false -> true reopen while preserving name
  const closedCalls = [];
  const harness = makeEffectHarness(['Keep My Name', 'cafe', '', false, 'Stale error']);
  const mod = loadTsx('../src/components/fanpage-create-dialog.tsx', {
    react: harness.react,
    'next/navigation': { useRouter: () => ({ push() {} }) },
    './social-provider': { useSocial: () => ({ locale: 'vi', setLocale() {} }) },
    '@/lib/i18n': i18n,
    '@/lib/fanpage-contract': contract,
    '@/lib/fanpage-api': { createFanpage: async () => ({ id: 'pg-2' }) },
    '@/lib/proposal-contract': proposalContract,
    '@/components/ui/dialog': {
      Dialog: 'dialog-root',
      DialogContent: 'dialog-content',
      DialogHeader: 'dialog-header',
      DialogTitle: 'h2',
      DialogDescription: 'p',
      DialogFooter: 'footer',
    },
    '@/components/ui/button': { Button: 'button' },
    '@/components/ui/input': { Input: 'input' },
    '@/components/ui/textarea': { Textarea: 'textarea' },
  });

  harness.reset();
  const openTree = mod.FanpageCreateDialog({ open: true, onOpenChange: v => closedCalls.push(v) });
  await harness.flushEffects();
  const nodes = flatten(openTree);
  const dialogRoot = nodes.find(n => n.type === 'dialog-root');
  dialogRoot.props.onOpenChange(false);
  assert.equal(harness.states[4], '', 'onOpenChange(false) clears stale error');
  assert.deepEqual(closedCalls, [false]);

  harness.states[4] = 'Another error';
  harness.reset();
  const openTree2 = mod.FanpageCreateDialog({ open: true, onOpenChange: v => closedCalls.push(v) });
  const cancelBtn = flatten(openTree2).find(n => n.type === 'button' && n.props?.type === 'button' && n.props?.variant === 'ghost');
  cancelBtn.props.onClick();
  assert.equal(harness.states[4], '', 'Cancel clears stale error');

  // Reopen transition false -> true clears stale error via effect while keeping typed name
  harness.states[4] = 'Old error before reopen';
  harness.reset();
  mod.FanpageCreateDialog({ open: false, onOpenChange() {} });
  await harness.flushEffects();
  harness.reset();
  mod.FanpageCreateDialog({ open: true, onOpenChange() {} });
  await harness.flushEffects();
  assert.equal(harness.states[4], '', 'reopening dialog clears stale error');
  assert.equal(harness.states[0], 'Keep My Name', 'reopening dialog preserves user draft name');
});

test('F3, F4, F6, F8: FanpageHub localizes category, elevates avatar z-index, sanitizes 5xx errors with Retry and hides empty state, and renders loading skeleton', async () => {
  let listCalls = 0;
  let shouldFail = true;
  const samplePage = {
    id: 'pg-cafe',
    name: 'Mơ Phố Coffee',
    category: 'restaurant-food',
    description: 'Quán ấm cúng',
    avatarUrl: null,
    coverUrl: null,
    ownerId: 'u1',
    followerCount: 9,
    verified: false,
    officialPlaceId: null,
    verifiedAt: null,
    createdAt: '2026-12-01T00:00:00Z',
  };
  const harness = makeEffectHarness();
  const mod = loadTsx('../src/components/fanpage-hub.tsx', {
    react: harness.react,
    'next/link': { __esModule: true, default: 'a' },
    'lucide-react': new Proxy({}, { get: (_, k) => String(k) }),
    './social-provider': { useSocial: () => ({ locale: 'vi', setLocale() {}, self: { id: 'u1' } }) },
    '@/lib/i18n': i18n,
    '@/lib/fanpage-contract': contract,
    '@/lib/fanpage-api': {
      listFanpages: async () => {
        listCalls++;
        if (shouldFail) {
          throw { status: 503, message: 'Internal error: No fallback available.' };
        }
        return { content: [samplePage], page: 0, size: 20, totalElements: 1, totalPages: 1, last: true };
      },
      listMyManagedFanpages: async () => ({ content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, last: true }),
      listMyFollowedFanpages: async () => ({ content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, last: true }),
      listMyVerifications: async () => ({ content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, last: true }),
    },
    '@/lib/place-contract': placeContract,
    './system-admin-access': { useSystemAdminAccess: () => ({ authorized: false }) },
    './fanpage-create-dialog': { FanpageCreateDialog: 'fanpage-create-dialog' },
    '@/components/ui/button': { Button: 'button' },
    '@/components/ui/input': { Input: 'input' },
  });

  // Initial fetch fails with raw 503 technical string
  harness.reset();
  mod.FanpageHub();
  await harness.flushEffects();
  assert.equal(listCalls, 1);

  harness.reset();
  const errTree = mod.FanpageHub();
  const errNodes = flatten(errTree);
  const errText = textOf(errTree);
  assert.doesNotMatch(errText, /No fallback available|Internal error/i, 'sanitizes raw 5xx technical text');
  assert.match(errText, /Không thể tải danh sách Fanpage/);
  assert.doesNotMatch(errText, /Không tìm thấy Fanpage nào phù hợp/, 'empty state must not render when error is present');

  // Local Retry button re-fetches and renders localized category + z-10 avatar row
  const retryBtn = errNodes.find(n => n.props?.['data-testid'] === 'fanpage-retry-btn');
  assert.ok(retryBtn, 'renders local Retry button');
  shouldFail = false;
  retryBtn.props.onClick();
  harness.reset();
  mod.FanpageHub();
  await harness.flushEffects();
  assert.equal(listCalls, 2, 'clicking Retry re-fetches listFanpages');

  harness.reset();
  const loadedTree = mod.FanpageHub();
  const loadedNodes = flatten(loadedTree);
  assert.match(textOf(loadedTree), /Nhà hàng \/ Ẩm thực/, 'uses categoryDisplayName(id, locale)');
  assert.ok(
    loadedNodes.some(n => String(n.props?.className ?? '').includes('relative z-10') && String(n.props?.className ?? '').includes('-mt-6')),
    'avatar overlap row carries relative z-10',
  );

  // Loading state renders editorial skeleton grid
  harness.states[7] = true;
  harness.reset();
  const loadingNodes = flatten(mod.FanpageHub());
  assert.ok(loadingNodes.some(n => n.props?.['data-testid'] === 'fanpage-loading-skeleton'));
});
