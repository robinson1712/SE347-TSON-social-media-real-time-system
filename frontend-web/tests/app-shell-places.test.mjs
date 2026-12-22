import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';
import * as i18n from '../src/lib/i18n.ts';
import * as placeContract from '../src/lib/place-contract.ts';
import * as placePostContract from '../src/lib/place-post-contract.ts';

const jsx = (type, props) => ({ type, props });
const flatten = tree => Array.isArray(tree) ? tree.flatMap(flatten) : tree && typeof tree === 'object' ? [tree, ...flatten(tree.props?.extra), ...flatten(tree.props?.children)] : [];

function renderShell({ pathname, session = null, ready = true, selfId = '', locale = 'vi', people = [], conversations = {}, incomingChatRequests = undefined, loading = false, error = '' }) {
  const redirects = [];
  const effects = [];
  const social = {
    self: { id: selfId, name: selfId ? 'Nguyễn Thiên Sơn' : '', avatar: 'share_avatar_circle.png' },
    people, following: [], blocked: [], requests: [], conversations, notifications: [],
    ...(incomingChatRequests !== undefined ? { incomingChatRequests } : {}),
    feedPosts: [],
    theme: 'light', setTheme() {}, locale, setLocale() {}, toast: '', shareFlight: null, clearShareFlight() {},
    storageError: '', session, ready, loading, error, logout: async () => {},
    refreshData: async () => {}, setToast() {}, toggleFollow: async () => {},
  };
  const exports = {};
  runInNewContext(
    ts.transpileModule(readFileSync(new URL('../src/components/app-shell.tsx', import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    }).outputText,
    {
      exports,
      process: { env: {} },
      require: name => {
        if (name === 'react') return {
          createContext: def => ({ Provider: 'provider', _defaultValue: def }),
          useContext: ctx => ctx?._defaultValue ?? { activePlaceId: null, setActivePlaceId() {} },
          useMemo: fn => fn(),
          useRef: v => ({ current: v }),
          useState: v => [v, () => {}],
          useEffect: cb => effects.push(cb),
        };
        if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'fragment' };
        if (name === 'next/navigation') return { usePathname: () => pathname, useRouter: () => ({ replace: to => redirects.push(to) }) };
        if (name === 'next/link') return { default: 'a' };
        if (name === 'motion/react') return { motion: { div: 'div' }, useAnimationControls: () => ({ set() {}, start: async () => {} }) };
        if (name === './social-provider') return { useSocial: () => social };
        if (name === '@/lib/i18n') return i18n;
        if (name === '@/lib/adapters') return { assetUrl: v => v };
        if (name === '@/lib/route') return { decodeRoute: v => decodeURIComponent(v) };
        if (name === './proposal-admin-access') return { useProposalAdminAccess: () => ({ authorized: false }) };
        if (name === './ui/button') return { Button: 'button' };
        if (name === './ui/skeleton') return { AppShellSkeleton: 'app-shell-skeleton' };
        if (name === './spatial-map-rail') return { SpatialMapRail: 'spatial-map-rail' };
        return new Proxy({}, { get: (_, key) => key });
      },
    },
  );
  const tree = exports.AppShell({ children: jsx('section', { 'data-testid': 'place-child' }) });
  for (const effect of effects) {
    try { effect(); } catch { /* ignore window listeners in node */ }
  }
  return { exports, nodes: flatten(tree), redirects };
}

test('isPublicPlacePath allows /places and single-segment /places/:id routes', () => {
  const { exports } = renderShell({ pathname: '/places/place-1' });
  assert.equal(exports.isPublicPlacePath('/places'), true);
  assert.equal(exports.isPublicPlacePath('/places/'), true);
  assert.equal(exports.isPublicPlacePath('/places/place-1'), true);
  assert.equal(exports.isPublicPlacePath('/places/place%201'), true);
  assert.equal(exports.isPublicPlacePath('/places/%20%20'), false);
  assert.equal(exports.isPublicPlacePath('/places/place-1/extra'), false);
  assert.equal(exports.isPublicPlacePath('/profile/user-2'), false);
});

