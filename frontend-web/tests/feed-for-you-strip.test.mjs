import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';
import * as i18n from '../src/lib/i18n.ts';
import * as placeContract from '../src/lib/place-contract.ts';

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

function makeHarness() {
  let stateIdx = 0;
  let refIdx = 0;
  const states = [];
  const refs = [];
  const effects = [];
  const cleanups = [];
  return {
    states,
    reset() {
      stateIdx = 0;
      refIdx = 0;
      effects.length = 0;
    },
    async flushEffects() {
      const pending = effects.splice(0, effects.length);
      for (const eff of pending) {
        const cleanup = eff();
        if (typeof cleanup === 'function') cleanups.push(cleanup);
      }
      for (let i = 0; i < 10; i++) await Promise.resolve();
    },
    dispose() {
      for (const fn of cleanups.splice(0, cleanups.length)) fn();
    },
    react: {
      useState(init) {
        const i = stateIdx++;
        if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
        return [
          states[i],
          next => {
            states[i] = typeof next === 'function' ? next(states[i]) : next;
          },
        ];
      },
      useRef(init) {
        const i = refIdx++;
        if (!(i in refs)) refs[i] = { current: init };
        return refs[i];
      },
      useEffect(cb) {
        effects.push(cb);
      },
    },
  };
}

