import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';
import * as i18n from '../src/lib/i18n.ts';

const jsx = (type, props) => ({ type, props });
const flatten = tree =>
  Array.isArray(tree)
    ? tree.flatMap(flatten)
    : tree && typeof tree === 'object'
      ? [tree, ...flatten(tree.props?.children)]
      : [];

function loadTsx(relativePath, mocks = {}) {
  const exports = {};
  runInNewContext(
    ts.transpileModule(readFileSync(new URL(relativePath, import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText,
    {
      exports,
      AbortController,
      process: { env: {} },
      require: name => {
        if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'fragment' };
        if (name in mocks) return mocks[name];
        return new Proxy({}, { get: (_, key) => key });
      },
    },
  );
  return exports;
}

test('Review Focus #4: hasSystemAdminRole accepts ADMIN and ROLE_ADMIN and rejects non-admin values', () => {
  const mod = loadTsx('../src/components/system-admin-access.ts', {
    react: {
      useEffect() {},
      useState: v => [v, () => {}],
      useSyncExternalStore: (_sub, snap) => snap(),
    },
    '@/lib/api-client': {
      api: {
        subscribe: () => () => {},
        getVersion: () => 0,
        getSession: () => null,
        request: async () => ({}),
      },
    },
  });
  assert.equal(mod.hasSystemAdminRole(['ADMIN']), true);
  assert.equal(mod.hasSystemAdminRole(['ROLE_ADMIN']), true);
  assert.equal(mod.hasSystemAdminRole(['USER']), false);
  assert.equal(mod.hasSystemAdminRole(null), false);
  assert.equal(mod.hasSystemAdminRole(undefined), false);
});

test('FanpageAdminNavItem renders null for non-admin and nav link with aria-current for authorized admin', () => {
  const loadNav = authorized =>
    loadTsx('../src/components/fanpage-admin-nav.tsx', {
      'next/link': { __esModule: true, default: 'a' },
      'lucide-react': { ShieldCheck: 'shield-icon' },
      './system-admin-access': {
        useSystemAdminAccess: () => ({ authorized, loading: false, error: '', version: 0, retry() {} }),
      },
    });

  const nonAdmin = loadNav(false).FanpageAdminNavItem({ active: false, label: 'Duyệt Fanpage' });
  assert.equal(nonAdmin, null);

  const adminInactive = loadNav(true).FanpageAdminNavItem({ active: false, label: 'Duyệt Fanpage' });
  assert.equal(adminInactive.type, 'a');
  assert.equal(adminInactive.props.href, '/pages/verifications/admin');
  assert.match(String(adminInactive.props.className), /\bnav-item\b/);
  assert.equal(adminInactive.props['aria-current'], undefined);

  const adminActive = loadNav(true).FanpageAdminNavItem({ active: true, label: 'Fanpage Admin' });
  assert.equal(adminActive.props['aria-current'], 'page');
  assert.match(String(adminActive.props.className), /\bactive\b/);
});

function renderShell(pathname, locale = 'vi', authorized = true) {
  const social = {
    self: { id: 'u1', name: 'Nguyễn Thiên Sơn', avatar: 'a.png' },
    people: [],
    following: [],
    blocked: [],
    requests: [],
    conversations: {},
    notifications: [],
    feedPosts: [],
    theme: 'light',
    setTheme() {},
    locale,
    setLocale() {},
    toast: '',
    shareFlight: null,
    clearShareFlight() {},
    storageError: '',
    session: { accountId: 'u1', accessToken: 'tok' },
    ready: true,
    loading: false,
    error: '',
    logout: async () => {},
    refreshData: async () => {},
    openComposer() {},
  };
  const FanpageAdminNavMarker = props => jsx('fanpage-admin-nav-marker', props);
  const mod = loadTsx('../src/components/app-shell.tsx', {
    react: {
      createContext: def => ({ Provider: 'provider', _defaultValue: def }),
      useContext: ctx => ctx?._defaultValue ?? { activePlaceId: null, setActivePlaceId() {} },
      useMemo: fn => fn(),
      useRef: v => ({ current: v }),
      useState: v => [v, () => {}],
      useEffect() {},
    },
    'next/navigation': { usePathname: () => pathname, useRouter: () => ({ replace() {}, push() {} }) },
    'next/link': { default: 'a' },
    'motion/react': { motion: { div: 'div' }, useAnimationControls: () => ({ set() {}, start: async () => {} }) },
    './social-provider': { useSocial: () => social },
    '@/lib/i18n': i18n,
    '@/lib/adapters': { assetUrl: v => v },
    '@/lib/route': { decodeRoute: v => decodeURIComponent(v) },
    './proposal-admin-access': { useProposalAdminAccess: () => ({ authorized }) },
    './system-admin-access': { useSystemAdminAccess: () => ({ authorized, loading: false, error: '' }) },
    './fanpage-admin-nav': { FanpageAdminNavItem: FanpageAdminNavMarker },
    './ui/button': { Button: 'button' },
    './spatial-map-rail': { SpatialMapRail: 'spatial-map-rail' },
  });
  const tree = mod.AppShell({ children: jsx('div', { 'data-testid': 'child' }) });
  return { nodes: flatten(tree), FanpageAdminNavMarker };
}

test('AppShell mounts /pages nav, isolated FanpageAdminNavItem, localized titles, and /pages/[id] backHref', () => {
  const hubVi = renderShell('/pages', 'vi');
  const pagesLink = hubVi.nodes.find(n => n.props?.href === '/pages');
  assert.ok(pagesLink, '#navMenu contains /pages link');
  assert.equal(pagesLink.props['aria-current'], 'page');
  assert.equal(hubVi.nodes.find(n => n.type === 'h1')?.props?.children, 'Fanpage');
  const adminNavNode = hubVi.nodes.find(n => n.type === hubVi.FanpageAdminNavMarker);
  assert.ok(adminNavNode, '#navMenu mounts FanpageAdminNavItem');
  assert.equal(adminNavNode.props.active, false);

  const hubEn = renderShell('/pages', 'en');
  assert.equal(hubEn.nodes.find(n => n.type === 'h1')?.props?.children, 'Fanpages');

  const detail = renderShell('/pages/pg-1', 'vi');
  const backLink = detail.nodes.find(n => n.props?.['data-testid'] === 'detail-back-link');
  assert.equal(backLink?.props?.href, '/pages');

  const adminVi = renderShell('/pages/verifications/admin', 'vi');
  assert.equal(adminVi.nodes.find(n => n.type === 'h1')?.props?.children, 'Duyệt xác minh Fanpage');
  const pagesLinkOnAdmin = adminVi.nodes.find(n => n.props?.href === '/pages');
  assert.equal(pagesLinkOnAdmin?.props?.['aria-current'], undefined, '/pages is not active on admin route');
  const adminNavOnAdmin = adminVi.nodes.find(n => n.type === adminVi.FanpageAdminNavMarker);
  assert.equal(adminNavOnAdmin?.props?.active, true);

  const adminEn = renderShell('/pages/verifications/admin', 'en');
  assert.equal(adminEn.nodes.find(n => n.type === 'h1')?.props?.children, 'Fanpage Verification Admin');

  const unauthAdmin = renderShell('/pages/verifications/admin', 'vi', false);
  assert.equal(unauthAdmin.nodes.find(n => n.type === 'h1'), undefined, 'unauthorized user does not see admin h1');
});

test('F6: useSystemAdminAccess deduplicates concurrent /api/auth/me calls, caches per session version, and aborts when all consumers unmount', async () => {
  const requests = [];
  let resolveMe;
  let version = 1;
  const session = { accountId: 'u-admin', accessToken: 'tok' };

  const hooksPerConsumer = () => {
    let idx = 0;
    const states = [];
    const effects = [];
    return {
      reset() { idx = 0; effects.length = 0; },
      effects,
      react: {
        useEffect(cb) { effects.push(cb); },
        useState(init) {
          const i = idx++;
          if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
          return [states[i], next => { states[i] = typeof next === 'function' ? next(states[i]) : next; }];
        },
        useSyncExternalStore: (_sub, snap) => snap(),
      },
    };
  };

  let activeReact = null;
  const mod = loadTsx('../src/components/system-admin-access.ts', {
    react: {
      useEffect: (...args) => activeReact.useEffect(...args),
      useState: (...args) => activeReact.useState(...args),
      useSyncExternalStore: (...args) => activeReact.useSyncExternalStore(...args),
    },
    '@/lib/api-client': {
      api: {
        subscribe: () => () => {},
        getVersion: () => version,
        getSession: () => session,
        request: (path, options) => {
          requests.push({ path, signal: options?.signal });
          return new Promise(resolve => { resolveMe = resolve; });
        },
      },
    },
  });

  // Mount 5 consumers simultaneously on the same session version
  const consumers = Array.from({ length: 5 }, () => hooksPerConsumer());
  const cleanups = [];
  for (const c of consumers) {
    activeReact = c.react;
    c.reset();
    mod.useSystemAdminAccess();
    for (const eff of c.effects) cleanups.push(eff());
  }

  assert.equal(requests.length, 1, '5 mounted consumers fire exactly 1 /api/auth/me request');
  assert.equal(requests[0].path, '/api/auth/me');
  assert.ok(requests[0].signal, 'passes AbortSignal to /api/auth/me');
  assert.equal(requests[0].signal.aborted, false);

  // Unmounting 4 of 5 does not abort the shared request
  for (let i = 0; i < 4; i++) cleanups[i]?.();
  assert.equal(requests[0].signal.aborted, false);

  // Resolve the shared request; 6th consumer hits cache with 0 extra requests
  resolveMe({ id: 'u-admin', roles: ['ADMIN'] });
  for (let i = 0; i < 5; i++) await Promise.resolve();

  const sixth = hooksPerConsumer();
  activeReact = sixth.react;
  sixth.reset();
  const cachedResult = mod.useSystemAdminAccess();
  for (const eff of sixth.effects) eff();
  assert.equal(cachedResult.authorized, true);
  assert.equal(cachedResult.loading, false);
  assert.equal(requests.length, 1, 'subsequent mount reuses cached result for same session version');

  // New session version starts a fresh request and aborts when all consumers unmount
  version = 2;
  const v2Consumer = hooksPerConsumer();
  activeReact = v2Consumer.react;
  v2Consumer.reset();
  mod.useSystemAdminAccess();
  const v2Cleanup = v2Consumer.effects[0]?.();
  assert.equal(requests.length, 2, 'new session version triggers a fresh /api/auth/me request');
  assert.equal(requests[1].signal.aborted, false);
  v2Cleanup?.();
  assert.equal(requests[1].signal.aborted, true, 'unmounting last consumer aborts in-flight request');
});