test('Guest on /places and /places/place-1 renders place content with /places logo link, /login CTA, accessible h1, word-wrap main, and zero redirect', () => {
  for (const pathname of ['/places', '/places/place-1']) {
    const { nodes, redirects } = renderShell({ pathname, session: null, ready: true });
    assert.deepEqual(redirects, []);
    assert.ok(nodes.some(n => n.props?.['data-testid'] === 'place-child'));
    assert.ok(nodes.some(n => n.props?.['data-testid'] === 'guest-brand-link' && n.props?.href === '/places'));
    assert.ok(nodes.some(n => n.props?.href === '/login'));
    const main = nodes.find(n => n.type === 'main');
    assert.ok(main);
    assert.match(String(main.props?.className ?? ''), /\bbreak-words\b/);
    assert.match(String(main.props?.className ?? ''), /\[overflow-wrap:anywhere\]/);
    const h1 = nodes.find(n => n.type === 'h1');
    assert.equal(h1?.props?.children, 'Địa điểm');
  }
});

test('Guest on nested /places/a/b or /profile/user-2 still redirects to /login', () => {
  for (const pathname of ['/places/a/b', '/profile/user-2']) {
    const { nodes, redirects } = renderShell({ pathname, session: null, ready: true });
    assert.deepEqual(redirects, ['/login']);
    assert.equal(nodes.some(n => n.props?.['data-testid'] === 'place-child'), false);
  }
});

test('Guest /places/place-1 switches h1 to Place when locale is en and exposes locale toggle', () => {
  const { nodes } = renderShell({ pathname: '/places/place-1', session: null, ready: true, locale: 'en' });
  const h1 = nodes.find(n => n.type === 'h1');
  assert.equal(h1?.props?.children, 'Place');
  assert.ok(nodes.some(n => n.props?.['data-testid'] === 'locale-toggle'));
});

test('Authenticated AppShell renders Floating Pill Dock, #navMenu, messages share target, omits redundant sidebar locale toggle, and no stacked name spans', () => {
  const { nodes, exports } = renderShell({
    pathname: '/',
    session: { accountId: 'u1', accessToken: 'tok' },
    ready: true,
    selfId: 'u1',
    people: [{ id: 'u2', name: 'Lê Hoàng Minh Thư', avatar: 'b.png', bio: '', location: '' }],
  });
  assert.equal(typeof exports.useSpatialFocus, 'function');
  assert.ok(nodes.some(n => n.props?.id === 'navMenu'), 'keeps #navMenu');
  assert.ok(nodes.some(n => n.props?.['data-share-target'] === 'messages'), 'keeps messages share flight target');
  assert.equal(nodes.some(n => n.props?.['data-testid'] === 'locale-toggle'), false, 'language switch lives in /settings rather than duplicating in sidebar');
  assert.ok(nodes.some(n => n.type === 'spatial-map-rail'), 'mounts SpatialMapRail on feed route');
  assert.equal(nodes.some(n => typeof n.props?.className === 'string' && n.props.className.includes('name-line')), false);
});

test('SE214-36: authenticated AppShell on /places highlights /places nav, renders localized h1, omits back link and Composer, and defaults /places/place-1 backHref to /places', () => {
  const hubVi = renderShell({
    pathname: '/places',
    session: { accountId: 'u1', accessToken: 'tok' },
    ready: true,
    selfId: 'u1',
    locale: 'vi',
  });
  const placesNav = hubVi.nodes.find(n => n.props?.href === '/places' && String(n.props?.className ?? '').includes('nav-item'));
  assert.ok(placesNav, '#navMenu contains /places nav link');
  assert.equal(placesNav.props['aria-current'], 'page');
  assert.equal(hubVi.nodes.find(n => n.type === 'h1')?.props?.children, 'Địa điểm');
  assert.equal(hubVi.nodes.some(n => n.props?.['data-testid'] === 'detail-back-link'), false);
  assert.equal(hubVi.nodes.some(n => n.type === 'Composer'), false);

  const hubEn = renderShell({
    pathname: '/places',
    session: { accountId: 'u1', accessToken: 'tok' },
    ready: true,
    selfId: 'u1',
    locale: 'en',
  });
  assert.equal(hubEn.nodes.find(n => n.type === 'h1')?.props?.children, 'Places');

  const detail = renderShell({
    pathname: '/places/place-1',
    session: { accountId: 'u1', accessToken: 'tok' },
    ready: true,
    selfId: 'u1',
  });
  const backLink = detail.nodes.find(n => n.props?.['data-testid'] === 'detail-back-link');
  assert.equal(backLink?.props?.href, '/places');
  const placesNavOnDetail = detail.nodes.find(n => n.props?.href === '/places' && String(n.props?.className ?? '').includes('nav-item'));
  assert.equal(placesNavOnDetail?.props?.['aria-current'], 'page');
});