function loadComponent(relativePath, mocks) {
  const exports = {};
  runInNewContext(
    ts.transpileModule(readFileSync(new URL(relativePath, import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText,
    {
      exports,
      AbortController,
      Intl,
      setTimeout: (...args) => {
        const timer = setTimeout(...args);
        timer.unref();
        return timer;
      },
      clearTimeout,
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

const sampleResult = {
  items: [
    {
      placeId: 'place-1',
      name: 'Cà phê Yên Tĩnh',
      categoryId: 'cafe',
      categoryName: 'Cafe',
      rating: 4.7,
      reviewCount: 18,
      friendPraise: { names: ['Minh Anh', 'Huy'], count: 2 },
      aspectChips: [{ key: 'quiet', label: 'Yên tĩnh', icon: 'quiet' }],
      score: 0.91,
      reasons: ['Bạn bè yêu thích'],
      shortReason: 'Không gian yên tĩnh, phù hợp làm việc',
      evidenceQuote: null,
      quote: null,
      tier: 'strong',
      distanceMeters: null,
      reviewPreview: [],
    },
    {
      placeId: 'place-2',
      name: 'Bếp Nhà Gòn',
      categoryId: 'restaurant-food',
      categoryName: 'Restaurant/Food',
      rating: 4.5,
      reviewCount: 9,
      friendPraise: null,
      aspectChips: [{ key: 'food', label: 'Món ngon', icon: 'food' }],
      score: 0.84,
      reasons: [],
      shortReason: 'Hợp đi ăn trưa cùng bạn',
      evidenceQuote: null,
      quote: null,
      tier: 'match',
      distanceMeters: null,
      reviewPreview: [],
    },
  ],
  surprise: null,
  coldStart: false,
  profileConfidence: 0.8,
  modelVersion: 'v1',
  requestId: 'req-42',
};

test('C2: FeedForYouStrip renders loading skeleton, then horizontal place cards linking to /places/[id]', async () => {
  const h = makeHarness();
  const loggedEvents = [];
  const mod = loadComponent('../src/components/feed-for-you-strip.tsx', {
    react: h.react,
    'next/link': { __esModule: true, default: 'a' },
    'lucide-react': new Proxy({}, { get: (_, key) => String(key) }),
    './social-provider': {
      useSocial: () => ({ session: { accountId: 'u-1', accessToken: 'tok' }, locale: 'vi', setLocale() {} }),
    },
    '@/lib/i18n': i18n,
    '@/lib/place-contract': placeContract,
    '@/lib/recommendation-api': {
      getRecommendations: async () => sampleResult,
      logRecommendationEvents: async (...args) => { loggedEvents.push(args); },
    },
  });

  h.reset();
  const loadingTree = mod.FeedForYouStrip();
  const loadingNodes = flatten(loadingTree);
  assert.ok(loadingNodes.some(n => n.props?.['data-testid'] === 'feed-for-you-skeleton'));
  const skeletonCard = loadingNodes.find(n => n.props?.['data-testid'] === 'feed-for-you-skeleton-card');
  assert.ok(skeletonCard && String(skeletonCard.props?.className ?? '').includes('min-h-[168px]'), 'skeleton card matches real card height');

  await h.flushEffects();
  h.reset();
  const loadedTree = mod.FeedForYouStrip();
  await h.flushEffects();

  const nodes = flatten(loadedTree);
  assert.ok(nodes.some(n => n.props?.['data-testid'] === 'feed-for-you-strip'));
  assert.ok(!nodes.some(n => n.props?.href === '/for-you'), 'the strip no longer links to a full page');
  const cards = nodes.filter(n => n.props?.['data-testid'] === 'feed-for-you-card');
  assert.equal(cards.length, 2);
  assert.ok(String(cards[0].props?.className ?? '').includes('min-h-[168px]'), 'real card shares min-h-[168px] geometry');
  assert.equal(cards[0].props.href, '/places/place-1');
  assert.equal(cards[1].props.href, '/places/place-2');

  const combinedText = textOf(loadedTree);
  assert.match(combinedText, /Khám phá cho bạn/);
  assert.match(combinedText, /Cà phê Yên Tĩnh/);
  assert.match(combinedText, /Nhà hàng \/ Ẩm thực/);
  assert.equal(loggedEvents.length, 1, 'logs impressions once per snapshot');

  cards[0].props.onClick();
  assert.equal(loggedEvents.length, 2, 'logs click event on card visit');
  h.dispose();
});

test('C2 & B-06: FeedForYouStrip fails soft with smooth grid collapse to null (zero alerts) on 503 error, empty items, or guest session', async () => {
  // 1. 503 error -> smooth grid-rows-[0fr] collapse -> null silently
  const errHarness = makeHarness();
  const errMod = loadComponent('../src/components/feed-for-you-strip.tsx', {
    react: errHarness.react,
    'next/link': { __esModule: true, default: 'a' },
    'lucide-react': new Proxy({}, { get: (_, key) => String(key) }),
    './social-provider': {
      useSocial: () => ({ session: { accountId: 'u-1', accessToken: 'tok' }, locale: 'vi', setLocale() {} }),
    },
    '@/lib/i18n': i18n,
    '@/lib/place-contract': placeContract,
    '@/lib/recommendation-api': {
      getRecommendations: async () => { throw Object.assign(new Error('Service unavailable'), { status: 503 }); },
      logRecommendationEvents: async () => {},
    },
  });
  errHarness.reset();
  errMod.FeedForYouStrip();
  await errHarness.flushEffects();
  errHarness.reset();
  const errCollapsing = errMod.FeedForYouStrip();
  assert.equal(errCollapsing?.props?.['data-testid'], 'feed-for-you-collapsing', '503 triggers smooth collapse instead of abrupt yank');
  assert.match(String(errCollapsing?.props?.className ?? ''), /grid-rows-\[0fr\]/);
  assert.equal(flatten(errCollapsing).some(n => n.props?.role === 'alert'), false, 'zero alerts on fail-soft collapse');
  errCollapsing.props.onTransitionEnd();
  errHarness.reset();
  assert.equal(errMod.FeedForYouStrip(), null, '503 error collapses cleanly to null');
  errHarness.dispose();

  // 2. Empty items -> smooth grid-rows-[0fr] collapse -> null silently
  const emptyHarness = makeHarness();
  const emptyMod = loadComponent('../src/components/feed-for-you-strip.tsx', {
    react: emptyHarness.react,
    'next/link': { __esModule: true, default: 'a' },
    'lucide-react': new Proxy({}, { get: (_, key) => String(key) }),
    './social-provider': {
      useSocial: () => ({ session: { accountId: 'u-1', accessToken: 'tok' }, locale: 'vi', setLocale() {} }),
    },
    '@/lib/i18n': i18n,
    '@/lib/place-contract': placeContract,
    '@/lib/recommendation-api': {
      getRecommendations: async () => ({ ...sampleResult, items: [] }),
      logRecommendationEvents: async () => {},
    },
  });
  emptyHarness.reset();
  emptyMod.FeedForYouStrip();
  await emptyHarness.flushEffects();
  emptyHarness.reset();
  const emptyCollapsing = emptyMod.FeedForYouStrip();
  assert.equal(emptyCollapsing?.props?.['data-testid'], 'feed-for-you-collapsing');
  emptyCollapsing.props.onTransitionEnd();
  emptyHarness.reset();
  assert.equal(emptyMod.FeedForYouStrip(), null, 'empty items collapse cleanly to null');
  emptyHarness.dispose();

  // 3. Guest session -> null with 0 API calls
  let calls = 0;
  const guestHarness = makeHarness();
  const guestMod = loadComponent('../src/components/feed-for-you-strip.tsx', {
    react: guestHarness.react,
    'next/link': { __esModule: true, default: 'a' },
    'lucide-react': new Proxy({}, { get: (_, key) => String(key) }),
    './social-provider': {
      useSocial: () => ({ session: null, locale: 'vi', setLocale() {} }),
    },
    '@/lib/i18n': i18n,
    '@/lib/place-contract': placeContract,
    '@/lib/recommendation-api': {
      getRecommendations: async () => { calls++; return sampleResult; },
      logRecommendationEvents: async () => {},
    },
  });
  guestHarness.reset();
  assert.equal(guestMod.FeedForYouStrip(), null);
  await guestHarness.flushEffects();
  assert.equal(calls, 0);
  guestHarness.dispose();
});

test('C2 & F8: Feed mounts FeedForYouStrip and renders editorial post skeletons while loading', () => {
  const StripMarker = () => jsx('feed-for-you-marker', {});
  const mod = loadComponent('../src/components/feed.tsx', {
    react: {
      useState: v => [v, () => {}],
      useRef: v => ({ current: v }),
      useEffect() {},
    },
    'next/link': { __esModule: true, default: 'a' },
    'motion/react': { motion: { div: 'div' }, useAnimationControls: () => ({ start: async () => {} }) },
    antd: { Segmented: 'segmented', Tag: 'tag' },
    'lucide-react': new Proxy({}, { get: (_, key) => String(key) }),
    './ui/button': { Button: 'button' },
    './ui/skeleton': { PostCardSkeleton: 'post-card-skeleton' },
    './feed-for-you-strip': { FeedForYouStrip: StripMarker },
    './post-card': { PostCard: 'post-card' },
    './social-provider': {
      useSocial: () => ({
        locale: 'vi',
        setLocale() {},
        feedPosts: [],
        friends: [],
        placesById: {},
        loading: true,
        hasMoreFeed: false,
        loadMoreFeed: async () => {},
        setToast() {},
      }),
    },
    './app-shell': { useSpatialFocus: () => ({ activePlaceId: null, setActivePlaceId() {} }) },
    '@/lib/i18n': i18n,
  });

  const nodes = flatten(mod.Feed());
  assert.ok(nodes.some(n => n.type === StripMarker), 'Feed mounts FeedForYouStrip');
  assert.ok(nodes.some(n => n.props?.['data-testid'] === 'feed-loading-skeleton'), 'Feed shows editorial skeleton cards while loading');
  assert.equal(nodes.some(n => n.props?.['data-feed-empty'] !== undefined), false, 'does not show empty-state CTA box while loading');
});
