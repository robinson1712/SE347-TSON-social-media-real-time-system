import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';
import * as i18n from '../src/lib/i18n.ts';
import * as contract from '../src/lib/fanpage-contract.ts';
import * as placeContract from '../src/lib/place-contract.ts';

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
        if (name === './system-admin-access') return { useSystemAdminAccess: () => ({ authorized: false, loading: false, error: '', retry() {} }) };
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

const samplePage = {
  id: 'pg-1',
  name: 'Sài Gòn Roastery',
  category: 'cafe',
  description: 'Specialty coffee',
  avatarUrl: null,
  coverUrl: null,
  ownerId: 'u-owner',
  followerCount: 18,
  verified: true,
  officialPlaceId: 'place-cafe-1',
  verifiedAt: '2026-11-25T00:00:00Z',
  createdAt: '2026-11-25T00:00:00Z',
};

test('AT-31 & F03: FanpageAdminsPanel displays immutable OWNER, restricts role dropdown to ADMIN/EDITOR, and hides actions from non-owners', () => {
  const renderAdmins = (isOwner, locale = 'vi') => {
    const harness = makeStateHarness();
    const mod = loadTsx('../src/components/fanpage-admins-panel.tsx', {
      react: harness.react,
      'lucide-react': new Proxy({}, { get: (_, k) => String(k) }),
      './social-provider': { useSocial: () => ({ locale, setLocale() {} }) },
      '@/lib/i18n': i18n,
      '@/lib/fanpage-contract': contract,
      '@/lib/fanpage-api': {
        listFanpageAdmins: async () => [],
        addOrUpdateFanpageAdmin: async () => ({ id: 'a1', pageId: 'pg-1', userId: 'u2', role: 'ADMIN', addedAt: null }),
        removeFanpageAdmin: async () => {},
        transferFanpageOwner: async () => ({
          pageId: 'pg-1',
          previousOwnerId: 'u-owner',
          newOwnerId: 'u2',
          previousOwnerNewRole: 'ADMIN',
          transferredBy: 'admin-1',
          reason: null,
          transferredAt: '2026-11-26T00:00:00Z',
        }),
        searchUsers: async () => ({ content: [] }),
      },
      './system-admin-access': { useSystemAdminAccess: () => ({ authorized: false, loading: false, error: '', retry() {} }) },
      '@/components/ui/button': { Button: 'button' },
      '@/components/ui/input': { Input: 'input' },
      '@/components/ui/textarea': { Textarea: 'textarea' },
    });
    harness.reset();
    const tree = mod.FanpageAdminsPanel({ page: samplePage, isOwner });
    return { tree, nodes: flatten(tree) };
  };

  const ownerView = renderAdmins(true, 'vi');
  assert.match(textOf(ownerView.tree), /u-owner/);
  assert.match(textOf(ownerView.tree), /OWNER/);
  const roleSelect = ownerView.nodes.find(n => n.props?.['data-testid'] === 'fanpage-admin-role-select');
  assert.ok(roleSelect, 'role select exists for OWNER');
  const options = flatten(roleSelect).filter(n => n.type === 'option').map(n => n.props?.value);
  assert.deepEqual(options, ['ADMIN', 'EDITOR']);
  assert.equal(options.includes('OWNER'), false, 'OWNER must never appear in assignable options');

  const nonOwnerView = renderAdmins(false, 'vi');
  assert.match(textOf(nonOwnerView.tree), /Chỉ OWNER mới được quản lý quản trị viên; không thể tự nâng lên OWNER/);
  assert.equal(nonOwnerView.nodes.some(n => n.props?.['data-testid'] === 'fanpage-admin-role-select'), false);
});

