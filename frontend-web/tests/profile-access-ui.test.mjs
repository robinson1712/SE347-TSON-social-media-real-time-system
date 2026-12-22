import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';
import { ApiError, SessionChangedError } from '../src/lib/api-client.ts';
import * as adapters from '../src/lib/adapters.ts';
import * as i18n from '../src/lib/i18n.ts';
import * as profileContract from '../src/lib/profile-contract.ts';
import * as savedContract from '../src/lib/saved-contract.ts';
import * as socialContract from '../src/lib/social-relationship-contract.ts';

const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };

const FRIEND = {
  id: 'user-2', name: 'Bạn Kiểm Thử', avatar: 'http://fixture/media/avatar.png', cover: 'http://fixture/media/cover.png',
  bio: 'Hồ sơ từ backend', location: 'TP. Hồ Chí Minh', workplace: 'UIT',
  dob: '2000-01-01', gender: 'OTHER', readReceiptsEnabled: true,
};
const post = (id, authorId, content) => ({
  id, authorId, author: 'Bạn Kiểm Thử', text: content, time: 'vừa xong',
  comments: [], media: [], reactions: 0, commentCount: 0,
});

/** Renders one real screen export against a controlled `useSocial` and a hand-rolled hook runtime. */
function render(component, props, social) {
  const slots = [], effects = [], nodes = [];
  let cursor = 0;
  const hook = {
    useRef: initial => { const i = cursor++; return slots[i] ??= { current: initial }; },
    useState: initial => {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }];
    },
    useCallback: fn => fn,
    useMemo: fn => fn(),
    useEffect: (callback, deps) => {
      const i = cursor++, old = slots[i];
      if (!old || !deps || deps.some((value, index) => !Object.is(value, old.deps?.[index]))) {
        slots[i] = { deps, cleanup: old?.cleanup };
        effects.push(() => { slots[i].cleanup?.(); slots[i].cleanup = callback(); });
      }
    },
  };
  const exports = {}, jsx = (type, props) => ({ type, props });
  const any = new Proxy({}, { get: () => 'x' });
  const sandbox = () => ({
    exports, console, Error, TypeError, Object, Array, JSON, String, Number, Boolean, Math, Date, Promise, Set, Map,
    setTimeout, clearTimeout, FormData, URL, URLSearchParams, process: { env: {} },
    window: { location: { origin: 'http://localhost' } },
    require: name => name === 'react' ? hook
      : name === 'react/jsx-runtime' ? { jsx, jsxs: jsx, Fragment: 'fragment' }
      : name.includes('next/link') ? 'link'
      : name.includes('next/navigation') ? { useRouter: () => ({ push() {}, replace() {} }) }
      : name.includes('motion/react') ? { motion: any, useAnimationControls: () => ({ start: async () => {} }) }
      : name.includes('ui/skeleton') ? { PostCardSkeleton: 'post-card-skeleton', ProfileHeaderSkeleton: 'profile-header-skeleton' }
      : name.includes('ui/') ? new Proxy({}, { get: () => 'ui' })
      : name.includes('social-provider') ? { useSocial: () => social }
      : name.includes('relationship-actions') ? { RelationshipActions: 'relationship-actions' }
      : name.includes('post-card') ? { PostCard: 'post-card' }
      : name.includes('viewers') ? { MediaGrid: 'media-grid' }
      : name.includes('lib/adapters') ? adapters
      : name.includes('lib/i18n') ? i18n
      : name.includes('api-client') ? { ApiError, SessionChangedError }
      : name.includes('social-relationship-contract') ? socialContract
      : name.includes('profile-contract') ? profileContract
      : name.includes('saved-contract') ? savedContract
      : any,
  });
  // Each module keeps its own top-level scope but shares the exports bag.
  for (const file of ['../src/components/screens.tsx', '../src/components/post-detail.tsx']) {
    runInNewContext(ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    }).outputText, sandbox());
  }
  const flatten = tree => {
    if (Array.isArray(tree)) return tree.flatMap(flatten);
    if (!tree || typeof tree !== 'object') return [];
    if (typeof tree.type === 'function') return flatten(tree.type(tree.props));
    return [tree, ...flatten(tree.props?.children)];
  };
  const textOf = value => {
    const parts = [];
    const walk = item => {
      if (typeof item === 'string' || typeof item === 'number') parts.push(String(item));
      else if (Array.isArray(item)) item.forEach(walk);
      else if (item && typeof item === 'object') {
        if (typeof item.type === 'function') return walk(item.type(item.props));
        walk(item.props?.children);
      }
    };
    walk(value);
    return parts.join(' ').replace(/\s+/g, ' ').trim();
  };
  const view = {
    get nodes() { return nodes; },
    textOf,
    render() {
      cursor = 0;
      nodes.length = 0;
      nodes.push(...flatten(exports[component](props || {})));
      for (const run of effects.splice(0)) run();
      return nodes;
    },
    has(predicate) { return nodes.some(predicate); },
    type(name) { return nodes.filter(node => node.type === name); },
    withClass(name) { return nodes.filter(node => String(node.props?.className || '').split(/\s+/).includes(name)); },
    text(selector) {
      const found = typeof selector === 'function' ? nodes.filter(selector) : nodes.filter(selector);
      return found.map(node => textOf(node)).join(' | ');
    },
    bodyText() { return nodes.map(node => textOf(node)).join(' ').replace(/\s+/g, ' '); },
    alerts() { return nodes.filter(node => node.props?.role === 'alert').map(node => textOf(node)); },
  };
  view.render(); view.render();
  return view;
}

