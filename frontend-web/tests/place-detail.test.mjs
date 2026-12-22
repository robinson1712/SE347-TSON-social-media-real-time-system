import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test as nodeTest } from 'node:test';
import ts from 'typescript';
import * as i18n from '../src/lib/i18n.ts';
import * as placeContract from '../src/lib/place-contract.ts';
import * as placeFilterContract from '../src/lib/place-filter-contract.ts';
import * as placePostContract from '../src/lib/place-post-contract.ts';
import * as savedContract from '../src/lib/saved-contract.ts';
import * as fanpageContract from '../src/lib/fanpage-contract.ts';
import * as uiError from '../src/lib/ui-error.ts';

const test = (name, run) => nodeTest(name, { timeout: 1500 }, run);
const jsx = (type, props) => ({ type, props });
const flatten = tree => Array.isArray(tree) ? tree.flatMap(flatten) : tree && typeof tree === 'object' ? [tree, ...flatten(tree.props?.children)] : [];
const tick = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

function mountPlaceDetail({
  responder,
  fanpageResponder,
  session = null,
  locale = 'vi',
  placeRevisions: initialPlaceRevisions = {},
}) {
  const slots = [], pendingEffects = [], calls = [], requests = [], fanpageCalls = [], listeners = new Set(), opened = [];
  let cursor = 0, version = 1, placeRevisions = { ...initialPlaceRevisions };
  const hooks = {
    useRef: v => (slots[cursor++] ??= { current: v }),
    useState: v => {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof v === 'function' ? v() : v;
      return [slots[i], next => { slots[i] = typeof next === 'function' ? next(slots[i]) : next; }];
    },
    useSyncExternalStore: (subscribe, getSnapshot) => {
      const i = cursor++;
      if (!(i in slots)) {
        slots[i] = { unsub: subscribe(() => {}) };
      }
      return getSnapshot();
    },
    useEffect: (cb, deps) => {
      const i = cursor++, prev = slots[i];
      if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) {
        slots[i] = { deps, cleanup: prev?.cleanup };
        pendingEffects.push(() => { slots[i].cleanup?.(); slots[i].cleanup = cb(); });
      }
    },
  };
  class ApiError extends Error { constructor(m, status) { super(m); this.status = status; } }
  class SessionChangedError extends Error {}
  const api = {
    getVersion: () => version,
    getSession: () => session,
    subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    request: async (path, options) => {
      calls.push(path);
      requests.push({ path, options });
      return responder(path, options);
    },
  };
  const exports = {};
  runInNewContext(
    ts.transpileModule(readFileSync(new URL('../src/components/place-detail.tsx', import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    }).outputText,
    {
      exports,
      process: { env: {} },
      require: name => {
        if (name === 'react') return hooks;
        if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'fragment' };
        if (name === 'next/link') return { default: 'a' };
        if (name === '@/lib/api-client') return { api, ApiError, SessionChangedError };
        if (name === './social-provider' || name === '@/components/social-provider') return { useSocial: () => ({ session, locale, placeRevisions, setLocale() {}, openComposerForPlace: place => opened.push(place) }) };
        if (name === '@/lib/i18n') return i18n;
        if (name === './place-map' || name === '@/components/place-map') return { PlaceMap: 'PlaceMap' };
        if (name === './place-attributes-summary' || name === '@/components/place-attributes-summary') return { PlaceAttributesSummary: 'PlaceAttributesSummary' };
        if (name === './secure-media' || name === '@/components/secure-media') return { SecureImage: 'SecureImage', SecureVideo: 'SecureVideo' };
        if (name === './review-community-rating' || name === '@/components/review-community-rating') return { ReviewCommunityRating: 'ReviewCommunityRating' };
        if (name === './place-official-fanpage' || name === '@/components/place-official-fanpage') return { PlaceOfficialFanpageSection: 'PlaceOfficialFanpageSection' };
        if (name === './place-official-promotions' || name === '@/components/place-official-promotions') return { PlaceOfficialPromotionsSection: 'PlaceOfficialPromotionsSection' };
        if (name === './fanpage-review-replies' || name === '@/components/fanpage-review-replies') {
          return {
            FanpageRepliesList: 'FanpageRepliesList',
            FanpageReplyComposer: 'FanpageReplyComposer',
            mergeFanpageReply: (existing, incoming) => {
              const idx = existing.findIndex(r => r.id === incoming.id);
              return idx >= 0 ? existing.map((r, i) => (i === idx ? incoming : r)) : [...existing, incoming];
            },
          };
        }
        if (name === '@/lib/fanpage-api') {
          return {
            getPlaceFanpageProfile: async (placeId, options) => {
              fanpageCalls.push(['getPlaceFanpageProfile', placeId, options]);
              return fanpageResponder ? fanpageResponder('getPlaceFanpageProfile', placeId, options) : null;
            },
            isManagedFanpage: async pageId => {
              fanpageCalls.push(['isManagedFanpage', pageId]);
              return fanpageResponder ? fanpageResponder('isManagedFanpage', pageId) : false;
            },
          };
        }
        if (name === '@/lib/fanpage-contract') return fanpageContract;
        if (name === '@/components/ui/button' || name === './ui/button') return { Button: 'button' };
        if (name === '@/components/ui/skeleton' || name === './ui/skeleton') {
          return {
            Skeleton: 'Skeleton',
            PlaceDetailSkeleton: 'PlaceDetailSkeleton',
            PostCardSkeleton: 'PostCardSkeleton',
          };
        }
        if (name === '@/lib/ui-error') return uiError;
        if (name === '@/lib/place-contract') return placeContract;
        if (name === '@/lib/place-filter-contract') return placeFilterContract;
        if (name === '@/lib/place-post-contract') return placePostContract;
        if (name === '@/lib/saved-contract' || name.includes('saved-contract')) return savedContract;
        return new Proxy({}, { get: (_, k) => k });
      },
    },
  );
  return {
    calls, requests, fanpageCalls, opened, ApiError,
    get subscriberCount() { return listeners.size; },
    bumpVersion: () => { version++; listeners.forEach(fn => fn()); },
    bumpPlaceRevision: placeId => { placeRevisions = { ...placeRevisions, [placeId]: (placeRevisions[placeId] ?? 0) + 1 }; },
    setSession: next => { session = next; },
    render(id, initialActingFanpageId) {
      cursor = 0;
      const tree = exports.PlaceDetail({ id, initialActingFanpageId });
      for (const run of pendingEffects.splice(0)) run();
      return flatten(tree);
    },
  };
}

const PLACE_A = {
  id: 'place/a b', name: 'Cà phê Góc Sân', primaryCategoryId: 'cafe', secondaryCategoryIds: [],
  businessStatus: 'ACTIVE', recordStatus: 'ACTIVE',
  location: { address: '227 Nguyễn Văn Cừ', latitude: 10.7735, longitude: 106.659 },
};

test('renders Place details, exact AT-43 directions href, SE214 rating, and read-only ANONYMOUS_READ_ONLY without leaking author/actions', async () => {
  const m = mountPlaceDetail({
    responder: async path => {
      if (path === '/api/places/place%2Fa%20b') return PLACE_A;
      if (path === '/api/places/place%2Fa%20b/rating') return { placeId: PLACE_A.id, rating: 4.5, nReview: 2, summaryVersion: 1 };
      if (path.startsWith('/api/places/place%2Fa%20b/posts')) {
        return {
          content: [{
            postId: 'rev-anon', postType: 'REVIEW', visibility: 'FRIENDS', placeId: PLACE_A.id,
            accessMode: 'ANONYMOUS_READ_ONLY', author: null, authorDisplay: 'Người dùng ẩn danh',
            content: 'Review bạn bè ẩn danh', publishStatus: 'PUBLISHED',
            permissions: { canViewAuthor: false, canReact: false, canComment: false, canRate: false },
          }],
          page: 0, size: 20, totalElements: 1, totalPages: 1, last: true,
        };
      }
      throw new m.ApiError('Not found', 404);
    },
  });
  m.render(PLACE_A.id);
  await tick();
  const nodes = m.render(PLACE_A.id);
  const text = JSON.stringify(nodes);
  assert.ok(text.includes('Cà phê Góc Sân'));
  assert.ok(text.includes('227 Nguyễn Văn Cừ'));
  assert.ok(text.includes('4.5'));
  assert.ok(text.includes('Người dùng ẩn danh'));
  assert.ok(text.includes('Review bạn bè ẩn danh'));
  const dirLink = nodes.find(n => n.type === 'a' && n.props?.href?.startsWith('https://www.google.com/maps/dir/'));
  assert.equal(dirLink?.props.href, 'https://www.google.com/maps/dir/?api=1&destination=10.7735%2C106.659');
  assert.equal(dirLink?.props.target, '_blank');
  assert.equal(dirLink?.props.rel, 'noopener noreferrer');
  assert.equal(nodes.some(n => n.props?.href?.startsWith('/profile/')), false);
});