test('SE214-36: SpatialMapRail exposes /places discovery CTA link in vi and en', () => {
  for (const [locale, expected] of [['vi', 'Khám phá địa điểm'], ['en', 'Explore places']]) {
    const social = {
      self: { id: 'u1', name: 'Sơn', avatar: 'a.png' },
      feedPosts: [],
      placesById: {},
      people: [],
      following: [],
      blocked: [],
      locale,
      setLocale() {},
      openComposerForPlace() {},
      toggleFollow: async () => {},
      setToast() {},
    };
    const exports = {};
    runInNewContext(
      ts.transpileModule(readFileSync(new URL('../src/components/spatial-map-rail.tsx', import.meta.url), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
      }).outputText,
      {
        exports,
        require: name => {
          if (name === 'react') return { useState: v => [v, () => {}], useRef: v => ({ current: v }) };
          if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'fragment' };
          if (name === 'next/link') return { default: 'a' };
          if (name === './social-provider') return { useSocial: () => social };
          if (name === '@/lib/i18n') return i18n;
          if (name === '@/lib/place-contract') return placeContract;
          if (name === '@/lib/place-post-contract') return placePostContract;
          if (name === '@/lib/adapters') return { assetUrl: v => v };
          if (name === './ui/button') return { Button: 'button' };
          return new Proxy({}, { get: (_, key) => key });
        },
      },
    );
    const nodes = flatten(exports.SpatialMapRail());
    const exploreLink = nodes.find(n => n.props?.['data-testid'] === 'spatial-explore-places-link');
    assert.equal(exploreLink?.props?.href, '/places');
    assert.ok(JSON.stringify(exploreLink).includes(expected));
  }
});

test('SE214-45: #messagesBadge sums unread messages and incomingChatRequests count when > 0', () => {
  const withRequests = renderShell({
    pathname: '/',
    session: { accountId: 'u1', accessToken: 'tok' },
    ready: true,
    selfId: 'u1',
    conversations: { u2: { unread: 2, messages: [] } },
    incomingChatRequests: [{ id: 'cr-1', status: 'PENDING' }],
  });
  const badge = withRequests.nodes.find(n => n.props?.id === 'messagesBadge');
  assert.ok(badge, '#messagesBadge rendered when unread + incomingChatRequests > 0');
  assert.equal(badge.props.children, 3);

  const onlyRequest = renderShell({
    pathname: '/',
    session: { accountId: 'u1', accessToken: 'tok' },
    ready: true,
    selfId: 'u1',
    conversations: {},
    incomingChatRequests: [{ id: 'cr-1', status: 'PENDING' }],
  });
  const reqOnlyBadge = onlyRequest.nodes.find(n => n.props?.id === 'messagesBadge');
  assert.equal(reqOnlyBadge?.props?.children, 1);
});