const socialFor = (overrides = {}) => ({
  people: [FRIEND], self: { id: 'user-1', name: 'Thiên Sơn', avatar: 'a.png', bio: '', location: '' },
  posts: [], friends: [], following: [], saved: [], blocked: [], profilePostIds: {},
  async loadProfile() {}, async loadPost() {},
  ...overrides,
});

// --- ProfileScreen: AC1 metadata strip ------------------------------------------------
test('AC1: ProfileScreen renders workplace, location, gender and dob as a semantic metadata list', () => {
  const view = render('ProfileScreen', { name: 'user-2' }, socialFor());
  const list = view.withClass('profile-meta-list');
  assert.equal(list.length, 1, 'the metadata strip is a single <dl className="profile-meta-list">');
  assert.equal(list[0].type, 'dl');
  const terms = view.nodes.filter(node => node.type === 'dt').map(view.textOf);
  const values = view.nodes.filter(node => node.type === 'dd').map(view.textOf);
  assert.deepEqual(terms, ['Nơi làm việc', 'Vị trí', 'Giới tính', 'Ngày sinh']);
  assert.deepEqual(values, ['UIT', 'TP. Hồ Chí Minh', 'Khác', '01/01/2000']);
});

test('AC1: ProfileScreen omits empty metadata entries instead of rendering blank rows', () => {
  const bare = { id: 'user-2', name: 'Bạn Kiểm Thử', avatar: 'a.png', bio: '', location: '' };
  const view = render('ProfileScreen', { name: 'user-2' }, socialFor({ people: [bare] }));
  assert.equal(view.withClass('profile-meta-list').length, 0, 'a profile with no details renders no list at all');
  const values = view.nodes.filter(node => node.type === 'dd').map(view.textOf);
  assert.deepEqual(values, []);
});

test('AC1: ProfileScreen renders a gender and dob it can label, and skips an unknown one', () => {
  const person = { ...FRIEND, gender: undefined, dob: '2002-05-14' };
  const view = render('ProfileScreen', { name: 'user-2' }, socialFor({ people: [person] }));
  const values = view.nodes.filter(node => node.type === 'dd').map(view.textOf);
  assert.deepEqual(values, ['UIT', 'TP. Hồ Chí Minh', '14/05/2002'], 'only the fields it can format');
});

// --- ProfileScreen: AC2 blocked privacy ----------------------------------------------
test('AC2: a blocked profile hides bio, location, workplace, dob, gender and the stats row', () => {
  const view = render('ProfileScreen', { name: 'user-2' }, socialFor({
    blocked: ['user-2'],
    profilePostIds: { 'user-2': [] },
    posts: [post('p-1', 'user-2', 'Bài viết bị ẩn khi chặn')],
  }));
  const body = view.bodyText();
  for (const secret of ['Hồ sơ từ backend', 'TP. Hồ Chí Minh', 'UIT', '01/01/2000', 'Khác']) {
    assert.ok(!body.includes(secret), `a blocked profile must not leak "${secret}"`);
  }
  assert.equal(view.withClass('profile-meta-list').length, 0, 'the metadata list is gone');
  assert.equal(view.withClass('profile-stats').length, 0, 'the stats row is gone');
  assert.ok(!body.includes('Bài viết bị ẩn khi chặn'), 'the blocked author posts are gone');
});