test('degrades cleanly when /rating and /posts return 404 (BE #38/#41 not merged yet) without hiding Place info or Directions', async () => {
  const m = mountPlaceDetail({
    responder: async path => {
      if (path === '/api/places/place-1') return { ...PLACE_A, id: 'place-1' };
      throw new m.ApiError('Not found', 404);
    },
  });
  m.render('place-1');
  await tick();
  const nodes = m.render('place-1');
  const text = JSON.stringify(nodes);
  assert.ok(text.includes('Cà phê Góc Sân'));
  assert.ok(text.includes('227 Nguyễn Văn Cừ'));
  assert.equal(nodes.some(n => n.props?.role === 'alert'), false);
});

test('Review Focus #3: stale Place A response resolving after switching to Place B never overwrites Place B', async () => {
  let resolveA;
  const m = mountPlaceDetail({
    responder: async path => {
      if (path === '/api/places/place-a') return new Promise(r => { resolveA = r; });
      if (path === '/api/places/place-b') return { ...PLACE_A, id: 'place-b', name: 'Quán B Mới' };
      throw new m.ApiError('Not found', 404);
    },
  });
  m.render('place-a');
  m.render('place-b');
  await tick();
  resolveA({ ...PLACE_A, id: 'place-a', name: 'Quán A Cũ' });
  await tick();
  const text = JSON.stringify(m.render('place-b'));
  assert.ok(text.includes('Quán B Mới'));
  assert.equal(text.includes('Quán A Cũ'), false);
});

test('silent JWT token rotation preserves loaded PlaceDetail without re-fetching or flashing loading state', async () => {
  const m = mountPlaceDetail({
    session: { accountId: 'user-1', email: 'son@example.test', accessToken: 'tok-1', refreshToken: 'ref-1' },
    responder: async path => {
      if (path === '/api/places/place-1') return { ...PLACE_A, id: 'place-1' };
      if (path === '/api/places/place-1/rating') return { placeId: 'place-1', rating: 4.5, nReview: 2, summaryVersion: 1 };
      if (path.startsWith('/api/places/place-1/posts')) return { content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, last: true };
      throw new m.ApiError('Not found', 404);
    },
  });
  m.render('place-1');
  await tick();
  const before = m.render('place-1');
  assert.ok(JSON.stringify(before).includes('Cà phê Góc Sân'));
  const callsBefore = m.calls.length;

  // Simulate ApiClient.refresh(): new accessToken, same accountId, unchanged api.getVersion()
  m.setSession({ accountId: 'user-1', email: 'son@example.test', accessToken: 'tok-2', refreshToken: 'ref-1' });
  const after = m.render('place-1');
  assert.ok(JSON.stringify(after).includes('Cà phê Góc Sân'));
  assert.equal(JSON.stringify(after).includes('Đang tải thông tin địa điểm'), false);
  assert.equal(m.calls.length, callsBefore);
});

test('Review Focus #3: mid-flight session epoch change (bumpVersion) and stale /rating or /posts never overwrite current Place', async () => {
  let resolvePlaceA, resolveRatingA, resolvePostsA;
  const m = mountPlaceDetail({
    responder: async path => {
      if (path === '/api/places/place-a') return new Promise(r => { resolvePlaceA = r; });
      if (path === '/api/places/place-a/rating') return new Promise(r => { resolveRatingA = r; });
      if (path.startsWith('/api/places/place-a/posts')) return new Promise(r => { resolvePostsA = r; });
      if (path === '/api/places/place-b') return { ...PLACE_A, id: 'place-b', name: 'Quán B' };
      if (path === '/api/places/place-b/rating') return { placeId: 'place-b', rating: 3.5, nReview: 1, summaryVersion: 1 };
      if (path.startsWith('/api/places/place-b/posts')) return { content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, last: true };
      throw new m.ApiError('Not found', 404);
    },
  });
  m.render('place-a');
  m.bumpVersion();
  resolvePlaceA({ ...PLACE_A, id: 'place-a', name: 'Stale Epoch A' });
  await tick();
  assert.equal(JSON.stringify(m.render('place-a')).includes('Stale Epoch A'), false);

  m.render('place-b');
  await tick();
  resolveRatingA({ placeId: 'place-a', rating: 5, nReview: 99, summaryVersion: 1 });
  resolvePostsA({
    content: [{
      postId: 'stale-post', postType: 'REVIEW', visibility: 'FRIENDS', placeId: 'place-a',
      accessMode: 'ANONYMOUS_READ_ONLY', author: null, authorDisplay: 'Người dùng ẩn danh',
      content: 'Stale review A', publishStatus: 'PUBLISHED',
      permissions: { canViewAuthor: false, canReact: false, canComment: false, canRate: false },
    }],
    page: 0, size: 20, totalElements: 1, totalPages: 1, last: true,
  });
  await tick();
  const text = JSON.stringify(m.render('place-b'));
  assert.ok(text.includes('Quán B'));
  assert.ok(text.includes('3.5'));
  assert.equal(text.includes('Stale review A'), false);
  assert.equal(text.includes('99 đánh giá'), false);
});

test('Review Focus #1 & #5: rejects mismatched place id/placeId and leaky ANONYMOUS_READ_ONLY posts', async () => {
  const mMismatch = mountPlaceDetail({
    responder: async path => {
      if (path === '/api/places/place-1') return { ...PLACE_A, id: 'wrong-id' };
      throw new mMismatch.ApiError('Not found', 404);
    },
  });
  mMismatch.render('place-1');
  await tick();
  const mismatchNodes = mMismatch.render('place-1');
  assert.ok(mismatchNodes.some(n => n.props?.role === 'alert'));
  assert.equal(JSON.stringify(mismatchNodes).includes('Cà phê Góc Sân'), false);

  const mLeaky = mountPlaceDetail({
    responder: async path => {
      if (path === '/api/places/place-1') return { ...PLACE_A, id: 'place-1' };
      if (path === '/api/places/place-1/rating') return { placeId: 'wrong-id', rating: 5, nReview: 1, summaryVersion: 1 };
      if (path.startsWith('/api/places/place-1/posts')) {
        return {
          content: [{
            postId: 'leaky-1', postType: 'REVIEW', visibility: 'FRIENDS', placeId: 'place-1',
            accessMode: 'ANONYMOUS_READ_ONLY', author: { id: 'u-secret' }, authorDisplay: 'Người dùng ẩn danh',
            content: 'Should be rejected', publishStatus: 'PUBLISHED',
            permissions: { canViewAuthor: false, canReact: false, canComment: false, canRate: false },
          }],
          page: 0, size: 20, totalElements: 1, totalPages: 1, last: true,
        };
      }
      throw new mLeaky.ApiError('Not found', 404);
    },
  });
  mLeaky.render('place-1');
  await tick();
  const leakyNodes = mLeaky.render('place-1');
  const leakyText = JSON.stringify(leakyNodes);
  assert.ok(leakyText.includes('Cà phê Góc Sân'));
  assert.equal(leakyText.includes('u-secret'), false);
  assert.equal(leakyText.includes('Should be rejected'), false);
  assert.ok(leakyNodes.filter(n => n.props?.role === 'alert').length >= 2);
});

test('FULL cards render /profile/, /post/, and SecureImage for authenticated users while Guests strip /api/media/, links, and dangerous media URLs', async () => {
  const fullPost = {
    postId: 'p-1', postType: 'REVIEW', visibility: 'PUBLIC', placeId: 'place-1',
    accessMode: 'FULL', author: { id: 'user-2', displayName: 'Bạn Kiểm Thử' },
    content: 'Ảnh đẹp', publishedAt: '2026-11-22T10:00:00Z',
    mediaUrls: [
      '/api/media/m1/content/a.png',
      'https://cdn.example.test/public.jpg',
      'javascript:alert(1)',
      'data:image/svg+xml,<svg onload=alert(1)>',
    ],
    publishStatus: 'PUBLISHED',
    permissions: { canViewAuthor: true, canReact: true, canComment: true, canRate: true },
    review: { authorScore: 5 },
  };
  const makeResponder = apiErr => async path => {
    if (path === '/api/places/place-1') return { ...PLACE_A, id: 'place-1' };
    if (path === '/api/places/place-1/rating') return { placeId: 'place-1', rating: 5, nReview: 1, summaryVersion: 1 };
    if (path.startsWith('/api/places/place-1/posts')) return { content: [fullPost], page: 0, size: 20, totalElements: 1, totalPages: 1, last: true };
    throw new apiErr('Not found', 404);
  };

  const auth = mountPlaceDetail({
    session: { accountId: 'user-1', email: 'son@example.test', accessToken: 'tok-1', refreshToken: 'ref-1' },
    responder: async path => makeResponder(auth.ApiError)(path),
  });
  auth.render('place-1');
  await tick();
  const authNodes = auth.render('place-1');
  assert.ok(authNodes.some(n => n.props?.href === '/profile/user-2'));
  assert.ok(authNodes.some(n => n.props?.href === '/post/p-1'));
  assert.ok(authNodes.some(n => n.type === 'SecureImage' && n.props?.src === '/api/media/m1/content/a.png'));
  assert.ok(authNodes.some(n => n.type === 'img' && n.props?.src === 'https://cdn.example.test/public.jpg'));
  assert.equal(authNodes.some(n => String(n.props?.src ?? '').startsWith('javascript:')), false);
  assert.equal(authNodes.some(n => String(n.props?.src ?? '').startsWith('data:')), false);
  assert.equal(JSON.stringify(authNodes).includes('javascript:alert(1)'), false);
  assert.equal(JSON.stringify(authNodes).includes('data:image/svg+xml'), false);

  const guest = mountPlaceDetail({
    session: null,
    responder: async path => makeResponder(guest.ApiError)(path),
  });
  guest.render('place-1');
  await tick();
  const guestNodes = guest.render('place-1');
  assert.equal(guestNodes.some(n => n.props?.href?.startsWith('/profile/')), false);
  assert.equal(guestNodes.some(n => n.props?.href?.startsWith('/post/')), false);
  assert.equal(guestNodes.some(n => n.type === 'SecureImage'), false);
  assert.ok(guestNodes.some(n => n.type === 'img' && n.props?.src === 'https://cdn.example.test/public.jpg'));
  assert.equal(guestNodes.some(n => String(n.props?.src ?? '').startsWith('javascript:')), false);
  assert.equal(guestNodes.some(n => String(n.props?.src ?? '').startsWith('data:')), false);
  assert.equal(JSON.stringify(guestNodes).includes('javascript:alert(1)'), false);
  assert.equal(JSON.stringify(guestNodes).includes('data:image/svg+xml'), false);
});