test('Review Focus #3 & #4: FanpageDetail renders verified badge, follow toggle, 5 semantic tabs, manager-only legacy post composer', async () => {
  const createdPayloads = [];

  const renderDetail = ({ selfId, isManager = false, following = false, locale = 'vi', postDraft = 'Grand opening!' }) => {
    // State order in FanpageDetail:
    // 0: page, 1: officialPlace, 2: following, 3: isManager, 4: posts, 5: followers,
    // 6: activeTab, 7: loading, 8: error, 9: followPending,
    // 10: postContent, 11: postPrivacy, 12: postMediaUrls, 13: postPending, 14: postError
    const harness = makeStateHarness([
      samplePage,
      null,
      following,
      isManager,
      [],
      [],
      'posts',
      false,
      '',
      false,
      postDraft,
      'PUBLIC',
      [],
      false,
      '',
    ]);

    const mod = loadTsx('../src/components/fanpage-detail.tsx', {
      react: harness.react,
      'next/link': { __esModule: true, default: 'a' },
      'lucide-react': new Proxy({}, { get: (_, k) => String(k) }),
      './social-provider': { useSocial: () => ({ self: { id: selfId }, locale, setLocale() {} }) },
      '@/lib/i18n': i18n,
      '@/lib/fanpage-contract': contract,
      '@/lib/place-contract': placeContract,
      '@/lib/fanpage-api': {
        getFanpage: async () => samplePage,
        isFollowingFanpage: async () => following,
        isManagedFanpage: async () => isManager,
        followFanpage: async () => ({ id: 'f1', pageId: 'pg-1', userId: selfId, createdAt: null }),
        unfollowFanpage: async () => {},
        listFanpageFollowers: async () => ({ content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, last: true }),
        listPagePosts: async () => ({ content: [] }),
        createPagePost: async input => {
          createdPayloads.push(input);
          return { id: 'post-9', authorId: selfId, pageId: input.pageId, content: input.content, privacy: input.privacy };
        },
        uploadFanpageMedia: async () => ({ id: 'm1', url: '/api/media/m1/content/a.png' }),
        getOfficialPlace: async () => null,
      },
      './fanpage-info-panel': { FanpageInfoPanel: 'fanpage-info-panel' },
      './fanpage-promotions-panel': { FanpagePromotionsPanel: 'fanpage-promotions-panel' },
      './fanpage-verification-panel': { FanpageVerificationPanel: 'fanpage-verification-panel' },
      './fanpage-admins-panel': { FanpageAdminsPanel: 'fanpage-admins-panel' },
      './secure-media': { SecureImage: 'img' },
      '@/components/ui/button': { Button: 'button' },
      '@/components/ui/textarea': { Textarea: 'textarea' },
    });

    harness.reset();
    const tree = mod.FanpageDetail({ id: 'pg-1' });
    return { tree, nodes: flatten(tree), harness };
  };

  // Owner view
  const owner = renderDetail({ selfId: 'u-owner', isManager: false, following: false, locale: 'vi' });
  const verifiedLink = owner.nodes.find(n => n.props?.href === '/places/place-cafe-1');
  assert.ok(verifiedLink, 'Official Verified badge links to /places/place-cafe-1');
  const ownerInboxLink = owner.nodes.find(n => n.props?.['data-testid'] === 'fanpage-inbox-link');
  assert.equal(ownerInboxLink?.props?.href, '/messages?fanpage=pg-1', 'Official owner sees Fanpage inbox shortcut');
  assert.match(textOf(owner.tree), /18/);
  assert.ok(owner.nodes.some(n => n.props?.['data-testid'] === 'fanpage-owner-pill'), 'OWNER sees Page owner pill instead of self-follow button');
  assert.equal(owner.nodes.some(n => n.props?.['data-testid'] === 'fanpage-follow-toggle'), false, 'OWNER does not see self-follow button');

  // 6 semantic tabs
  assert.ok(owner.nodes.some(n => n.props?.role === 'tablist'));
  const tabs = owner.nodes.filter(n => n.props?.role === 'tab');
  assert.equal(tabs.length, 6);
  assert.equal(tabs.filter(n => n.props?.['aria-selected'] === true).length, 1);

  // Post composer visible for OWNER & submits legacy payload
  const form = owner.nodes.find(n => n.props?.['data-form'] === 'fanpage-post');
  assert.ok(form, 'OWNER sees page post composer');
  await form.props.onSubmit({ preventDefault() {} });
  assert.equal(createdPayloads.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(createdPayloads[0])), {
    pageId: 'pg-1',
    content: 'Grand opening!',
    privacy: 'PUBLIC',
    mediaUrls: [],
  });
  for (const forbidden of ['postType', 'placeId', 'visibility', 'review', 'mediaIds']) {
    assert.equal(forbidden in createdPayloads[0], false);
  }

  // Non-owner Manager (ADMIN/EDITOR) also sees post composer and Official Fanpage inbox shortcut
  const manager = renderDetail({ selfId: 'u-editor', isManager: true, following: true, locale: 'en' });
  assert.ok(manager.nodes.some(n => n.props?.['data-form'] === 'fanpage-post'), 'Manager sees post composer');
  assert.equal(manager.nodes.find(n => n.props?.['data-testid'] === 'fanpage-inbox-link')?.props?.href, '/messages?fanpage=pg-1');
  assert.match(textOf(manager.tree), /Following/);

  // Plain Viewer does NOT see post composer, Fanpage inbox shortcut, or internal management tabs
  const viewer = renderDetail({ selfId: 'u-viewer', isManager: false, following: false, locale: 'en' });
  assert.equal(viewer.nodes.some(n => n.props?.['data-form'] === 'fanpage-post'), false, 'Viewer cannot see post composer');
  assert.equal(viewer.nodes.some(n => n.props?.['data-testid'] === 'fanpage-inbox-link'), false, 'Viewer cannot see Fanpage inbox shortcut');
  const viewerTabs = viewer.nodes.filter(n => n.props?.role === 'tab');
  assert.equal(viewerTabs.length, 4, 'Viewer only sees 4 public tabs (hides Verification & Admins)');
  assert.match(textOf(viewer.tree), /Follow/);

  // Unverified / blank officialPlaceId page hides Fanpage inbox shortcut even for owner
  const unverifiedHarness = makeStateHarness([
    { ...samplePage, verified: false, officialPlaceId: '   ' },
    null, false, true, [], [], 'posts', false, '', false, '', 'PUBLIC', [], false, '',
  ]);
  const unverifiedMod = loadTsx('../src/components/fanpage-detail.tsx', {
    react: unverifiedHarness.react,
    'next/link': { __esModule: true, default: 'a' },
    'lucide-react': new Proxy({}, { get: (_, k) => String(k) }),
    './social-provider': { useSocial: () => ({ self: { id: 'u-owner' }, locale: 'vi', setLocale() {} }) },
    '@/lib/i18n': i18n,
    '@/lib/fanpage-contract': contract,
    '@/lib/place-contract': placeContract,
    '@/lib/fanpage-api': {},
    './fanpage-info-panel': { FanpageInfoPanel: 'fanpage-info-panel' },
    './fanpage-promotions-panel': { FanpagePromotionsPanel: 'fanpage-promotions-panel' },
    './fanpage-verification-panel': { FanpageVerificationPanel: 'fanpage-verification-panel' },
    './fanpage-admins-panel': { FanpageAdminsPanel: 'fanpage-admins-panel' },
    './secure-media': { SecureImage: 'img' },
    '@/components/ui/button': { Button: 'button' },
    '@/components/ui/textarea': { Textarea: 'textarea' },
  });
  unverifiedHarness.reset();
  const unverifiedNodes = flatten(unverifiedMod.FanpageDetail({ id: 'pg-1' }));
  assert.equal(unverifiedNodes.some(n => n.props?.['data-testid'] === 'fanpage-inbox-link'), false);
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

test('Finding #1: FanpageDetail does not refetch or unmount tabs on VI->EN toggle, translates errors on render, and /pages/[id] keys by decodedId', async () => {
  let locale = 'vi';
  let getFanpageCalls = 0;
  const harness = makeEffectHarness();

  const mod = loadTsx('../src/components/fanpage-detail.tsx', {
    react: harness.react,
    'next/link': { __esModule: true, default: 'a' },
    'lucide-react': new Proxy({}, { get: (_, k) => String(k) }),
    './social-provider': { useSocial: () => ({ self: { id: 'u-owner' }, locale, setLocale() {} }) },
    '@/lib/i18n': i18n,
    '@/lib/fanpage-contract': contract,
    '@/lib/place-contract': placeContract,
    '@/lib/fanpage-api': {
      getFanpage: async () => {
        getFanpageCalls++;
        return samplePage;
      },
      isFollowingFanpage: async () => false,
      isManagedFanpage: async () => true,
      followFanpage: async () => ({ id: 'f1', pageId: 'pg-1', userId: 'u-owner', createdAt: null }),
      unfollowFanpage: async () => {},
      listFanpageFollowers: async () => ({ content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, last: true }),
      listPagePosts: async () => ({ content: [] }),
      createPagePost: async () => ({ id: 'p1' }),
      uploadFanpageMedia: async () => ({ id: 'm1', url: '/api/media/m1/content/a.png' }),
      getOfficialPlace: async () => null,
    },
    './fanpage-info-panel': { FanpageInfoPanel: 'fanpage-info-panel' },
    './fanpage-promotions-panel': { FanpagePromotionsPanel: 'fanpage-promotions-panel' },
    './fanpage-verification-panel': { FanpageVerificationPanel: 'fanpage-verification-panel' },
    './fanpage-admins-panel': { FanpageAdminsPanel: 'fanpage-admins-panel' },
    './secure-media': { SecureImage: 'img' },
    '@/components/ui/button': { Button: 'button' },
    '@/components/ui/textarea': { Textarea: 'textarea' },
  });

  // Initial mount in VI
  harness.reset();
  mod.FanpageDetail({ id: 'pg-1' });
  await harness.flushEffects();
  assert.equal(getFanpageCalls, 1);

  // Switch to verification tab and render
  harness.states[6] = 'verification';
  harness.reset();
  const viTree = mod.FanpageDetail({ id: 'pg-1' });
  await harness.flushEffects();
  assert.ok(flatten(viTree).some(n => n.type === 'fanpage-verification-panel'), 'verification tab mounted');

  // Toggle locale VI -> EN: must NOT refetch, must NOT enter loading, must keep verification tab mounted
  locale = 'en';
  harness.reset();
  const enTree = mod.FanpageDetail({ id: 'pg-1' });
  await harness.flushEffects();
  assert.equal(getFanpageCalls, 1, 'locale toggle must not trigger redundant getFanpage refetch');
  assert.equal(harness.states[7], false, 'loading must remain false on locale toggle');
  assert.ok(flatten(enTree).some(n => n.type === 'fanpage-verification-panel'), 'verification tab must stay mounted');
  for (const deps of harness.capturedDeps) {
    assert.equal(deps.includes('vi') || deps.includes('en'), false, 'fetch useEffect deps must not include locale');
  }

  // Error path: toggling VI -> EN dynamically translates visible fetch error without refetching
  let errLocale = 'vi';
  let errCalls = 0;
  const errHarness = makeEffectHarness();
  const errMod = loadTsx('../src/components/fanpage-detail.tsx', {
    react: errHarness.react,
    'next/link': { __esModule: true, default: 'a' },
    'lucide-react': new Proxy({}, { get: (_, k) => String(k) }),
    './social-provider': { useSocial: () => ({ self: { id: 'u-owner' }, locale: errLocale, setLocale() {} }) },
    '@/lib/i18n': i18n,
    '@/lib/fanpage-contract': contract,
    '@/lib/place-contract': placeContract,
    '@/lib/fanpage-api': {
      getFanpage: async () => {
        errCalls++;
        throw { status: 404 };
      },
      isFollowingFanpage: async () => false,
      isManagedFanpage: async () => false,
      followFanpage: async () => ({ id: 'f1', pageId: 'pg-1', userId: 'u-owner', createdAt: null }),
      unfollowFanpage: async () => {},
      listFanpageFollowers: async () => ({ content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, last: true }),
      listPagePosts: async () => ({ content: [] }),
      createPagePost: async () => ({ id: 'p1' }),
      uploadFanpageMedia: async () => ({ id: 'm1', url: '/api/media/m1/content/a.png' }),
      getOfficialPlace: async () => null,
    },
    './fanpage-info-panel': { FanpageInfoPanel: 'fanpage-info-panel' },
    './fanpage-promotions-panel': { FanpagePromotionsPanel: 'fanpage-promotions-panel' },
    './fanpage-verification-panel': { FanpageVerificationPanel: 'fanpage-verification-panel' },
    './fanpage-admins-panel': { FanpageAdminsPanel: 'fanpage-admins-panel' },
    './secure-media': { SecureImage: 'img' },
    '@/components/ui/button': { Button: 'button' },
    '@/components/ui/textarea': { Textarea: 'textarea' },
  });

  errHarness.reset();
  errMod.FanpageDetail({ id: 'missing-id' });
  await errHarness.flushEffects();
  errHarness.reset();
  const viErrTree = errMod.FanpageDetail({ id: 'missing-id' });
  assert.match(textOf(viErrTree), /Không tìm thấy/);

  errLocale = 'en';
  errHarness.reset();
  const enErrTree = errMod.FanpageDetail({ id: 'missing-id' });
  await errHarness.flushEffects();
  assert.equal(errCalls, 1, 'error locale toggle must not refetch');
  assert.match(textOf(enErrTree), /not found/i);

  // /pages/[id]/page.tsx passes key={decodedId} to FanpageDetail
  const routeMod = loadTsx('../src/app/pages/[id]/page.tsx', {
    '@/components/fanpage-detail': { FanpageDetail: 'FanpageDetail' },
    '@/lib/route': { decodeRoute: v => decodeURIComponent(v) },
  });
  const routeEl = await routeMod.default({ params: Promise.resolve({ id: 'pg%2042' }) });
  assert.equal(routeEl.key, 'pg 42', 'FanpageDetail must be keyed by decodedId');
  assert.equal(routeEl.props.id, 'pg 42');
});

test('PR109-1 & PR109-3: FanpageDetail formats post/follower ISO timestamps via <time> and detaches draft media images', () => {
  const renderWithState = (activeTab, extra = {}) => {
    const harness = makeStateHarness([
      samplePage,
      null,
      false,
      true,
      [{ id: 'p-1', content: 'Hello', createdAt: '2026-11-25T14:30:00.000Z', mediaUrls: [] }],
      [{ id: 'f-1', pageId: 'pg-1', userId: 'u-2', createdAt: '2026-11-25T15:45:00.000Z' }],
      activeTab,
      false,
      '',
      false,
      '',
      'PUBLIC',
      extra.postMediaUrls ?? [],
      false,
      '',
    ]);
    const mod = loadTsx('../src/components/fanpage-detail.tsx', {
      react: harness.react,
      'next/link': { __esModule: true, default: 'a' },
      'lucide-react': new Proxy({}, { get: (_, k) => String(k) }),
      './social-provider': { useSocial: () => ({ self: { id: 'u-owner' }, locale: 'vi', setLocale() {} }) },
      '@/lib/i18n': i18n,
      '@/lib/fanpage-contract': contract,
      '@/lib/place-contract': placeContract,
      '@/lib/fanpage-api': {},
      './fanpage-info-panel': { FanpageInfoPanel: 'fanpage-info-panel' },
      './fanpage-promotions-panel': { FanpagePromotionsPanel: 'fanpage-promotions-panel' },
      './fanpage-verification-panel': { FanpageVerificationPanel: 'fanpage-verification-panel' },
      './fanpage-admins-panel': { FanpageAdminsPanel: 'fanpage-admins-panel' },
      './secure-media': { SecureImage: 'img' },
      '@/components/ui/button': { Button: 'button' },
      '@/components/ui/textarea': { Textarea: 'textarea' },
    });
    harness.reset();
    return { harness, nodes: flatten(mod.FanpageDetail({ id: 'pg-1' })) };
  };

  const postsView = renderWithState('posts', {
    postMediaUrls: ['/api/media/m1/content/a.png', '/api/media/m2/content/b.png'],
  });
  const postTime = postsView.nodes.find(n => n.type === 'time' && n.props?.dateTime === '2026-11-25T14:30:00.000Z');
  assert.ok(postTime, 'post timestamp rendered in <time dateTime=...>');
  assert.notEqual(textOf(postTime).trim(), '2026-11-25T14:30:00.000Z', 'raw ISO timestamp must be formatted');

  const removeFirst = postsView.nodes.find(n => n.props?.['data-testid'] === 'fanpage-post-media-remove-0');
  assert.ok(removeFirst, 'remove button exists for uploaded composer media');
  removeFirst.props.onClick();
  assert.deepEqual(Array.from(postsView.harness.states[12]), ['/api/media/m2/content/b.png']);

  const followersView = renderWithState('followers');
  const followerTime = followersView.nodes.find(n => n.type === 'time' && n.props?.dateTime === '2026-11-25T15:45:00.000Z');
  assert.ok(followerTime, 'follower timestamp rendered in <time dateTime=...>');
  assert.notEqual(textOf(followerTime).trim(), '2026-11-25T15:45:00.000Z');
});

test('SE214-43 Task 7: FanpageAdminsPanel loads live roster, gates owner-transfer on System Admin, and supports ADMIN/EDITOR self-leave without post-leave 403 refetch', async () => {
  const createHarness = ({
    selfId = 'u-viewer',
    sysAuth = false,
    roster = [
      { id: 'a0', pageId: 'pg-1', userId: 'u-owner', role: 'OWNER', addedAt: '2026-11-25T00:00:00Z' },
      { id: 'a1', pageId: 'pg-1', userId: 'u-admin', role: 'ADMIN', addedAt: '2026-11-25T01:00:00Z' },
      { id: 'a2', pageId: 'pg-1', userId: 'u-editor', role: 'EDITOR', addedAt: '2026-11-25T02:00:00Z' },
    ],
    locale = 'en',
  } = {}) => {
    const h = makeEffectHarness();
    let listCalls = 0;
    const removedCalls = [];
    const transferCalls = [];
    const updatedPages = [];
    let selfLeftCount = 0;
    let currentSysAuth = sysAuth;
    let currentLocale = locale;
    const mod = loadTsx('../src/components/fanpage-admins-panel.tsx', {
      react: h.react,
      'lucide-react': new Proxy({}, { get: (_, k) => String(k) }),
      './social-provider': { useSocial: () => ({ self: { id: selfId }, locale: currentLocale, setLocale() {} }) },
      './system-admin-access': { useSystemAdminAccess: () => ({ authorized: currentSysAuth, loading: false, error: '', retry() {} }) },
      '@/lib/i18n': i18n,
      '@/lib/fanpage-contract': contract,
      '@/lib/fanpage-api': {
        listFanpageAdmins: async () => {
          listCalls++;
          return roster;
        },
        addOrUpdateFanpageAdmin: async (_id, input) => ({
          id: 'a-new',
          pageId: 'pg-1',
          userId: input.userId,
          role: input.role,
          addedAt: '2026-11-26T00:00:00Z',
        }),
        removeFanpageAdmin: async (pageId, targetUserId) => {
          removedCalls.push({ pageId, targetUserId });
        },
        transferFanpageOwner: async (pageId, input) => {
          transferCalls.push({ pageId, input });
          return {
            pageId,
            previousOwnerId: 'u-owner',
            newOwnerId: input.newOwnerUserId,
            previousOwnerNewRole: input.demotePreviousOwnerTo ?? 'ADMIN',
            transferredBy: selfId,
            reason: input.reason ?? null,
            transferredAt: '2026-11-26T05:00:00Z',
          };
        },
        searchUsers: async () => ({
          content: [
            { id: 'u-owner', fullName: 'Current Owner' },
            { id: 'u-admin', fullName: 'Admin Two' },
          ],
        }),
      },
      '@/components/ui/button': { Button: 'button' },
      '@/components/ui/input': { Input: 'input' },
      '@/components/ui/textarea': { Textarea: 'textarea' },
    });
    const render = async props => {
      h.reset();
      const tree = mod.FanpageAdminsPanel({
        onPageUpdated: next => updatedPages.push(next),
        onSelfLeft: () => { selfLeftCount++; },
        ...props,
      });
      await h.flushEffects();
      h.reset();
      const settledTree = mod.FanpageAdminsPanel({
        onPageUpdated: next => updatedPages.push(next),
        onSelfLeft: () => { selfLeftCount++; },
        ...props,
      });
      return { tree: settledTree, nodes: flatten(settledTree) };
    };
    return {
      h,
      render,
      setSysAuth: v => { currentSysAuth = v; },
      setLocale: v => { currentLocale = v; },
      get listCalls() { return listCalls; },
      removedCalls,
      transferCalls,
      updatedPages,
      get selfLeftCount() { return selfLeftCount; },
    };
  };

  // 1. Ordinary viewer makes zero listFanpageAdmins calls and sees no owner-transfer or self-leave
  const viewer = createHarness({ selfId: 'u-viewer', sysAuth: false });
  const viewerView = await viewer.render({ page: samplePage, isOwner: false, isManager: false });
  assert.equal(viewer.listCalls, 0);
  assert.equal(viewerView.nodes.some(n => n.props?.['data-testid'] === 'fanpage-owner-transfer-card'), false);
  assert.equal(viewerView.nodes.some(n => n.props?.['data-testid'] === 'fanpage-admin-self-leave'), false);

  // 2. OWNER never sees owner-transfer card or self-leave, and fetch deps never include locale
  const owner = createHarness({ selfId: 'u-owner', sysAuth: false });
  const ownerView = await owner.render({ page: samplePage, isOwner: true, isManager: true });
  assert.equal(owner.listCalls, 1);
  assert.equal(ownerView.nodes.some(n => n.props?.['data-testid'] === 'fanpage-owner-transfer-card'), false);
  assert.equal(ownerView.nodes.some(n => n.props?.['data-testid'] === 'fanpage-admin-self-leave'), false);
  assert.ok(ownerView.nodes.some(n => n.props?.['data-testid'] === 'fanpage-admins-roster'));
  owner.setLocale('vi');
  await owner.render({ page: samplePage, isOwner: true, isManager: true });
  assert.equal(owner.listCalls, 1, 'locale switch must not refetch admins');

  // 3. ADMIN self-leave renders outside isOwner, confirms, calls onSelfLeft, and skips refetch after isManager=false
  const manager = createHarness({ selfId: 'u-admin', sysAuth: false });
  let mgrView = await manager.render({ page: samplePage, isOwner: false, isManager: true });
  assert.equal(manager.listCalls, 1);
  const leaveBtn = mgrView.nodes.find(n => n.props?.['data-testid'] === 'fanpage-admin-self-leave');
  assert.ok(leaveBtn, 'ADMIN sees self-leave outside isOwner branch');
  leaveBtn.props.onClick();
  mgrView = await manager.render({ page: samplePage, isOwner: false, isManager: true });
  const confirmLeaveBtn = mgrView.nodes.find(n => n.props?.['data-testid'] === 'fanpage-admin-self-leave-confirm');
  assert.ok(confirmLeaveBtn, 'self-leave requires confirmation');
  confirmLeaveBtn.props.onClick();
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.deepEqual(manager.removedCalls, [{ pageId: 'pg-1', targetUserId: 'u-admin' }]);
  assert.equal(manager.selfLeftCount, 1);

  const postLeaveView = await manager.render({ page: samplePage, isOwner: false, isManager: false });
  assert.equal(manager.listCalls, 1, 'must NOT refetch GET /admins after self-leave sets isManager=false');
  assert.ok(
    postLeaveView.nodes.some(n => n.props?.role === 'status' && /left this Fanpage/i.test(textOf(n))),
    'post-leave status notice must remain visible after isManager transitions to false',
  );

  // 4. System Admin transitions false -> true after mount, searches user, transfers ownership
  const sysAdmin = createHarness({ selfId: 'admin-1', sysAuth: false });
  let sysView = await sysAdmin.render({ page: samplePage, isOwner: false, isManager: false });
  assert.equal(sysAdmin.listCalls, 0);
  sysAdmin.setSysAuth(true);
  sysView = await sysAdmin.render({ page: samplePage, isOwner: false, isManager: false });
  assert.equal(sysAdmin.listCalls, 1, 'systemAdmin.authorized transition loads live roster');
  const transferCard = sysView.nodes.find(n => n.props?.['data-testid'] === 'fanpage-owner-transfer-card');
  assert.ok(transferCard, 'System Admin sees owner-transfer card outside isOwner branch');

  const demoteSelect = sysView.nodes.find(n => n.props?.['data-testid'] === 'fanpage-owner-transfer-demote');
  assert.deepEqual(
    flatten(demoteSelect).filter(n => n.type === 'option').map(n => n.props?.value),
    ['ADMIN', 'EDITOR'],
  );
  const reasonTextarea = sysView.nodes.find(n => n.props?.['data-testid'] === 'fanpage-owner-transfer-reason');
  assert.equal(reasonTextarea?.props?.maxLength, 500);

  // Search suggestion excludes current page.ownerId
  const searchInput = flatten(transferCard).find(n => n.props?.['data-testid'] === 'fanpage-owner-transfer-search-input');
  searchInput.props.onChange({ target: { value: 'Admin' } });
  sysView = await sysAdmin.render({ page: samplePage, isOwner: false, isManager: false });
  flatten(sysView.tree).find(n => n.props?.['data-testid'] === 'fanpage-owner-transfer-search-btn').props.onClick();
  await new Promise(resolve => setTimeout(resolve, 15));
  sysView = await sysAdmin.render({ page: samplePage, isOwner: false, isManager: false });
  const suggestionBtns = sysView.nodes.filter(n => String(n.props?.['data-testid'] || '').startsWith('fanpage-owner-transfer-suggestion-'));
  assert.equal(suggestionBtns.some(b => b.props['data-testid'].endsWith('u-owner')), false, 'must exclude current ownerId');
  const pickAdmin = suggestionBtns.find(b => b.props['data-testid'].endsWith('u-admin'));
  assert.ok(pickAdmin);
  pickAdmin.props.onClick();
  sysView = await sysAdmin.render({ page: samplePage, isOwner: false, isManager: false });

  sysView.nodes.find(n => n.props?.['data-testid'] === 'fanpage-owner-transfer-submit').props.onClick();
  sysView = await sysAdmin.render({ page: samplePage, isOwner: false, isManager: false });
  const confirmTransferBtn = sysView.nodes.find(n => n.props?.['data-testid'] === 'fanpage-owner-transfer-confirm');
  assert.ok(confirmTransferBtn);
  confirmTransferBtn.props.onClick();
  await new Promise(resolve => setTimeout(resolve, 15));
  sysView = await sysAdmin.render({ page: samplePage, isOwner: false, isManager: false });
  assert.equal(sysAdmin.transferCalls.length, 1);
  assert.equal(sysAdmin.transferCalls[0].input.newOwnerUserId, 'u-admin');
  assert.equal(sysAdmin.updatedPages[0]?.ownerId, 'u-admin');
  assert.equal(sysAdmin.listCalls, 2, 'refetches live roster after owner transfer');
});

test('SE214-43 Task 9: FanpageDetail wires branch review reply link and child tab callbacks while keeping useState slots intact', () => {
  const mount = ({ selfId = 'u-owner', isManager = false, activeTab = 'posts', page = samplePage } = {}) => {
    const harness = makeStateHarness([
      page, // 0: page
      null, // 1: officialPlace
      false, // 2: following
      isManager, // 3: isManager
      [], // 4: posts
      [], // 5: followers
      activeTab, // 6: activeTab
      false, // 7: loading
      '', // 8: errorCause
      false, // 9: followPending
      '', // 10: postContent
      'PUBLIC', // 11: postPrivacy
      [], // 12: postMediaUrls
      false, // 13: postPending
      '', // 14: postError
    ]);
    const mod = loadTsx('../src/components/fanpage-detail.tsx', {
      react: harness.react,
      'next/link': { __esModule: true, default: 'a' },
      'lucide-react': new Proxy({}, { get: (_, k) => String(k) }),
      './social-provider': { useSocial: () => ({ self: { id: selfId }, locale: 'en', setLocale() {} }) },
      '@/lib/i18n': i18n,
      '@/lib/fanpage-contract': contract,
      '@/lib/place-contract': placeContract,
      '@/lib/fanpage-api': {},
      './fanpage-info-panel': { FanpageInfoPanel: 'fanpage-info-panel' },
      './fanpage-promotions-panel': { FanpagePromotionsPanel: 'fanpage-promotions-panel' },
      './fanpage-verification-panel': { FanpageVerificationPanel: 'fanpage-verification-panel' },
      './fanpage-admins-panel': { FanpageAdminsPanel: 'fanpage-admins-panel' },
      './secure-media': { SecureImage: 'img' },
      '@/components/ui/button': { Button: 'button' },
      '@/components/ui/textarea': { Textarea: 'textarea' },
    });
    const render = () => {
      harness.reset();
      const tree = mod.FanpageDetail({ id: 'pg-1' });
      return { tree, nodes: flatten(tree), harness };
    };
    return { render, harness };
  };

  // 1. Verified Fanpage + OWNER or isManager renders branch review reply shortcut
  const ownerView = mount({ selfId: 'u-owner', isManager: false }).render();
  const ownerShortcut = ownerView.nodes.find(n => n.props?.['data-testid'] === 'fanpage-goto-branch-reviews');
  assert.ok(ownerShortcut, 'OWNER sees branch review reply shortcut');
  assert.equal(ownerShortcut.props.href, '/places/place-cafe-1?actingFanpageId=pg-1');

  const managerView = mount({ selfId: 'u-admin', isManager: true }).render();
  const managerShortcut = managerView.nodes.find(n => n.props?.['data-testid'] === 'fanpage-goto-branch-reviews');
  assert.ok(managerShortcut, 'Manager sees branch review reply shortcut');
  assert.equal(managerShortcut.props.href, '/places/place-cafe-1?actingFanpageId=pg-1');

  // 2. Plain viewer or unverified fanpage does NOT render shortcut
  const viewerView = mount({ selfId: 'u-viewer', isManager: false }).render();
  assert.equal(viewerView.nodes.some(n => n.props?.['data-testid'] === 'fanpage-goto-branch-reviews'), false);
  const unverifiedView = mount({
    selfId: 'u-owner',
    isManager: true,
    page: { ...samplePage, verified: false, officialPlaceId: null },
  }).render();
  assert.equal(unverifiedView.nodes.some(n => n.props?.['data-testid'] === 'fanpage-goto-branch-reviews'), false);

  // 3. info tab passes isManager; admins tab passes isManager/onPageUpdated/onSelfLeft and onSelfLeft clears isManager slot
  const infoView = mount({ selfId: 'u-admin', isManager: true, activeTab: 'info' }).render();
  const infoPanel = infoView.nodes.find(n => n.type === 'fanpage-info-panel');
  assert.equal(infoPanel?.props?.isManager, true);

  const adminsMount = mount({ selfId: 'u-admin', isManager: true, activeTab: 'admins' });
  let adminsView = adminsMount.render();
  const adminsPanel = adminsView.nodes.find(n => n.type === 'fanpage-admins-panel');
  assert.equal(adminsPanel?.props?.isManager, true);
  assert.equal(typeof adminsPanel?.props?.onPageUpdated, 'function');
  assert.equal(typeof adminsPanel?.props?.onSelfLeft, 'function');

  adminsPanel.props.onSelfLeft();
  assert.equal(adminsMount.harness.states[3], false, 'onSelfLeft updates isManager state slot to false');
  adminsMount.harness.states[6] = 'posts';
  const afterLeavePosts = adminsMount.render();
  assert.equal(afterLeavePosts.nodes.some(n => n.props?.['data-form'] === 'fanpage-post'), false, 'post composer hidden after self-leave');

  // 4. 6-tab bar includes promotions and mounts FanpagePromotionsPanel cleanly
  const tabButtons = ownerView.nodes.filter(n => n.props?.role === 'tab');
  assert.equal(tabButtons.length, 6);
  assert.ok(tabButtons.some(btn => /Promotions & Events/i.test(textOf(btn))));
  const promoView = mount({ selfId: 'u-admin', isManager: true, activeTab: 'promotions' }).render();
  const promoPanel = promoView.nodes.find(n => n.type === 'fanpage-promotions-panel');
  assert.ok(promoPanel);
  assert.equal(promoPanel.props?.isManager, true);
  assert.equal(promoPanel.props?.page?.id, 'pg-1');
});

test('#229 / A-02: failed follow keeps FanpageDetail mounted with inline alert and pageInitials generates clean initials', async () => {
  assert.equal(contract.pageInitials('Sài Gòn Roastery'), 'SG');
  assert.equal(contract.pageInitials('Vibe'), 'VI');
  assert.equal(contract.pageInitials(''), 'FP');

  const harness = makeStateHarness([
    samplePage,
    null,
    false,
    false,
    [],
    [],
    'posts',
    false,
    null,
    false,
    '',
    'PUBLIC',
    [],
    false,
    '',
  ]);
  const mod = loadTsx('../src/components/fanpage-detail.tsx', {
    react: harness.react,
    'next/link': { __esModule: true, default: 'a' },
    'lucide-react': new Proxy({}, { get: (_, k) => String(k) }),
    './social-provider': { useSocial: () => ({ self: { id: 'u-viewer' }, people: [], locale: 'en', setLocale() {} }) },
    './system-admin-access': { useSystemAdminAccess: () => ({ authorized: false, loading: false, error: '' }) },
    '@/lib/i18n': i18n,
    '@/lib/fanpage-contract': contract,
    '@/lib/place-contract': placeContract,
    '@/lib/fanpage-api': {
      followFanpage: async () => {
        throw { status: 429, message: 'Too many requests' };
      },
    },
    './fanpage-info-panel': { FanpageInfoPanel: 'fanpage-info-panel' },
    './fanpage-promotions-panel': { FanpagePromotionsPanel: 'fanpage-promotions-panel' },
    './fanpage-verification-panel': { FanpageVerificationPanel: 'fanpage-verification-panel' },
    './fanpage-admins-panel': { FanpageAdminsPanel: 'fanpage-admins-panel' },
    './secure-media': { SecureImage: 'img' },
    '@/components/ui/button': { Button: 'button' },
    '@/components/ui/textarea': { Textarea: 'textarea' },
  });

  harness.reset();
  let tree = mod.FanpageDetail({ id: 'pg-1' });
  let nodes = flatten(tree);
  const followBtn = nodes.find(n => n.type === 'button' && n.props?.role !== 'tab' && /^Follow$/i.test(textOf(n)));
  assert.ok(followBtn, 'Follow button exists');
  followBtn.props.onClick();
  await new Promise(resolve => setTimeout(resolve, 15));

  harness.reset();
  tree = mod.FanpageDetail({ id: 'pg-1' });
  nodes = flatten(tree);
  assert.ok(nodes.some(n => n.type === 'h2' && textOf(n).includes('Sài Gòn Roastery')), 'page stays mounted after follow error');
  assert.ok(nodes.some(n => n.props?.['data-testid'] === 'fanpage-follow-error' && n.props?.role === 'alert'), 'renders dedicated inline follow error alert');
});