test('AC2: a blocked profile still shows the heading, the notice, the unblock action and an empty post area', () => {
  const view = render('ProfileScreen', { name: 'user-2' }, socialFor({ blocked: ['user-2'], profilePostIds: { 'user-2': [] } }));
  assert.equal(view.withClass('profile-heading').length, 1);
  assert.equal(view.text(node => String(node.props?.className || '').includes('profile-heading'))?.includes('Bạn Kiểm Thử'), true);
  const notice = view.withClass('relationship-notice');
  assert.equal(notice.length, 1, 'the blocked banner survives');
  assert.ok(view.nodes.some(node => node.type === 'relationship-actions'), 'RelationshipActions carries the Bỏ chặn control');
  const posts = view.nodes.filter(node => node.props?.id === 'profilePosts');
  assert.equal(posts.length, 1, '#profilePosts must still exist so the tab can render an empty state');
  assert.equal(view.type('post-card').length, 0, 'no post card is rendered for a blocked author');
});

// --- PostDetail: AC3 permanent denial -----------------------------------------------
test('AC3: a 404 from loadPost renders the Vietnamese unavailable state and never a stale PostCard', async () => {
  const social = socialFor({
    posts: [post('post-1', 'user-1', 'Nội dung cũ trong cache')],
    loadPost: async () => { throw new ApiError('Post not found', 404, 'RESOURCE_NOT_FOUND'); },
  });
  const view = render('PostDetail', { id: 'post-1' }, social);
  await settle();
  view.render();
  const body = view.bodyText();
  assert.ok(body.includes('Bài viết không tồn tại hoặc bạn không có quyền xem.'), body);
  assert.ok(body.includes('Quay lại bảng tin'), 'the unavailable state offers a way back to the feed');
  assert.equal(view.type('post-card').length, 0, 'the cached post must never be rendered');
  assert.ok(!body.includes('Nội dung cũ trong cache'), 'no stale content leaks');
  assert.ok(!body.includes('Retry'), 'a permanent denial must not offer a Retry loop');
});

test('AC3: a 403 from loadPost is the same permanent denial, not a retryable error', async () => {
  const social = socialFor({ loadPost: async () => { throw new ApiError('Forbidden', 403); } });
  const view = render('PostDetail', { id: 'post-9' }, social);
  await settle();
  view.render();
  assert.ok(view.bodyText().includes('Bài viết không tồn tại hoặc bạn không có quyền xem.'));
  assert.equal(view.type('post-card').length, 0);
  assert.ok(!view.bodyText().includes('Retry'));
});

test('AC3: a 5xx keeps the Retry control so a transient failure is recoverable', async () => {
  const social = socialFor({ loadPost: async () => { throw new ApiError('Bad gateway', 502); } });
  const view = render('PostDetail', { id: 'post-9' }, social);
  await settle();
  view.render();
  assert.match(view.bodyText(), /Thử lại|Retry/, 'a transient failure stays retryable');
  assert.ok(!view.bodyText().includes('Bài viết không tồn tại'), 'a 5xx is not reported as a permanent denial');
});

test('AC3: a denied post renders the calm state without a raw English backend message', async () => {
  const social = socialFor({ loadPost: async () => { throw new ApiError('Post not found', 404, 'RESOURCE_NOT_FOUND'); } });
  const view = render('PostDetail', { id: 'post-9' }, social);
  await settle();
  view.render();
  assert.ok(!view.bodyText().includes('Post not found'), 'raw English internals never reach the screen');
  assert.deepEqual(view.alerts(), [], 'permanent denial is announced as status, not as an error alert');
});

test('AC3: a missing-post fallback after loadPost resolves renders Vietnamese .post-access-denied copy', async () => {
  const social = socialFor({ posts: [], loadPost: async () => {} });
  const view = render('PostDetail', { id: 'anon-post' }, social);
  await settle();
  view.render();
  const body = view.bodyText();
  assert.equal(view.withClass('post-access-denied').length, 1);
  assert.ok(body.includes('Bài viết không khả dụng'), body);
  assert.ok(body.includes('Bài viết không tồn tại hoặc bạn không có quyền xem.'), body);
  assert.ok(body.includes('Quay lại bảng tin'), body);
  assert.ok(!body.includes('Post not found') && !body.includes('Return to feed'), 'fallback must not show raw English copy');
});

test('F8: PostDetail and ProfileScreen render skeleton placeholders while loading instead of plain text', () => {
  const pendingPost = render('PostDetail', { id: 'post-loading' }, socialFor({ loadPost: () => new Promise(() => {}) }));
  assert.equal(pendingPost.type('post-card-skeleton').length, 1, 'PostDetail renders PostCardSkeleton while loading');

  const pendingProfile = render(
    'ProfileScreen',
    { name: 'user-pending' },
    socialFor({ people: [], loadProfile: () => new Promise(() => {}) }),
  );
  assert.equal(pendingProfile.type('profile-header-skeleton').length, 1, 'ProfileScreen renders ProfileHeaderSkeleton while loading');
  assert.equal(pendingProfile.type('post-card-skeleton').length, 1, 'ProfileScreen renders PostCardSkeleton while loading');
});