test('Guest passes anonymous: true on all three calls and handles 401 on /rating and /posts before /places resolves without deadlocking', async () => {
  let resolvePlace;
  const m = mountPlaceDetail({
    session: null,
    responder: async (path, options) => {
      if (path === '/api/places/place-1') {
        return new Promise(r => { resolvePlace = r; });
      }
      if (!options?.anonymous) {
        // Mirror ApiClient.request: non-anonymous 401 bumps epoch via setSession(null)
        m.bumpVersion();
      }
      throw new m.ApiError('Unauthorized', 401);
    },
  });
  m.render('place-1');
  assert.equal(m.subscriberCount, 1);
  assert.equal(m.requests.length, 3);
  for (const req of m.requests) {
    assert.equal(req.options?.anonymous, true, `expected anonymous: true for ${req.path}`);
  }
  // Let /rating and /posts reject with 401 BEFORE /api/places/place-1 resolves
  await tick();
  resolvePlace({ ...PLACE_A, id: 'place-1' });
  await tick();
  const nodes = m.render('place-1');
  const text = JSON.stringify(nodes);
  assert.ok(text.includes('Cà phê Góc Sân'));
  assert.ok(text.includes('Chưa có dữ liệu điểm đánh giá'));
  assert.ok(text.includes('Chưa có bài viết nào tại địa điểm này.'));
  assert.equal(text.includes('Đang tải thông tin địa điểm'), false);
  assert.equal(nodes.some(n => n.props?.role === 'alert'), false);

  // Authenticated 401 on /rating and /posts stays as error (not unavailable) and passes anonymous: false
  const auth = mountPlaceDetail({
    session: { accountId: 'user-1', email: 'son@example.test', accessToken: 'tok-1', refreshToken: 'ref-1' },
    responder: async path => {
      if (path === '/api/places/place-1') return { ...PLACE_A, id: 'place-1' };
      throw new auth.ApiError('Unauthorized', 401);
    },
  });
  auth.render('place-1');
  assert.equal(auth.requests.length, 3);
  for (const req of auth.requests) {
    assert.equal(req.options?.anonymous, false, `expected anonymous: false for ${req.path}`);
  }
  await tick();
  const authNodes = auth.render('place-1');
  assert.equal(authNodes.filter(n => n.props?.role === 'alert').length, 2);
});

test('clicking page-level retry recovers primary Place as well as previously errored /rating and /posts', async () => {
  let failAll = true;
  const m = mountPlaceDetail({
    session: { accountId: 'user-1', email: 'son@example.test', accessToken: 'tok-1', refreshToken: 'ref-1' },
    responder: async path => {
      if (failAll) throw new m.ApiError('Service unavailable', 503);
      if (path === '/api/places/place-1') return { ...PLACE_A, id: 'place-1' };
      if (path === '/api/places/place-1/rating') return { placeId: 'place-1', rating: 4.8, nReview: 5, summaryVersion: 2 };
      if (path.startsWith('/api/places/place-1/posts')) {
        return {
          content: [{
            postId: 'p-recovered', postType: 'SHARE', visibility: 'PUBLIC', placeId: 'place-1',
            accessMode: 'FULL', author: { id: 'u-1', displayName: 'An' },
            content: 'Đã tải lại thành công', publishStatus: 'PUBLISHED',
            permissions: { canViewAuthor: true, canReact: true, canComment: true, canRate: false },
          }],
          page: 0, size: 20, totalElements: 1, totalPages: 1, last: true,
        };
      }
      throw new m.ApiError('Not found', 404);
    },
  });

  m.render('place-1');
  await tick();
  const errNodes = m.render('place-1');
  const retryBtn = errNodes.find(n => n.type === 'button' && n.props?.children === 'Thử tải lại');
  assert.ok(retryBtn);

  failAll = false;
  retryBtn.props.onClick();
  m.render('place-1');
  await tick();
  const recovered = m.render('place-1');
  const text = JSON.stringify(recovered);
  assert.ok(text.includes('Cà phê Góc Sân'));
  assert.ok(text.includes('4.8 / 5 (5 đánh giá)'));
  assert.ok(text.includes('Đã tải lại thành công'));
  assert.equal(recovered.some(n => n.props?.role === 'alert'), false);
});

test('FULL post with canViewAuthor: false renders Người dùng ẩn danh without /profile/ link even when authenticated', async () => {
  const restrictedPost = {
    postId: 'p-hidden-author', postType: 'REVIEW', visibility: 'PUBLIC', placeId: 'place-1',
    accessMode: 'FULL', author: { id: 'secret-user', displayName: 'Tên Bị Ẩn' },
    content: 'Nội dung công khai', publishedAt: '2026-11-22T10:00:00Z',
    mediaUrls: ['https://cdn.example.test/photo.jpg'],
    publishStatus: 'PUBLISHED',
    permissions: { canViewAuthor: false, canReact: true, canComment: true, canRate: true },
    review: { authorScore: 4 },
  };
  const m = mountPlaceDetail({
    session: { accountId: 'user-1', email: 'son@example.test', accessToken: 'tok-1', refreshToken: 'ref-1' },
    responder: async path => {
      if (path === '/api/places/place-1') return { ...PLACE_A, id: 'place-1' };
      if (path === '/api/places/place-1/rating') return { placeId: 'place-1', rating: 4, nReview: 1, summaryVersion: 1 };
      if (path.startsWith('/api/places/place-1/posts')) return { content: [restrictedPost], page: 0, size: 20, totalElements: 1, totalPages: 1, last: true };
      throw new m.ApiError('Not found', 404);
    },
  });
  m.render('place-1');
  await tick();
  const nodes = m.render('place-1');
  const text = JSON.stringify(nodes);
  assert.ok(text.includes('Người dùng ẩn danh'));
  assert.equal(text.includes('Tên Bị Ẩn'), false);
  assert.equal(text.includes('secret-user'), false);
  assert.equal(nodes.some(n => n.props?.href?.startsWith('/profile/')), false);
});

test('PlaceDetail switches UI labels to English when locale is en', async () => {
  const m = mountPlaceDetail({
    locale: 'en',
    responder: async path => {
      if (path === '/api/places/place%2Fa%20b') return PLACE_A;
      if (path === '/api/places/place%2Fa%20b/rating') return { placeId: PLACE_A.id, rating: 4.5, nReview: 2, summaryVersion: 1 };
      if (path.startsWith('/api/places/place%2Fa%20b/posts')) {
        return { content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, last: true };
      }
      throw new m.ApiError('Not found', 404);
    },
  });
  m.render(PLACE_A.id);
  await tick();
  const nodes = m.render(PLACE_A.id);
  const text = JSON.stringify(nodes);
  assert.ok(text.includes('Google Maps directions') || text.includes('Directions'), 'en directions copy');
  assert.ok(text.includes('Community reviews'), 'en reviews heading');
});

