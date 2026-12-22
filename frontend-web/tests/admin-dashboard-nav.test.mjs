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

test('AdminDashboardNavItem renders null for non-admin and /admin nav pill with data-tab and aria-current for admin', () => {
  const loadNav = authorized =>
    loadTsx('../src/components/admin-dashboard-nav.tsx', {
      'next/link': { __esModule: true, default: 'a' },
      'lucide-react': { BarChart3: 'chart-icon' },
      './system-admin-access': {
        useSystemAdminAccess: () => ({ authorized, loading: false, error: '', version: 0, retry() {} }),
      },
    });

  assert.equal(loadNav(false).AdminDashboardNavItem({ active: false, label: 'Quản trị' }), null);

  const inactive = loadNav(true).AdminDashboardNavItem({ active: false, label: 'Quản trị' });
  assert.equal(inactive.type, 'a');
  assert.equal(inactive.props.href, '/admin');
  assert.equal(inactive.props['data-tab'], 'admin-dashboard');
  assert.match(String(inactive.props.className), /\bnav-item\b/);
  assert.equal(inactive.props['aria-current'], undefined);

  const active = loadNav(true).AdminDashboardNavItem({ active: true, label: 'Admin Hub' });
  assert.equal(active.props['aria-current'], 'page');
  assert.match(String(active.props.className), /\bactive\b/);
});

function renderShell(pathname, locale = 'vi', authorized = true) {
  const social = {
    self: { id: 'u1', name: 'Admin', avatar: 'a.png' },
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
  const AdminDashboardNavMarker = props => jsx('admin-dashboard-nav-marker', props);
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
    './admin-dashboard-nav': { AdminDashboardNavItem: AdminDashboardNavMarker },
    './ui/button': { Button: 'button' },
    './spatial-map-rail': { SpatialMapRail: 'spatial-map-rail' },
  });
  const tree = mod.AppShell({ children: jsx('div', { 'data-testid': 'child' }) });
  return { nodes: flatten(tree), AdminDashboardNavMarker, FanpageAdminNavMarker };
}

test('AppShell mounts AdminDashboardNavItem next to FanpageAdminNavItem and sets active + title for /admin', () => {
  const onAdminVi = renderShell('/admin', 'vi');
  assert.equal(onAdminVi.nodes.find(n => n.type === 'h1')?.props?.children, 'Dashboard quản trị nâng cao');
  const adminNav = onAdminVi.nodes.find(n => n.type === onAdminVi.AdminDashboardNavMarker);
  const fanpageNav = onAdminVi.nodes.find(n => n.type === onAdminVi.FanpageAdminNavMarker);
  assert.ok(adminNav && fanpageNav);
  assert.equal(adminNav.props.active, true);
  assert.equal(fanpageNav.props.active, false);

  const onAdminEn = renderShell('/admin', 'en');
  assert.equal(onAdminEn.nodes.find(n => n.type === 'h1')?.props?.children, 'Advanced Admin Dashboard');

  const onFeed = renderShell('/', 'vi');
  const feedAdminNav = onFeed.nodes.find(n => n.type === onFeed.AdminDashboardNavMarker);
  assert.equal(feedAdminNav?.props?.active, false);

  const unauthorizedAdmin = renderShell('/admin', 'vi', false);
  assert.equal(unauthorizedAdmin.nodes.find(n => n.type === 'h1'), undefined, 'unauthorized /admin hides admin heading');
});
