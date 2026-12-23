import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';
import * as i18n from '../src/lib/i18n.ts';

const jsx = (type, props) => ({ type, props });
function load(file, mocks = {}) {
  const exports = {};
  runInNewContext(ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, { exports, process: { env: {} }, require: name => {
    if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx };
    if (name in mocks) return mocks[name];
    return new Proxy({}, { get: (_, key) => key });
  } });
  return exports;
}
function nav(authorized = false, path = '/proposals', pathname = '/') {
  const social = { self: { id: 'user-1', name: 'Fixture User' }, people: [], following: [], requests: [], conversations: [], notifications: [], topics: [], categories: [], ready: true, session: {}, theme: 'light', locale: 'en' };
  const component = load('../src/components/app-shell.tsx', {
    'react': {
      createContext: def => ({ Provider: 'provider', _defaultValue: def }),
      useContext: ctx => ctx?._defaultValue ?? { activePlaceId: null, setActivePlaceId() {} },
      useRef: value => ({ current: value }),
      useState: value => [value, () => {}],
      useEffect() {},
    },
    'next/navigation': { usePathname: () => pathname, useRouter: () => ({}) },
    'next/link': { default: 'a' },
    'motion/react': { motion: { div: 'div' }, useAnimationControls: () => ({}) },
    './social-provider': { useSocial: () => social },
    '@/lib/adapters': { assetUrl: value => value },
    '@/lib/i18n': i18n,
    '@/lib/route': { decodeRoute: value => decodeURIComponent(value) },
    './proposal-admin-access': { useProposalAdminAccess: () => ({ authorized }) },
    './fanpage-admin-nav': { FanpageAdminNavItem: 'fanpage-admin-nav' },
    './ui/button': { Button: 'button' },
    './spatial-map-rail': { SpatialMapRail: 'spatial-map-rail' },
  });
  function flatten(tree) { return Array.isArray(tree) ? tree.flatMap(flatten) : tree && typeof tree === 'object' ? [tree, ...flatten(tree.props?.children)] : []; }
  return flatten(component.AppShell({ children: null })).filter(node => node.props?.href === path);
}

function shellNodes(pathname = '/proposals', authorized = true) {
  const scrolled = [];
  const effects = [];
  const social = { self: { id: 'user-1', name: 'Fixture User' }, people: [], following: [], requests: [], conversations: [], notifications: [], topics: [], categories: [], ready: true, session: {}, theme: 'light', locale: 'en' };
  const navEl = {
    querySelector(selector) {
      if (selector !== '.nav-item.active') return null;
      return { scrollIntoView(opts) { scrolled.push(opts); } };
    },
  };
  let refIdx = 0;
  const refs = [];
  const component = load('../src/components/app-shell.tsx', {
    'react': {
      createContext: def => ({ Provider: 'provider', _defaultValue: def }),
      useContext: ctx => ctx?._defaultValue ?? { activePlaceId: null, setActivePlaceId() {} },
      useRef: value => {
        const idx = refIdx++;
        return (refs[idx] ??= { current: value });
      },
      useState: value => [value, () => {}],
      useEffect: cb => effects.push(cb),
    },
    'next/navigation': { usePathname: () => pathname, useRouter: () => ({}) },
    'next/link': { default: 'a' },
    'motion/react': { motion: { div: 'div' }, useAnimationControls: () => ({ set() {}, start: async () => {} }) },
    './social-provider': { useSocial: () => social },
    '@/lib/adapters': { assetUrl: value => value },
    '@/lib/i18n': i18n,
    '@/lib/route': { decodeRoute: value => decodeURIComponent(value) },
    './proposal-admin-access': { useProposalAdminAccess: () => ({ authorized }) },
    './fanpage-admin-nav': { FanpageAdminNavItem: 'fanpage-admin-nav' },
    './ui/button': { Button: 'button' },
    './spatial-map-rail': { SpatialMapRail: 'spatial-map-rail' },
  });
  function flatten(tree) { return Array.isArray(tree) ? tree.flatMap(flatten) : tree && typeof tree === 'object' ? [tree, ...flatten(tree.props?.children)] : []; }
  const nodes = flatten(component.AppShell({ children: null }));
  const navNode = nodes.find(n => n.props?.id === 'navMenu');
  if (navNode?.props?.ref) navNode.props.ref.current = navEl;
  for (const effect of effects) {
    try { effect(); } catch { /* ignore window listeners in node */ }
  }
  return { nodes, navNode, scrolled };
}

test('/proposals server route and navigation render unconditionally without a build flag', () => {
  const route = load('../src/app/proposals/page.tsx', {
    'next/navigation': { notFound() { throw new Error('NEXT_HTTP_ERROR_FALLBACK;404'); } },
    '@/components/place-proposal-form': { PlaceProposalForm: 'proposal-form' },
  });
  assert.equal(route.default().type, 'proposal-form');
  assert.equal(nav().length, 1);
  assert.equal(nav(false, '/proposals', '/proposals')[0]?.props['aria-current'], 'page');
});

test('/proposals/admin server route renders unconditionally and nav requires authenticated system ADMIN', () => {
  const route = load('../src/app/proposals/admin/page.tsx', {
    'next/navigation': { notFound() { throw new Error('NEXT_HTTP_ERROR_FALLBACK;404'); } },
    '@/components/place-proposal-admin': { PlaceProposalAdmin: 'proposal-admin' },
  });
  assert.equal(route.default().type, 'proposal-admin');
  for (const authorized of [false, true]) {
    assert.equal(nav(authorized, '/proposals/admin').length, authorized ? 1 : 0);
  }
  assert.equal(nav(true, '/proposals/admin', '/proposals/admin')[0]?.props['aria-current'], 'page');
  assert.equal(nav(true, '/proposals', '/proposals/admin')[0]?.props['aria-current'], undefined);
});

test('CI workflow and environment example do not reference obsolete NEXT_PUBLIC_PROPOSALS_FIXTURE_PREVIEW gate', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/ci-cd.yml', import.meta.url), 'utf8');
  assert.doesNotMatch(workflow, /NEXT_PUBLIC_PROPOSALS_FIXTURE_PREVIEW/);
  assert.doesNotMatch(readFileSync(new URL('../.env.example', import.meta.url), 'utf8'), /NEXT_PUBLIC_PROPOSALS_FIXTURE_PREVIEW/);
});

test('AppShell wraps desktop nav without clipping and provides mobile bottom nav', () => {
  const { nodes, navNode, scrolled } = shellNodes('/proposals/admin', true);
  const dock = nodes.find(n => String(n.props?.className ?? '').includes('pill-dock'));
  assert.ok(dock, 'renders sticky mobile top header with pill-dock hook');
  assert.match(String(navNode?.props?.className ?? ''), /\bflex-col\b/);
  assert.ok(nodes.some(n => n.props?.['data-testid'] === 'mobile-bottom-nav'), 'renders mobile bottom nav bar');
  assert.deepEqual(JSON.parse(JSON.stringify(scrolled)), [{ inline: 'nearest', block: 'nearest' }]);
});