test('SE214-51: TEMPORARILY_CLOSED Place shows closure banner, share-only CTA, localized status, mounts ReviewCommunityRating only on FULL REVIEW, and refreshes rating on onRated', async () => {
  let ratingCalls = 0;
  const fullReview = {
    postId: 'rev-full', postType: 'REVIEW', visibility: 'PUBLIC', placeId: 'place-temp',
    accessMode: 'FULL', author: { id: 'user-2', displayName: 'Reviewer' },
    content: 'Review công khai', publishedAt: '2026-11-22T10:00:00Z',
    publishStatus: 'PUBLISHED',
    permissions: { canViewAuthor: true, canReact: true, canComment: true, canRate: true },
    review: { authorScore: 4 },
  };
  const anonReview = {
    postId: 'rev-anon', postType: 'REVIEW', visibility: 'FRIENDS', placeId: 'place-temp',
    accessMode: 'ANONYMOUS_READ_ONLY', author: null, authorDisplay: 'Người dùng ẩn danh',
    content: 'Review bạn bè', publishStatus: 'PUBLISHED',
    permissions: { canViewAuthor: false, canReact: false, canComment: false, canRate: false },
  };
  const m = mountPlaceDetail({
    locale: 'en',
    session: { accountId: 'user-1', email: 'son@example.test', accessToken: 'tok', refreshToken: 'ref' },
    responder: async path => {
      if (path === '/api/places/place-temp') return { ...PLACE_A, id: 'place-temp', businessStatus: 'TEMPORARILY_CLOSED' };
      if (path === '/api/places/place-temp/rating') {
        ratingCalls++;
        return { placeId: 'place-temp', rating: ratingCalls === 1 ? 4.0 : 4.5, nReview: 1, summaryVersion: ratingCalls };
      }
      if (path.startsWith('/api/places/place-temp/posts')) {
        return { content: [fullReview, anonReview], page: 0, size: 20, totalElements: 2, totalPages: 1, last: true };
      }
      throw new m.ApiError('Not found', 404);
    },
  });
  m.render('place-temp');
  await tick();
  const nodes = m.render('place-temp');
  const banner = nodes.find(n => n.props?.['data-testid'] === 'place-closure-banner');
  assert.ok(banner, 'TEMPORARILY_CLOSED renders place-closure-banner');
  assert.equal(banner.props.role, 'status');
  assert.equal(banner.props['data-closure-status'], 'TEMPORARILY_CLOSED');
  assert.ok(JSON.stringify(nodes).includes('Temporarily closed'), 'localized English businessStatusLabel');
  const writeBtn = nodes.find(n => n.props?.id === 'placeWritePostBtn');
  assert.ok(writeBtn, '#placeWritePostBtn remains visible for TEMPORARILY_CLOSED');
  assert.match(String(writeBtn.props.children), /Share a moment/i);

  const ratings = nodes.filter(n => n.type === 'ReviewCommunityRating');
  assert.equal(ratings.length, 1, 'ReviewCommunityRating mounts ONLY on FULL REVIEW, never ANONYMOUS_READ_ONLY');
  assert.equal(ratings[0].props.reviewId, 'rev-full');
  assert.equal(ratings[0].props.placeClosed, false);
  assert.equal(ratings[0].props.own, false);
  assert.equal(ratings[0].props.canRate, true);

  ratings[0].props.onRated();
  m.render('place-temp');
  await tick();
  const afterRate = m.render('place-temp');
  assert.equal(ratingCalls, 2, 'onRated increments ratingReload and re-fetches /rating');
  assert.ok(JSON.stringify(afterRate).includes('4.5'));
});

test('SE214-51: PERMANENTLY_CLOSED and RELOCATED Places show archive banner, hide #placeWritePostBtn, keep history, and lock ReviewCommunityRating', async () => {
  for (const status of ['PERMANENTLY_CLOSED', 'RELOCATED']) {
    const fullReview = {
      postId: 'rev-arch', postType: 'REVIEW', visibility: 'PUBLIC', placeId: 'place-closed',
      accessMode: 'FULL', author: { id: 'user-2', displayName: 'Reviewer' },
      content: 'Lịch sử bài viết cũ', publishedAt: '2026-11-22T10:00:00Z',
      publishStatus: 'PUBLISHED',
      permissions: { canViewAuthor: true, canReact: false, canComment: false, canRate: false },
      review: { authorScore: 5 },
    };
    const m = mountPlaceDetail({
      session: { accountId: 'user-1', email: 'son@example.test', accessToken: 'tok', refreshToken: 'ref' },
      responder: async path => {
        if (path === '/api/places/place-closed') return { ...PLACE_A, id: 'place-closed', businessStatus: status };
        if (path === '/api/places/place-closed/rating') return { placeId: 'place-closed', rating: 5.0, nReview: 1, summaryVersion: 1 };
        if (path.startsWith('/api/places/place-closed/posts')) {
          return { content: [fullReview], page: 0, size: 20, totalElements: 1, totalPages: 1, last: true };
        }
        throw new m.ApiError('Not found', 404);
      },
    });
    m.render('place-closed');
    await tick();
    const nodes = m.render('place-closed');
    const banner = nodes.find(n => n.props?.['data-testid'] === 'place-closure-banner');
    assert.ok(banner, `${status} renders place-closure-banner`);
    assert.equal(banner.props.role, 'status');
    assert.equal(banner.props['data-closure-status'], status);
    assert.equal(nodes.find(n => n.props?.id === 'placeWritePostBtn'), undefined, `${status} hides #placeWritePostBtn`);
    assert.ok(JSON.stringify(nodes).includes('Lịch sử bài viết cũ'), 'historical post remains visible');
    const ratingWidget = nodes.find(n => n.type === 'ReviewCommunityRating');
    assert.equal(ratingWidget?.props?.placeClosed, true, `${status} passes placeClosed: true`);
  }
});

test('SE214-34: mounts PlaceAttributesSummary with placeId/authenticated/locale/revision and re-fetches /rating and /posts when placeRevisions[id] increments', async () => {
  let ratingCalls = 0;
  let postsCalls = 0;
  const active = mountPlaceDetail({
    locale: 'en',
    session: { accountId: 'user-1', email: 'son@example.test', accessToken: 'tok', refreshToken: 'ref' },
    responder: async path => {
      if (path === '/api/places/place-attr') return { ...PLACE_A, id: 'place-attr' };
      if (path === '/api/places/place-attr/rating') {
        ratingCalls++;
        return { placeId: 'place-attr', rating: ratingCalls === 1 ? 4.0 : 4.5, nReview: ratingCalls, summaryVersion: ratingCalls };
      }
      if (path.startsWith('/api/places/place-attr/posts')) {
        postsCalls++;
        return { content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, last: true };
      }
      throw new active.ApiError('Not found', 404);
    },
  });

  active.render('place-attr');
  await tick();
  const initialNodes = active.render('place-attr');
  const attrWidget = initialNodes.find(n => n.type === 'PlaceAttributesSummary');
  assert.ok(attrWidget, 'PlaceAttributesSummary mounts inside PlaceDetail');
  assert.equal(attrWidget.props.placeId, 'place-attr');
  assert.equal(attrWidget.props.authenticated, true);
  assert.equal(attrWidget.props.locale, 'en');
  assert.equal(attrWidget.props.revision, 0);
  assert.equal(ratingCalls, 1);
  assert.equal(postsCalls, 1);

  active.bumpPlaceRevision('place-attr');
  active.render('place-attr');
  await tick();
  const refreshedNodes = active.render('place-attr');
  const refreshedWidget = refreshedNodes.find(n => n.type === 'PlaceAttributesSummary');
  assert.equal(refreshedWidget?.props?.revision, 1);
  assert.equal(ratingCalls, 2);
  assert.equal(postsCalls, 2);
  assert.ok(JSON.stringify(refreshedNodes).includes('4.5 / 5'));

  const closed = mountPlaceDetail({
    session: null,
    responder: async path => {
      if (path === '/api/places/place-arch') return { ...PLACE_A, id: 'place-arch', businessStatus: 'PERMANENTLY_CLOSED' };
      throw new closed.ApiError('Not found', 404);
    },
  });
  closed.render('place-arch');
  await tick();
  const closedAttr = closed.render('place-arch').find(n => n.type === 'PlaceAttributesSummary');
  assert.ok(closedAttr, 'AT-49: historical Pros/Cons remain mounted on PERMANENTLY_CLOSED archive pages');
  assert.equal(closedAttr.props.authenticated, false);
});