test('F1 & F6: AppShell suppresses global partial-boot error banner on /pages, shows Retry loading feedback on /, and renders concentric w-full h-full avatar', () => {
  const onPages = renderShell({
    pathname: '/pages',
    session: { accountId: 'u1', accessToken: 'tok' },
    ready: true,
    selfId: 'u1',
    error: 'Có 3 mục chưa tải được. Bấm thử lại để cập nhật.',
  });
  assert.equal(
    onPages.nodes.some(n => n.props?.['data-testid'] === 'shell-boot-error-banner'),
    false,
    'global boot error banner is hidden on /pages',
  );
  for (const route of ['/assistant', '/places', '/proposals']) {
    const onSubRoute = renderShell({
      pathname: route,
      session: { accountId: 'u1', accessToken: 'tok' },
      ready: true,
      selfId: 'u1',
      error: 'Có 1 mục chưa tải được. Bấm thử lại để cập nhật.',
    });
    assert.equal(
      onSubRoute.nodes.some(n => n.props?.['data-testid'] === 'shell-boot-error-banner'),
      false,
      `global boot error banner is hidden on ${route}`,
    );
  }

  const onFeedRetrying = renderShell({
    pathname: '/',
    session: { accountId: 'u1', accessToken: 'tok' },
    ready: true,
    selfId: 'u1',
    loading: true,
    error: 'Có 1 mục chưa tải được.',
  });
  const retryBtn = onFeedRetrying.nodes.find(n => n.props?.['data-testid'] === 'shell-retry-btn');
  assert.ok(retryBtn, 'renders Retry button on / when boot error exists');
  assert.equal(retryBtn.props.disabled, true);
  assert.equal(retryBtn.props['aria-busy'], true);
  assert.ok(JSON.stringify(retryBtn).includes('Thử lại'));
  assert.equal(JSON.stringify(retryBtn).includes('Đang thử lại'), false, 'omits noisy Retrying copy');

  const onProfileHydrating = renderShell({
    pathname: '/',
    session: { accountId: 'u1', accessToken: 'tok' },
    ready: true,
    selfId: '',
    loading: true,
    error: '',
  });
  assert.ok(
    onProfileHydrating.nodes.some(n => n.type === 'app-shell-skeleton'),
    'renders full AppShellSkeleton while refreshing/hydrating self profile',
  );

  const onProfileBootError = renderShell({
    pathname: '/',
    session: { accountId: 'u1', accessToken: 'tok' },
    ready: true,
    selfId: '',
    loading: false,
    error: 'Không thể kết nối máy chủ.',
  });
  assert.equal(
    onProfileBootError.nodes.some(n => n.type === 'app-shell-skeleton'),
    false,
    'never traps user on AppShellSkeleton when /api/users/me fails with error',
  );
  assert.ok(
    onProfileBootError.nodes.some(n => n.props?.['data-testid'] === 'shell-retry-btn'),
    'renders accessible Retry button when boot profile fails',
  );

  const avatarTrigger = onFeedRetrying.nodes.find(n => n.props?.['data-testid'] === 'account-menu-trigger');
  const avatarImg = flatten(avatarTrigger).find(n => n.type === 'img');
  assert.ok(avatarImg, 'renders header trigger avatar img');
  assert.match(String(avatarImg.props.className), /\bw-full\b/);
  assert.match(String(avatarImg.props.className), /\bh-full\b/);
  assert.equal(avatarImg.props.width, undefined, 'no hardcoded 36px mismatch inside concentric ring');
});

test('C-17 / A-03 / A-12 / #228: guest unknown route renders 404 without /login redirect, global nav includes places/assistant, and opaque mobile nav', () => {
  const unknownGuest = renderShell({ pathname: '/does-not-exist', session: null, ready: true, locale: 'vi' });
  assert.deepEqual(unknownGuest.redirects, [], 'guest on unknown route must not redirect to /login');
  assert.ok(unknownGuest.nodes.some(n => n.props?.['data-testid'] === 'place-child'), 'guest unknown route renders child 404 page directly');

  const unknownAuth = renderShell({
    pathname: '/does-not-exist',
    session: { accountId: 'u1', accessToken: 'tok' },
    ready: true,
    selfId: 'u1',
    locale: 'vi',
  });
  assert.equal(unknownAuth.nodes.find(n => n.type === 'h1')?.props?.children, 'Không tìm thấy trang');

  const auth = renderShell({
    pathname: '/',
    session: { accountId: 'u1', accessToken: 'tok' },
    ready: true,
    selfId: 'u1',
  });
  for (const href of ['/places', '/assistant']) {
    assert.ok(
      auth.nodes.some(n => n.props?.href === href && String(n.props?.className ?? '').includes('nav-item')),
      `#navMenu includes ${href}`,
    );
  }
  const mobileNav = auth.nodes.find(n => n.props?.['data-testid'] === 'mobile-bottom-nav');
  assert.ok(mobileNav, 'mobile bottom nav present');
  assert.equal(mobileNav.props?.style?.backgroundColor, 'var(--surface-solid)', 'mobile nav uses opaque surface');
});

test('#267: desktop left rail keeps #navMenu links and adds profile and create actions outside it', () => {
  const { nodes } = renderShell({
    pathname: '/places',
    session: { accountId: 'u1', accessToken: 'tok' },
    ready: true,
    selfId: 'u1',
  });
  const navMenu = flatten(nodes.find(n => n.props?.id === 'navMenu'));
  const links = navMenu.filter(n => String(n.props?.className ?? '').includes('nav-item'));
  assert.deepEqual(links.map(n => n.props.href), ['/', '/places', '/assistant', '/friends', '/pages', '/proposals']);
  assert.deepEqual(links.map(n => n.props['data-tab']), ['feed', 'places', 'assistant', 'friends', 'pages', 'proposals']);
  const footer = flatten(nodes.find(n => n.props?.['data-testid'] === 'left-rail-footer'));
  assert.ok(footer.some(n => n.props?.href === '/profile'));
  const create = footer.find(n => n.props?.className === 'left-rail-create');
  assert.equal(typeof create?.props?.onClick, 'function');
  assert.ok(JSON.stringify(create).includes('Đăng bài'));
});