test('SE214-43 Task 14: PlaceDetail mounts official fanpage profile, gates Fanpage mode AC3 guardrails, handles initialActingFanpageId, and merges replies', async () => {
  const sampleFanpageProfile = {
    fanpageId: 'pg-1',
    fanpageName: 'Góc Sân Official',
    placeId: 'place-fp',
    officialVerified: true,
    dataSource: 'FANPAGE_SELF_DECLARED',
    openingHours: { mon: '08:00 - 22:00' },
    galleryImages: [],
    menuImages: [],
    catalogImages: [],
    menuItems: [],
    catalogItems: [],
    amenities: [{ id: 'wifi', name: 'Wi-Fi' }],
    amenityIds: ['wifi'],
    updatedAt: '2026-11-28T07:00:00.000Z',
  };

  const replyObj = {
    id: 'rep-1',
    reviewId: 'rev-public',
    placeId: 'place-fp',
    fanpageId: 'pg-1',
    fanpageName: 'Góc Sân Official',
    official: true,
    content: 'Existing reply',
    createdAt: '2026-11-28T08:00:00.000Z',
    updatedAt: '2026-11-28T08:00:00.000Z',
  };

  const makePosts = fanpageMode => ({
    content: [
      {
        postId: 'rev-public',
        postType: 'REVIEW',
        visibility: 'PUBLIC',
        placeId: 'place-fp',
        publishStatus: 'PUBLISHED',
        publishedAt: '2026-11-28T07:30:00.000Z',
        accessMode: 'FULL',
        author: { id: 'owner-1', displayName: 'Manager Self' },
        content: 'Great coffee',
        review: { authorScore: 5 },
        fanpageReplies: [replyObj],
        permissions: { canViewAuthor: true, canReact: true, canComment: true, canRate: !fanpageMode, canFanpageReply: fanpageMode },
      },
      {
        postId: 'rev-anon',
        postType: 'REVIEW',
        visibility: 'FRIENDS',
        placeId: 'place-fp',
        publishStatus: 'PUBLISHED',
        accessMode: 'ANONYMOUS_READ_ONLY',
        author: null,
        authorDisplay: 'Người dùng ẩn danh',
        content: 'Anon review',
        fanpageReplies: [{ ...replyObj, id: 'rep-anon-1', reviewId: 'rev-anon' }],
        permissions: { canViewAuthor: false, canReact: false, canComment: false, canRate: false, canFanpageReply: false },
      },
      {
        postId: 'share-friends',
        postType: 'SHARE',
        visibility: 'FRIENDS',
        placeId: 'place-fp',
        publishStatus: 'PUBLISHED',
        publishedAt: '2026-11-28T07:45:00.000Z',
        accessMode: 'FULL',
        author: { id: 'friend-9', displayName: 'Friend' },
        content: 'Friends share',
        permissions: { canViewAuthor: true, canReact: true, canComment: true, canRate: false, canFanpageReply: false },
      },
    ],
    page: 0,
    size: 20,
    totalElements: 3,
    totalPages: 1,
    last: true,
  });

  // 1. Authorized manager auto-enters via initialActingFanpageId='pg-1', enforces AC3 guardrails, merges reply, and switches back cleanly without snapping back
  const m = mountPlaceDetail({
    locale: 'en',
    session: { accountId: 'owner-1', email: 'owner@example.test', accessToken: 'tok', refreshToken: 'ref' },
    fanpageResponder: async (fn) => {
      if (fn === 'getPlaceFanpageProfile') return sampleFanpageProfile;
      if (fn === 'isManagedFanpage') return true;
      return null;
    },
    responder: async path => {
      if (path === '/api/places/place-fp') return { ...PLACE_A, id: 'place-fp' };
      if (path === '/api/places/place-fp/rating') return { placeId: 'place-fp', rating: 4.5, nReview: 2, summaryVersion: 1 };
      if (path.includes('/posts')) return makePosts(path.includes('actingFanpageId=pg-1'));
      throw new m.ApiError('Not found', 404);
    },
  });

  m.render('place-fp', 'pg-1');
  await tick();
  m.render('place-fp', 'pg-1');
  await tick();
  const fpNodes = m.render('place-fp', 'pg-1');

  assert.ok(fpNodes.find(n => n.type === 'PlaceOfficialFanpageSection'), 'Mounts PlaceOfficialFanpageSection');
  const officialPill = fpNodes.find(n => n.props?.['data-testid'] === 'place-official-fanpage-pill');
  assert.ok(officialPill, 'Header renders place-official-fanpage-pill when officialVerified is true');
  assert.equal(officialPill.props.href, '/pages/pg-1');
  assert.ok(JSON.stringify(officialPill).includes('Góc Sân Official'));
  assert.ok(fpNodes.find(n => n.props?.['data-testid'] === 'place-fanpage-mode-banner'), 'Auto-enters Fanpage mode when initialActingFanpageId matches verified managed fanpage');
  assert.equal(fpNodes.find(n => n.props?.id === 'placeWritePostBtn'), undefined, 'AC3: hides #placeWritePostBtn in Fanpage mode');
  assert.equal(fpNodes.filter(n => n.props?.['data-testid'] === 'place-post-save-btn').length, 0, 'AC3: hides Save buttons in Fanpage mode');
  assert.equal(fpNodes.some(n => n.props?.href === '/post/share-friends'), false, 'AC3: hides /post/[id] link on non-own FRIENDS post in Fanpage mode');
  assert.ok(fpNodes.some(n => n.props?.href === '/post/rev-public'), 'Keeps /post/[id] link on PUBLIC review');

  const ratingWidget = fpNodes.find(n => n.type === 'ReviewCommunityRating');
  assert.equal(ratingWidget?.props?.actingFanpageId, 'pg-1');
  assert.equal(ratingWidget?.props?.canRate, false);
  assert.ok(ratingWidget?.props?.fanpageModeHint);

  assert.equal(fpNodes.filter(n => n.type === 'FanpageRepliesList').length, 2, 'Renders FanpageRepliesList on both FULL and ANONYMOUS_READ_ONLY reviews');
  const composers = fpNodes.filter(n => n.type === 'FanpageReplyComposer');
  assert.equal(composers.length, 1, 'Mounts FanpageReplyComposer only when canFanpageReply === true');

  // Merge created reply optimistically
  composers[0].props.onReplyCreated({
    ...replyObj,
    id: 'rep-2',
    content: 'Second official reply',
  });
  const afterReplyNodes = m.render('place-fp', 'pg-1');
  const firstRepliesList = afterReplyNodes.find(n => n.type === 'FanpageRepliesList');
  assert.equal(firstRepliesList?.props?.replies?.length, 2, 'onReplyCreated merges reply immediately');

  // Switch back to Personal mode: stays Personal and does not snap back on re-render
  const switchPersonalBtn = afterReplyNodes.find(n => n.props?.['data-testid'] === 'place-identity-switch-to-personal');
  assert.ok(switchPersonalBtn);
  switchPersonalBtn.props.onClick();
  await tick();
  const personalNodes = m.render('place-fp', 'pg-1');
  assert.equal(personalNodes.find(n => n.props?.['data-testid'] === 'place-fanpage-mode-banner'), undefined, 'Switched back to Personal mode without snapping back');
  assert.ok(personalNodes.find(n => n.props?.id === 'placeWritePostBtn'), 'Restores #placeWritePostBtn in Personal mode');
  assert.ok(personalNodes.find(n => n.props?.['data-testid'] === 'place-identity-switcher'), 'Personal mode wraps switcher in place-identity-switcher');
  assert.ok(personalNodes.find(n => n.props?.['data-testid'] === 'place-identity-switch-to-fanpage'), 'Personal mode shows Switch to Fanpage button');

  // 2. Guest with initialActingFanpageId never passes query param and shows guest hint
  const guest = mountPlaceDetail({
    locale: 'en',
    session: null,
    fanpageResponder: async fn => (fn === 'getPlaceFanpageProfile' ? sampleFanpageProfile : false),
    responder: async path => {
      if (path === '/api/places/place-fp') return { ...PLACE_A, id: 'place-fp' };
      if (path === '/api/places/place-fp/rating') return { placeId: 'place-fp', rating: null, nReview: 0, summaryVersion: 1 };
      if (path.startsWith('/api/places/place-fp/posts')) return makePosts(false);
      throw new guest.ApiError('Not found', 404);
    },
  });
  guest.render('place-fp', 'pg-1');
  await tick();
  const guestNodes = guest.render('place-fp', 'pg-1');
  assert.equal(guest.calls.some(p => p.includes('actingFanpageId')), false, 'Guest never attaches actingFanpageId');
  assert.ok(JSON.stringify(guestNodes).includes(i18n.translate('en', 'place.fanpageModeGuestHint')));

  // 3. Unauthorized initialActingFanpageId probes once, shows error alert, and stays in Personal mode
  const unauth = mountPlaceDetail({
    locale: 'en',
    session: { accountId: 'stranger-1', email: 's@example.test', accessToken: 'tok', refreshToken: 'ref' },
    fanpageResponder: async fn => (fn === 'getPlaceFanpageProfile' ? sampleFanpageProfile : false),
    responder: async path => {
      if (path === '/api/places/place-fp') return { ...PLACE_A, id: 'place-fp' };
      if (path === '/api/places/place-fp/rating') return { placeId: 'place-fp', rating: null, nReview: 0, summaryVersion: 1 };
      if (path.includes('actingFanpageId=pg-other')) throw new unauth.ApiError('Forbidden', 403);
      if (path.startsWith('/api/places/place-fp/posts')) return makePosts(false);
      throw new unauth.ApiError('Not found', 404);
    },
  });
  unauth.render('place-fp', 'pg-other');
  await tick();
  unauth.render('place-fp', 'pg-other');
  await tick();
  const unauthNodes = unauth.render('place-fp', 'pg-other');
  assert.equal(unauth.calls.filter(p => p.includes('actingFanpageId=pg-other')).length, 1, 'Fires one-shot unauthorized probe');
  const errNode = unauthNodes.find(n => n.props?.['data-testid'] === 'place-fanpage-mode-error');
  assert.ok(errNode, 'Shows place-fanpage-mode-error alert');
});

test('Stage 6 Blocking #1: ?actingFanpageId= probe auto-enters on 200 OK, retries after mid-flight abort, and ignores non-403/400 errors', async () => {
  const sampleFanpageProfile = {
    fanpageId: 'pg-1',
    fanpageName: 'Góc Sân Official',
    placeId: 'place-fp',
    officialVerified: true,
    dataSource: 'FANPAGE_SELF_DECLARED',
    openingHours: {},
    galleryImages: [],
    menuImages: [],
    catalogImages: [],
    menuItems: [],
    catalogItems: [],
    amenities: [],
    amenityIds: [],
    updatedAt: null,
  };
  const makePosts = fanpageMode => ({
    content: [{
      postId: 'rev-1',
      postType: 'REVIEW',
      visibility: 'PUBLIC',
      placeId: 'place-fp',
      publishStatus: 'PUBLISHED',
      publishedAt: '2026-11-28T07:30:00.000Z',
      accessMode: 'FULL',
      author: { id: 'user-2', displayName: 'Reviewer' },
      content: 'Nice spot',
      review: { authorScore: 5 },
      permissions: { canViewAuthor: true, canReact: true, canComment: true, canRate: !fanpageMode, canFanpageReply: fanpageMode },
    }],
    page: 0,
    size: 20,
    totalElements: 1,
    totalPages: 1,
    last: true,
  });

  // 1. Probe resolves 200 OK even when isManagedFanpage returned false -> auto-enters Fanpage mode without unauthorized alert
  const probeOk = mountPlaceDetail({
    locale: 'en',
    session: { accountId: 'owner-1', email: 'o@example.test', accessToken: 'tok', refreshToken: 'ref' },
    fanpageResponder: async fn => (fn === 'getPlaceFanpageProfile' ? sampleFanpageProfile : false),
    responder: async path => {
      if (path === '/api/places/place-fp') return { ...PLACE_A, id: 'place-fp' };
      if (path === '/api/places/place-fp/rating') return { placeId: 'place-fp', rating: 5, nReview: 1, summaryVersion: 1 };
      if (path.includes('/posts')) return makePosts(path.includes('actingFanpageId=pg-1'));
      throw new probeOk.ApiError('Not found', 404);
    },
  });
  probeOk.render('place-fp', 'pg-1');
  await tick();
  probeOk.render('place-fp', 'pg-1');
  await tick();
  const okNodes = probeOk.render('place-fp', 'pg-1');
  assert.ok(okNodes.find(n => n.props?.['data-testid'] === 'place-fanpage-mode-banner'), 'Probe 200 OK auto-activates Fanpage mode');
  assert.equal(okNodes.find(n => n.props?.['data-testid'] === 'place-fanpage-mode-error'), undefined, 'Probe 200 OK clears/avoids unauthorized banner');
  assert.equal(okNodes.filter(n => n.type === 'FanpageReplyComposer').length, 1, 'Fanpage reply composer active after probe 200 OK');

  // 2. Mid-flight abort on primaryReload does NOT lock out re-probe on retry
  let failPrimary = true;
  let probeAttempt = 0;
  let rejectFirstProbe;
  const abortedProbe = mountPlaceDetail({
    locale: 'en',
    session: { accountId: 'stranger-1', email: 's@example.test', accessToken: 'tok', refreshToken: 'ref' },
    fanpageResponder: async fn => (fn === 'getPlaceFanpageProfile' ? sampleFanpageProfile : false),
    responder: async (path, options) => {
      if (path === '/api/places/place-fp') {
        if (failPrimary) throw new abortedProbe.ApiError('Transient failure', 503);
        return { ...PLACE_A, id: 'place-fp' };
      }
      if (path === '/api/places/place-fp/rating') return { placeId: 'place-fp', rating: 5, nReview: 1, summaryVersion: 1 };
      if (path.includes('actingFanpageId=pg-other')) {
        probeAttempt++;
        if (probeAttempt === 1) {
          options?.signal?.addEventListener?.('abort', () => {
            rejectFirstProbe?.(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
          });
          return new Promise((_, reject) => { rejectFirstProbe = reject; });
        }
        throw new abortedProbe.ApiError('Forbidden', 403);
      }
      if (path.startsWith('/api/places/place-fp/posts')) return makePosts(false);
      throw new abortedProbe.ApiError('Not found', 404);
    },
  });
  abortedProbe.render('place-fp', 'pg-other');
  await tick();
  const retryNodes = abortedProbe.render('place-fp', 'pg-other');
  const retryBtn = retryNodes.find(n => n.type === 'button' && n.props?.children === 'Retry');
  assert.ok(retryBtn, 'Primary Retry button rendered');
  failPrimary = false;
  retryBtn.props.onClick();
  abortedProbe.render('place-fp', 'pg-other');
  await tick();
  abortedProbe.render('place-fp', 'pg-other');
  await tick();
  const retriedNodes = abortedProbe.render('place-fp', 'pg-other');
  assert.equal(probeAttempt, 2, 'Aborted probe does not lock out subsequent effect re-probe');
  assert.ok(retriedNodes.find(n => n.props?.['data-testid'] === 'place-fanpage-mode-error'), 'Second settled 403 probe renders unauthorized banner');

  // 3. Non-403/400 error (e.g., 500) does NOT render unauthorized alert
  const serverErr = mountPlaceDetail({
    locale: 'en',
    session: { accountId: 'stranger-1', email: 's@example.test', accessToken: 'tok', refreshToken: 'ref' },
    fanpageResponder: async fn => (fn === 'getPlaceFanpageProfile' ? sampleFanpageProfile : false),
    responder: async path => {
      if (path === '/api/places/place-fp') return { ...PLACE_A, id: 'place-fp' };
      if (path === '/api/places/place-fp/rating') return { placeId: 'place-fp', rating: 5, nReview: 1, summaryVersion: 1 };
      if (path.includes('actingFanpageId=pg-other')) throw new serverErr.ApiError('Internal server error', 500);
      if (path.startsWith('/api/places/place-fp/posts')) return makePosts(false);
      throw new serverErr.ApiError('Not found', 404);
    },
  });
  serverErr.render('place-fp', 'pg-other');
  await tick();
  serverErr.render('place-fp', 'pg-other');
  await tick();
  const serverErrNodes = serverErr.render('place-fp', 'pg-other');
  assert.equal(serverErrNodes.find(n => n.props?.['data-testid'] === 'place-fanpage-mode-error'), undefined, '500 probe error does NOT show unauthorized banner');
});

test('SE214-43 Task 15: /places/[id]/page.tsx forwards decoded id key and first non-blank actingFanpageId searchParam', async () => {
  const exports = {};
  const routeJsx = (type, props, key) => ({ type, props, key });
  runInNewContext(
    ts.transpileModule(readFileSync(new URL('../src/app/places/[id]/page.tsx', import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    }).outputText,
    {
      exports,
      Promise,
      require: name => {
        if (name === 'react/jsx-runtime') return { jsx: routeJsx, jsxs: routeJsx, Fragment: 'fragment' };
        if (name === '@/lib/route') return { decodeRoute: v => decodeURIComponent(v) };
        if (name === '@/components/place-detail') return { PlaceDetail: 'PlaceDetail' };
        return {};
      },
    },
  );

  const singleEl = await exports.default({
    params: Promise.resolve({ id: 'place%2042' }),
    searchParams: Promise.resolve({ actingFanpageId: '  pg-99  ' }),
  });
  assert.equal(singleEl.key, 'place 42');
  assert.equal(singleEl.props.id, 'place 42');
  assert.equal(singleEl.props.initialActingFanpageId, 'pg-99');

  const arrayEl = await exports.default({
    params: Promise.resolve({ id: 'place-1' }),
    searchParams: Promise.resolve({ actingFanpageId: ['', '  ', 'pg-arr', 'pg-second'] }),
  });
  assert.equal(arrayEl.props.initialActingFanpageId, 'pg-arr');

  const plainEl = await exports.default({
    params: Promise.resolve({ id: 'place-2' }),
  });
  assert.equal(plainEl.key, 'place-2');
  assert.equal(plainEl.props.initialActingFanpageId, undefined);
});

test('SE214-43 AC3: PlaceDetail forces canRate=false in Fanpage mode even when backend permissions.canRate is true', async () => {
  const m = mountPlaceDetail({
    locale: 'en',
    session: { accountId: 'owner-1', email: 'owner@example.test', accessToken: 'tok', refreshToken: 'ref' },
    fanpageResponder: async fn => {
      if (fn === 'getPlaceFanpageProfile') {
        return {
          fanpageId: 'pg-1',
          fanpageName: 'Góc Sân Official',
          placeId: 'place-fp',
          officialVerified: true,
          dataSource: 'FANPAGE_SELF_DECLARED',
          openingHours: {},
          galleryImages: [],
          menuImages: [],
          catalogImages: [],
          menuItems: [],
          catalogItems: [],
          amenities: [],
          amenityIds: [],
          updatedAt: '2026-11-28T07:00:00.000Z',
        };
      }
      if (fn === 'isManagedFanpage') return true;
      return null;
    },
    responder: async path => {
      if (path === '/api/places/place-fp') return { ...PLACE_A, id: 'place-fp' };
      if (path === '/api/places/place-fp/rating') return { placeId: 'place-fp', rating: 4.5, nReview: 1, summaryVersion: 1 };
      if (path.includes('/posts')) {
        return {
          content: [
            {
              postId: 'rev-other-user',
              postType: 'REVIEW',
              visibility: 'PUBLIC',
              placeId: 'place-fp',
              publishStatus: 'PUBLISHED',
              publishedAt: '2026-11-28T07:30:00.000Z',
              accessMode: 'FULL',
              author: { id: 'other-user-9', displayName: 'Other Reviewer' },
              content: 'Solid espresso',
              review: { authorScore: 5 },
              fanpageReplies: [],
              permissions: {
                canViewAuthor: true,
                canReact: true,
                canComment: true,
                canRate: true,
                canFanpageReply: true,
              },
            },
          ],
          page: 0,
          size: 20,
          totalElements: 1,
          totalPages: 1,
          last: true,
        };
      }
      throw new m.ApiError('Not found', 404);
    },
  });

  m.render('place-fp', 'pg-1');
  await tick();
  m.render('place-fp', 'pg-1');
  await tick();
  const nodes = m.render('place-fp', 'pg-1');

  const ratingWidget = nodes.find(n => n.type === 'ReviewCommunityRating');
  assert.ok(ratingWidget, 'Renders ReviewCommunityRating for non-own PUBLIC review');
  assert.equal(ratingWidget.props.own, false);
  assert.equal(ratingWidget.props.actingFanpageId, 'pg-1');
  assert.equal(
    ratingWidget.props.canRate,
    false,
    'AC3: PlaceDetail must override permissions.canRate=true to false while acting as Fanpage',
  );
  assert.ok(ratingWidget.props.fanpageModeHint);

  const promoIdx = nodes.findIndex(n => n.type === 'PlaceOfficialPromotionsSection');
  const attrIdx = nodes.findIndex(n => n.type === 'PlaceAttributesSummary');
  assert.ok(promoIdx >= 0, 'PlaceDetail mounts PlaceOfficialPromotionsSection');
  assert.ok(promoIdx < attrIdx, 'PlaceOfficialPromotionsSection stays separate before PlaceAttributesSummary and ReviewCommunityRating');
  assert.equal(nodes[promoIdx].props.placeId, 'place-fp');
  assert.equal(nodes[promoIdx].props.authenticated, true);
});

test('SE214-77: PlaceDetail renders priceLevel and area badges when present and omits when null', async () => {
  const m = mountPlaceDetail({
    locale: 'en',
    responder: async path => {
      if (path === '/api/places/p-priced') {
        return {
          ...PLACE_A,
          id: 'p-priced',
          priceLevel: 'UPSCALE',
          area: { id: 'hcm-quan-1', name: 'Quận 1', city: 'TP.HCM' },
        };
      }
      if (path === '/api/places/p-null') {
        return { ...PLACE_A, id: 'p-null', priceLevel: null, area: null };
      }
      if (path.endsWith('/rating')) return { placeId: 'p', rating: null, nReview: 0, summaryVersion: 1 };
      if (path.includes('/posts')) return { content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, last: true };
      throw new m.ApiError('Not found', 404);
    },
  });

  m.render('p-priced');
  await tick();
  const pricedNodes = m.render('p-priced');
  const priceBadge = pricedNodes.find(n => n.props?.['data-testid'] === 'place-detail-price');
  const areaBadge = pricedNodes.find(n => n.props?.['data-testid'] === 'place-detail-area');
  assert.ok(priceBadge && areaBadge, 'renders place-detail-price and place-detail-area');
  assert.ok(JSON.stringify(priceBadge).includes('Upscale'));
  assert.ok(JSON.stringify(areaBadge).includes('District 1 · HCMC'));

  const mNull = mountPlaceDetail({
    responder: async path => {
      if (path === '/api/places/p-null') return { ...PLACE_A, id: 'p-null', priceLevel: null, area: null };
      if (path.endsWith('/rating')) return { placeId: 'p-null', rating: null, nReview: 0, summaryVersion: 1 };
      if (path.includes('/posts')) return { content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, last: true };
      throw new mNull.ApiError('Not found', 404);
    },
  });
  mNull.render('p-null');
  await tick();
  const nullNodes = mNull.render('p-null');
  assert.equal(nullNodes.find(n => n.props?.['data-testid'] === 'place-detail-price'), undefined);
  assert.equal(nullNodes.find(n => n.props?.['data-testid'] === 'place-detail-area'), undefined);
});

test('PlaceDetail renders coverImageUrl via SecureImage with allowAnonymous for both authenticated and guest viewers, and omits when absent', async () => {
  const responderFor = coverImageUrl => async path => {
    if (path === '/api/places/p-cover') return { ...PLACE_A, id: 'p-cover', coverImageUrl };
    if (path.endsWith('/rating')) return { placeId: 'p-cover', rating: null, nReview: 0, summaryVersion: 1 };
    if (path.includes('/posts')) return { content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, last: true };
    throw new Error('Not found');
  };

  const authed = mountPlaceDetail({
    session: { accessToken: 'tok', user: { id: 'u-1' } },
    responder: responderFor('/api/media/cover-hero/content/media.png'),
  });
  authed.render('p-cover');
  await tick();
  const authedNodes = authed.render('p-cover');
  const coverBox = authedNodes.find(n => n.props?.['data-testid'] === 'place-detail-cover');
  assert.ok(coverBox, 'renders place-detail-cover for authenticated /api/media cover');
  const secureImg = flatten(coverBox).find(n => n.type === 'SecureImage');
  assert.equal(secureImg?.props?.src, '/api/media/cover-hero/content/media.png');
  assert.equal(secureImg?.props?.allowAnonymous, true);

  const guestMedia = mountPlaceDetail({
    session: null,
    responder: responderFor('/api/media/cover-hero/content/media.png'),
  });
  guestMedia.render('p-cover');
  await tick();
  const guestCoverBox = guestMedia.render('p-cover').find(n => n.props?.['data-testid'] === 'place-detail-cover');
  assert.ok(guestCoverBox, 'renders place-detail-cover for guest /api/media cover via allowAnonymous');
  const guestSecureImg = flatten(guestCoverBox).find(n => n.type === 'SecureImage');
  assert.equal(guestSecureImg?.props?.src, '/api/media/cover-hero/content/media.png');
  assert.equal(guestSecureImg?.props?.allowAnonymous, true);

  const guestPublic = mountPlaceDetail({
    session: null,
    responder: responderFor('https://cdn.example.test/hero.jpg'),
  });
  guestPublic.render('p-cover');
  await tick();
  const publicBox = guestPublic.render('p-cover').find(n => n.props?.['data-testid'] === 'place-detail-cover');
  assert.ok(publicBox);
  assert.equal(flatten(publicBox).find(n => n.type === 'img')?.props?.src, 'https://cdn.example.test/hero.jpg');
});

test('F2, F3, F5, F7 & F8: heading spacing, Vietnamese categories, no Saigon SVG, sanitized 500s, cover onError, and skeletons', async () => {
  const pending = mountPlaceDetail({ responder: () => new Promise(() => {}) });
  const pendingNodes = pending.render('p-load');
  assert.ok(pendingNodes.some(n => n.type === 'PlaceDetailSkeleton'), 'renders PlaceDetailSkeleton while loading');

  const leaky = mountPlaceDetail({
    locale: 'vi',
    responder: async path => {
      if (path === '/api/places/p-err') return { ...PLACE_A, id: 'p-err', secondaryCategoryIds: ['restaurant-food'] };
      throw new leaky.ApiError('Internal error: No fallback available.', 500);
    },
  });
  leaky.render('p-err');
  await tick();
  const errNodes = leaky.render('p-err');
  const errJson = JSON.stringify(errNodes);
  assert.equal(errJson.includes('No fallback available'), false, '500 Internal error must never leak');
  assert.equal(errJson.includes('Xem trước tọa độ Sài Gòn'), false, 'fake Saigon preview SVG must be removed');
  assert.ok(errJson.includes('Không thể tải điểm đánh giá.'));
  assert.ok(errJson.includes('Không thể tải bài viết tại địa điểm.'));
  assert.ok(errJson.includes('Cà phê'));
  assert.ok(errJson.includes('Nhà hàng / Ẩm thực'));
  assert.equal(errNodes.some(n => n.props?.['data-testid'] === 'place-map-loading-skeleton'), false, 'B-05: duplicate map skeleton removed from PlaceDetail');

  const h1 = errNodes.find(n => n.type === 'h1');
  assert.match(String(h1?.props?.className), /(^|\s)leading-\[1\.28\](\s|$)/);
  const mobileHeader = errNodes.find(n => String(n.props?.className ?? '').includes('flex flex-col sm:flex-row sm:items-start sm:justify-between'));
  assert.ok(mobileHeader, 'A-07: PlaceDetail header stacks vertically on mobile');
  const headingContainer = errNodes.find(n => String(n.props?.className ?? '').includes('flex flex-col gap-3'));
  assert.ok(headingContainer, 'heading/pill stack uses flex flex-col gap-3');

  const brokenCover = mountPlaceDetail({
    session: null,
    responder: async path => {
      if (path === '/api/places/p-img') return { ...PLACE_A, id: 'p-img', coverImageUrl: 'https://cdn.example.test/broken.jpg' };
      if (path.endsWith('/rating')) return { placeId: 'p-img', rating: null, nReview: 0, summaryVersion: 1 };
      if (path.includes('/posts')) return { content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, last: true };
      throw new brokenCover.ApiError('Not found', 404);
    },
  });
  brokenCover.render('p-img');
  await tick();
  const beforeErr = brokenCover.render('p-img');
  const coverImg = flatten(beforeErr.find(n => n.props?.['data-testid'] === 'place-detail-cover')).find(n => n.type === 'img');
  assert.equal(typeof coverImg?.props?.onError, 'function');
  coverImg.props.onError();
  const afterErr = brokenCover.render('p-img');
  assert.equal(afterErr.find(n => n.props?.['data-testid'] === 'place-detail-cover'), undefined, 'broken cover hides cleanly onError');
});

test('C-11: renders SecureVideo/video for .mp4/.webm/.mov media and loads additional pages via Load more posts', async () => {
  const page0Post = {
    postId: 'p-video-1', postType: 'SHARE', visibility: 'PUBLIC', placeId: 'place-vid',
    accessMode: 'FULL', author: { id: 'user-2', displayName: 'Video Author' },
    content: 'Video trang 1', publishedAt: '2026-11-22T10:00:00Z',
    mediaUrls: [
      '/api/media/m-vid/content/tour.mp4',
      '/api/media/m-webm/content/clip.webm?v=2',
      'https://cdn.example.test/public.mov',
      '/api/media/m-img/content/photo.jpg',
    ],
    publishStatus: 'PUBLISHED',
    permissions: { canViewAuthor: true, canReact: true, canComment: true, canRate: false },
  };
  const page1Post = {
    postId: 'p-page-2', postType: 'REVIEW', visibility: 'PUBLIC', placeId: 'place-vid',
    accessMode: 'FULL', author: { id: 'user-3', displayName: 'Page Two User' },
    content: 'Review trang 2', publishedAt: '2026-11-21T10:00:00Z',
    publishStatus: 'PUBLISHED',
    permissions: { canViewAuthor: true, canReact: true, canComment: true, canRate: true },
    review: { authorScore: 4 },
  };

  let failPage1 = false;
  const m = mountPlaceDetail({
    session: { accountId: 'user-1', email: 'son@example.test', accessToken: 'tok', refreshToken: 'ref' },
    responder: async path => {
      if (path === '/api/places/place-vid') return { ...PLACE_A, id: 'place-vid' };
      if (path === '/api/places/place-vid/rating') return { placeId: 'place-vid', rating: 4.5, nReview: 2, summaryVersion: 1 };
      if (path.includes('/posts?page=0')) {
        return { content: [page0Post], page: 0, size: 20, totalElements: 2, totalPages: 2, last: false };
      }
      if (path.includes('/posts?page=1')) {
        if (failPage1) throw new m.ApiError('Internal server error', 500);
        return { content: [page1Post], page: 1, size: 20, totalElements: 2, totalPages: 2, last: true };
      }
      throw new m.ApiError('Not found', 404);
    },
  });

  m.render('place-vid');
  await tick();
  let nodes = m.render('place-vid');

  // Video URLs use SecureVideo (protected) / video (public), NEVER SecureImage
  const secureVideos = nodes.filter(n => n.type === 'SecureVideo');
  assert.equal(secureVideos.length, 2);
  assert.deepEqual(secureVideos.map(n => n.props.src), [
    '/api/media/m-vid/content/tour.mp4',
    '/api/media/m-webm/content/clip.webm?v=2',
  ]);
  const publicVideos = nodes.filter(n => n.type === 'video');
  assert.equal(publicVideos.length, 1);
  assert.equal(publicVideos[0].props.src, 'https://cdn.example.test/public.mov');
  const secureImages = nodes.filter(n => n.type === 'SecureImage');
  assert.equal(secureImages.length, 1);
  assert.equal(secureImages[0].props.src, '/api/media/m-img/content/photo.jpg');

  // Load more posts button rendered when last === false; error preserves page 0
  const loadMoreBtn = nodes.find(n => n.props?.['data-testid'] === 'place-posts-load-more');
  assert.ok(loadMoreBtn, 'Load more button shown when last is false');
  failPage1 = true;
  loadMoreBtn.props.onClick();
  await tick();
  nodes = m.render('place-vid');
  assert.ok(nodes.find(n => n.props?.['data-testid'] === 'place-posts-load-more-error'), 'sanitized load-more error shown');
  assert.ok(JSON.stringify(nodes).includes('Video trang 1'), 'page 0 posts preserved on page 1 error');

  // Retrying load more appends page 1 and hides button once last === true
  failPage1 = false;
  nodes.find(n => n.props?.['data-testid'] === 'place-posts-load-more').props.onClick();
  await tick();
  nodes = m.render('place-vid');
  const finalJson = JSON.stringify(nodes);
  assert.ok(finalJson.includes('Video trang 1'));
  assert.ok(finalJson.includes('Review trang 2'));
  assert.equal(nodes.find(n => n.props?.['data-testid'] === 'place-posts-load-more'), undefined, 'button hidden once last === true');
});

test('#274 PlaceDetail forwards aggregated placeScore and placeReviewCount to ReviewCommunityRating and hides place tile when rating is unavailable', async () => {
  const reviewPost = {
    postId: 'rev-place-score',
    postType: 'REVIEW',
    visibility: 'PUBLIC',
    placeId: 'p-agg',
    accessMode: 'FULL',
    author: { id: 'u-2', displayName: 'Reviewer' },
    content: 'Quán ngon',
    publishedAt: '2026-12-18T10:00:00Z',
    publishStatus: 'PUBLISHED',
    permissions: { canViewAuthor: true, canReact: true, canComment: true, canRate: true },
    review: { authorScore: 5 },
  };
  const ready = mountPlaceDetail({
    session: { accountId: 'u-1', accessToken: 'tok' },
    responder: async path => {
      if (path === '/api/places/p-agg') return { ...PLACE_A, id: 'p-agg' };
      if (path === '/api/places/p-agg/rating') return { placeId: 'p-agg', rating: 4.6, nReview: 12, summaryVersion: 3 };
      if (path.startsWith('/api/places/p-agg/posts')) {
        return { content: [reviewPost], page: 0, size: 20, totalElements: 1, totalPages: 1, last: true };
      }
      throw new ready.ApiError('Not found', 404);
    },
  });
  ready.render('p-agg');
  await tick();
  const readyNodes = ready.render('p-agg');
  const readyWidget = readyNodes.find(n => n.type === 'ReviewCommunityRating');
  assert.ok(readyWidget);
  assert.equal(readyWidget.props.placeScore, 4.6, 'forwards header place rating score');
  assert.equal(readyWidget.props.placeReviewCount, 12, 'forwards header place review count');
  assert.equal(readyWidget.props.showPlaceScore, true);

  const failedRating = mountPlaceDetail({
    session: { accountId: 'u-1', accessToken: 'tok' },
    responder: async path => {
      if (path === '/api/places/p-agg') return { ...PLACE_A, id: 'p-agg' };
      if (path === '/api/places/p-agg/rating') throw new failedRating.ApiError('rating down', 500);
      if (path.startsWith('/api/places/p-agg/posts')) {
        return { content: [reviewPost], page: 0, size: 20, totalElements: 1, totalPages: 1, last: true };
      }
      throw new failedRating.ApiError('Not found', 404);
    },
  });
  failedRating.render('p-agg');
  await tick();
  const failedNodes = failedRating.render('p-agg');
  const failedWidget = failedNodes.find(n => n.type === 'ReviewCommunityRating');
  assert.ok(failedWidget);
  assert.equal(failedWidget.props.showPlaceScore, false, 'hides redundant place score tile when header rating failed');
});
