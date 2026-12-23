import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';
import * as i18n from '../src/lib/i18n.ts';
import * as placeContract from '../src/lib/place-contract.ts';

// Minimal hook runtime for the self-contained card pieces (same idea as bento-post-card.test.mjs).
function load({ requests, version = { current: 1 }, loadComments, withObserver = true }) {
  const observer = { callback: null, observed: 0 };
  const slots = [];
  let cursor = 0, effects = [];
  const hooks = {
    useRef: initial => { const i = cursor++; return slots[i] ??= { current: initial }; },
    useState: initial => { const i = cursor++; if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial; return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }]; },
    useEffect: (callback, deps) => {
      const i = cursor++, old = slots[i];
      if (!old || !deps || deps.some((value, index) => !Object.is(value, old.deps?.[index]))) {
        slots[i] = { deps, cleanup: old?.cleanup };
        effects.push(() => { slots[i].cleanup?.(); slots[i].cleanup = callback(); });
      }
    },
  };
  const social = { loadComments, people: [{ id: 'u2', name: 'Lan' }] };
  const jsx = (type, props, key) => ({ type, props, key });
  const exports = {};
  const api = {
    getVersion: () => version.current,
    request: (path, options) => requests(path, options),
  };
  runInNewContext(ts.transpileModule(readFileSync(new URL('../src/components/post-card-engagement.tsx', import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText, {
    exports, Promise, Date, Object, Math, Array, encodeURIComponent,
    IntersectionObserver: withObserver ? class { constructor(cb) { observer.callback = cb; } observe() { observer.observed++; } disconnect() {} } : undefined,
    require: name => name === 'react' ? hooks
      : name === 'react/jsx-runtime' ? { jsx, jsxs: jsx, Fragment: 'fragment' }
      : name.includes('lucide-react') ? new Proxy({}, { get: (_t, icon) => `icon:${String(icon)}` })
      : name.includes('api-client') ? { api }
      : name.includes('social-provider') ? { useSocial: () => social }
      : name.includes('secure-media') ? { SecureImage: 'secure-image' }
      : name.includes('lib/i18n') ? i18n
      : name.includes('place-contract') ? placeContract
      : new Proxy({}, { get: (_t, k) => String(k) }),
  });
  const flatten = tree => Array.isArray(tree) ? tree.flatMap(flatten) : tree && typeof tree === 'object' ? [tree, ...flatten(tree.props?.children)] : [];
  function mount(Component, props, { measure } = {}) {
    const run = (force = false) => {
      cursor = 0;
      const nodes = flatten(Component(props));
      for (const node of nodes) if (node.props?.ref && typeof node.props.ref === 'object') node.props.ref.current ??= measure ?? {};
      if (force) for (let i = 0; i < slots.length; i++) if (slots[i]?.deps) slots[i].deps = [Symbol()];
      cursor = 0;
      const again = flatten(Component(props));
      for (const node of again) if (node.props?.ref && typeof node.props.ref === 'object') node.props.ref.current ??= measure ?? {};
      for (const effect of effects.splice(0)) effect();
      return again;
    };
    return { run, setProps: next => Object.assign(props, next) };
  }
  const settle = () => new Promise(resolve => setTimeout(resolve, 0));
  return { exports, observer, mount, settle };
}

const post = (extra = {}) => ({
  id: 'p1', author: 'A', authorId: 'u1', text: 'x', theme: 'blue', time: 'now', likes: 4, comments: [], commentCount: 3,
  audience: 'Public', postType: 'REVIEW', placeId: 'pl1', publishStatus: 'PUBLISHED', ...extra,
});
const comment = (id, minute) => ({ id, authorId: 'u2', author: 'Lan', text: `c${id}`, createdAt: `2026-01-01T00:0${minute}:00Z` });
const baseProps = (extra = {}) => ({ locale: 'vi', canComment: true, authenticated: true, onOpenComments() {}, onSubmitComment: async () => true, ...extra });
const text = nodes => nodes.map(n => typeof n.props?.children === 'string' ? n.props.children : '').join(' ');
const byId = (nodes, id) => nodes.filter(n => n.props?.['data-testid'] === id);

test('lazy requests wait for the card to come near the viewport and run once per card', async () => {
  const calls = [];
  const commentCalls = [];
  const env = load({
    requests: async path => { calls.push(path); return { counts: { LIKE: 3, LOVE: 1 }, total: 4 }; },
    loadComments: async (id, options) => { commentCalls.push([id, options]); return { page: 0, last: true }; },
  });
  const props = { post: post(), ...baseProps() };
  const view = env.mount(env.exports.PostEngagement, props);
  view.run();
  await env.settle();
  assert.equal(calls.length + commentCalls.length, 0, 'nothing is requested before the card is near the viewport');
  assert.equal(env.observer.observed, 1);
  env.observer.callback([{ isIntersecting: false }]);
  view.run();
  await env.settle();
  assert.equal(calls.length + commentCalls.length, 0);
  env.observer.callback([{ isIntersecting: true }]);
  view.run();
  view.run();
  await env.settle();
  view.run();
  assert.deepEqual(calls, ['/api/reactions/summary?targetType=POST&targetId=p1']);
  assert.equal(JSON.stringify(commentCalls), JSON.stringify([['p1', { page: 0, size: 2, silent: true }]]));
  const nodes = view.run();
  assert.equal(byId(nodes, 'post-reaction-summary').length, 1);
});

test('no requests when counts are zero, the post is pending, or the browser has no IntersectionObserver fallback needed', async () => {
  const calls = [];
  const env = load({ requests: async path => { calls.push(path); return { counts: {}, total: 0 }; }, loadComments: async () => { calls.push('comments'); return {}; } });
  const empty = env.mount(env.exports.PostEngagement, { post: post({ likes: 0, commentCount: 0 }), ...baseProps() });
  empty.run();
  env.observer.callback([{ isIntersecting: true }]);
  const nodes = empty.run();
  await env.settle();
  assert.deepEqual(calls, []);
  assert.equal(byId(nodes, 'post-stats').length, 0, 'zero counts render no stats row');
  const pending = load({ requests: async path => { calls.push(path); }, loadComments: async () => { calls.push('comments'); } });
  const pendingView = pending.mount(pending.exports.PostEngagement, { post: post({ publishStatus: 'PENDING_PLACE' }), ...baseProps() });
  pendingView.run();
  pending.observer.callback([{ isIntersecting: true }]);
  pendingView.run();
  await pending.settle();
  assert.deepEqual(calls, []);
  const noObserver = load({ requests: async path => { calls.push(path); return { counts: { LIKE: 4 }, total: 4 }; }, loadComments: async () => ({}), withObserver: false });
  const fallbackView = noObserver.mount(noObserver.exports.PostEngagement, { post: post(), ...baseProps() });
  fallbackView.run();
  fallbackView.run();
  await noObserver.settle();
  assert.equal(calls.length, 1, 'without IntersectionObserver the card is treated as visible');
});

test('failed lazy requests are silent and the plain counts stay usable', async () => {
  const env = load({ requests: async () => { throw new Error('boom'); }, loadComments: async () => { throw new Error('boom'); } });
  const view = env.mount(env.exports.PostEngagement, { post: post(), ...baseProps() });
  view.run();
  env.observer.callback([{ isIntersecting: true }]);
  view.run();
  await env.settle();
  const nodes = view.run();
  assert.equal(byId(nodes, 'post-comment-preview').length, 0);
  assert.equal(byId(nodes, 'post-reaction-summary').length, 1, 'total from the post stays visible');
  assert.equal(byId(nodes, 'post-comment-count').length, 1);
  assert.equal(byId(nodes, 'post-view-all-comments').length, 1, 'the full discussion is still reachable');
});

test('a result that arrives after an account change is dropped', async () => {
  const version = { current: 1 };
  const env = load({ version, requests: async () => { version.current = 2; return { counts: { LIKE: 4 }, total: 4 }; }, loadComments: async () => ({}) });
  const view = env.mount(env.exports.PostEngagement, { post: post({ commentCount: 0 }), ...baseProps() });
  view.run();
  env.observer.callback([{ isIntersecting: true }]);
  view.run();
  await env.settle();
  const emoji = view.run().filter(n => String(n.props?.className) === 'post-stat-emoji');
  assert.equal(emoji.length, 0);
});

test('own reaction changes keep the summary correct and roll back with the post', async () => {
  const env = load({ requests: async () => ({ counts: { LIKE: 3, LOVE: 1 }, total: 4 }), loadComments: async () => ({}) });
  const props = { post: post({ commentCount: 0, reaction: 'love' }), ...baseProps() };
  const view = env.mount(env.exports.PostEngagement, props);
  view.run();
  env.observer.callback([{ isIntersecting: true }]);
  view.run();
  await env.settle();
  const summary = nodes => byId(nodes, 'post-reaction-summary')[0];
  const top = nodes => nodes.filter(n => String(n.props?.className) === 'post-stat-emoji').flatMap(n => n.props.children.map(c => c.key));
  let nodes = view.run();
  assert.deepEqual(top(nodes), ['LIKE', 'LOVE']);
  assert.match(summary(nodes).props['aria-label'], /4 lượt/);
  // love -> haha (optimistic)
  view.setProps({ post: post({ commentCount: 0, reaction: 'haha', likes: 4 }) });
  nodes = view.run();
  assert.deepEqual(top(nodes), ['LIKE', 'HAHA']);
  assert.match(summary(nodes).props['aria-label'], /4 lượt/);
  // rollback to the original
  view.setProps({ post: post({ commentCount: 0, reaction: 'love', likes: 4 }) });
  nodes = view.run();
  assert.deepEqual(top(nodes), ['LIKE', 'LOVE']);
  // removing the own reaction drops the total
  view.setProps({ post: post({ commentCount: 0, reaction: undefined, likes: 3 }) });
  nodes = view.run();
  assert.deepEqual(top(nodes), ['LIKE']);
  assert.match(summary(nodes).props['aria-label'], /3 lượt/);
});

test('shows at most three reaction types, two top-level comments, reposts, and hides zero counts', async () => {
  const env = load({
    requests: async () => ({ counts: { LIKE: 5, LOVE: 4, HAHA: 3, WOW: 2, SAD: 1 }, total: 15 }),
    loadComments: async () => ({}),
  });
  const comments = [comment('a', 1), comment('b', 2), comment('c', 3), { ...comment('r', 4), parentId: 'a' }];
  const view = env.mount(env.exports.PostEngagement, { post: post({ likes: 15, comments, commentCount: 3, shareCount: 2 }), ...baseProps() });
  view.run();
  env.observer.callback([{ isIntersecting: true }]);
  view.run();
  await env.settle();
  const nodes = view.run();
  const emoji = nodes.find(n => String(n.props?.className) === 'post-stat-emoji');
  assert.equal(emoji.props.children.length, 3);
  const preview = byId(nodes, 'post-preview-comment');
  assert.deepEqual(preview.map(n => n.props['data-comment-id']), ['c', 'b'], 'two newest top-level comments, no replies');
  assert.equal(byId(nodes, 'post-repost-count').length, 1);
  const env3 = load({ requests: async () => ({}), loadComments: async () => ({}) });
  const noShare = env3.mount(env3.exports.PostEngagement, { post: post({ shareCount: 0 }), ...baseProps() }).run();
  assert.equal(byId(noShare, 'post-repost-count').length, 0);
});

test('read-only viewers see the preview without composer or reply buttons; writers can open a reply', async () => {
  const opened = [];
  const fresh = () => load({ requests: async () => ({ counts: {}, total: 0 }), loadComments: async () => ({}) });
  const mountFresh = props => { const e = fresh(); return e.mount(e.exports.PostEngagement, props); };
  const comments = [comment('a', 1)];
  const readOnly = mountFresh({ post: post({ comments, commentCount: 1, likes: 0 }), ...baseProps({ canComment: false }) }).run();
  assert.equal(byId(readOnly, 'post-preview-composer').length, 0);
  assert.equal(readOnly.some(n => n.props?.className === 'post-preview-reply'), false);
  assert.equal(byId(readOnly, 'post-preview-comment').length, 1);
  const guest = mountFresh({ post: post({ comments, commentCount: 1, likes: 0 }), ...baseProps({ authenticated: false }) }).run();
  assert.equal(byId(guest, 'post-preview-composer').length, 0);
  const writer = mountFresh({ post: post({ comments, commentCount: 1, likes: 0 }), ...baseProps({ onOpenComments: id => opened.push(id) }) }).run();
  writer.find(n => n.props?.className === 'post-preview-reply').props.onClick();
  byId(writer, 'post-view-all-comments')[0].props.onClick();
  assert.deepEqual(opened, ['a', undefined]);
});

test('inline composer keeps the draft when sending fails and ignores a double submit', async () => {
  const sent = [];
  let result = false;
  const env = load({ requests: async () => ({ counts: {}, total: 0 }), loadComments: async () => ({}) });
  const view = env.mount(env.exports.PostEngagement, { post: post({ likes: 0, commentCount: 0 }), ...baseProps({ onSubmitComment: async value => { sent.push(value); return result; } }) });
  let nodes = view.run();
  const input = () => nodes.find(n => n.type === 'input' || (n.props?.placeholder && n.props?.onChange));
  input().props.onChange({ target: { value: '  Xin chào ' } });
  nodes = view.run();
  const form = () => byId(nodes, 'post-preview-composer')[0];
  const event = { preventDefault() {} };
  const first = form().props.onSubmit(event);
  const second = form().props.onSubmit(event);
  await Promise.all([first, second]);
  assert.deepEqual(sent, ['Xin chào'], 'one submission, trimmed');
  nodes = view.run();
  assert.equal(input().props.value, '  Xin chào ', 'draft kept after a failure');
  result = true;
  await form().props.onSubmit(event);
  nodes = view.run();
  assert.equal(input().props.value, '');
});

test('ExpandableText offers Xem thêm / Thu gọn only when the text really overflows', () => {
  const env = load({ requests: async () => ({}), loadComments: async () => ({}) });
  const short = env.mount(env.exports.ExpandableText, { text: 'ngắn', locale: 'vi', lines: 3 }, { measure: { scrollHeight: 40, clientHeight: 40 } });
  short.run(true);
  assert.equal(byId(short.run(), 'post-text-toggle').length, 0);
  const env2 = load({ requests: async () => ({}), loadComments: async () => ({}) });
  const long = env2.mount(env2.exports.ExpandableText, { text: 'dài '.repeat(200), locale: 'vi', lines: 3 }, { measure: { scrollHeight: 300, clientHeight: 60 } });
  long.run(true);
  let nodes = long.run();
  const toggle = () => byId(nodes, 'post-text-toggle')[0];
  assert.equal(toggle().props.children, 'Xem thêm');
  toggle().props.onClick();
  nodes = long.run();
  assert.equal(toggle().props.children, 'Thu gọn');
  assert.equal(toggle().props['aria-expanded'], true);
});

test('place photo fallback labels the place cover, rejects unsafe covers, and has a default visual', () => {
  const env = load({ requests: async () => ({}), loadComments: async () => ({}) });
  const render = props => env.mount(env.exports.PlacePhotoFallback, { locale: 'vi', authenticated: true, ...props }).run();
  const withCover = render({ placeName: 'Quán', coverImageUrl: 'https://cdn.example.test/cover.jpg' });
  assert.equal(byId(withCover, 'post-place-cover').length, 1);
  assert.ok(withCover.some(n => n.type === 'figcaption' && /không phải ảnh người đăng/.test(JSON.stringify(n.props.children))));
  const secure = render({ placeName: 'Quán', coverImageUrl: '/api/media/0b9c1a54-2fd2-4b9e-8f0e-33f5b0f8c001/content/cover.jpg' });
  assert.ok(secure.some(n => n.type === 'secure-image'));
  for (const bad of [undefined, null, 'javascript:alert(1)', '/api/media/../x']) {
    const nodes = render({ placeName: 'Quán', coverImageUrl: bad });
    assert.equal(byId(nodes, 'post-place-default-visual').length, 1, `default visual for ${bad}`);
    assert.equal(byId(nodes, 'post-place-cover').length, 0);
  }
});

test('lazy request limiter never runs more than three tasks at once', async () => {
  const env = load({ requests: async () => ({}), loadComments: async () => ({}) });
  let active = 0, peak = 0;
  const task = () => new Promise(resolve => { active++; peak = Math.max(peak, active); setTimeout(() => { active--; resolve(); }, 5); });
  await Promise.all(Array.from({ length: 10 }, () => env.exports.runLimited(task)));
  assert.equal(peak, 3);
});

test('#274: reaction total and top types sync with latest server count when another user reacts concurrently', async () => {
  let summaryCalls = 0;
  let serverSummary = { counts: { LIKE: 1 }, total: 1 };
  const env = load({
    requests: async () => {
      summaryCalls++;
      return serverSummary;
    },
    loadComments: async () => ({}),
  });
  const top = nodes => nodes.filter(n => String(n.props?.className) === 'post-stat-emoji').flatMap(n => n.props.children.map(c => c.key));
  const summaryNode = nodes => byId(nodes, 'post-reaction-summary')[0];

  // Start with 1 LIKE on server (viewer has not reacted yet)
  const props = { post: post({ likes: 1, commentCount: 0, reaction: undefined }), ...baseProps() };
  const view = env.mount(env.exports.PostEngagement, props);
  view.run();
  env.observer.callback([{ isIntersecting: true }]);
  view.run();
  await env.settle();
  let nodes = view.run();
  assert.equal(summaryCalls, 1);
  assert.match(summaryNode(nodes).props['aria-label'], /1 lượt/);
  assert.deepEqual(top(nodes), ['LIKE']);

  // B adds LOVE on server; A adds HAHA -> provider updates post.likes to 3 (without reactionCounts first)
  serverSummary = { counts: { LIKE: 1, LOVE: 1, HAHA: 1 }, total: 3 };
  view.setProps({ post: post({ likes: 3, commentCount: 0, reaction: 'haha' }) });
  nodes = view.run();
  assert.match(summaryNode(nodes).props['aria-label'], /3 lượt/, 'UI immediately shows server total 3 instead of stale 2');
  await env.settle();
  nodes = view.run();
  assert.equal(summaryCalls, 2, 'diverged server total triggers summary refresh for top reaction types');
  assert.match(summaryNode(nodes).props['aria-label'], /3 lượt/);
  assert.deepEqual(top(nodes).sort(), ['HAHA', 'LIKE', 'LOVE']);

  // When provider pushes reactionSummary directly from reactToPost, UI updates both total and types without extra GET
  view.setProps({
    post: post({
      likes: 4,
      commentCount: 0,
      reaction: 'wow',
      reactionSummary: { counts: { LIKE: 1, LOVE: 1, HAHA: 1, WOW: 1 }, total: 4, reaction: 'WOW' },
    }),
  });
  nodes = view.run();
  await env.settle();
  nodes = view.run();
  assert.equal(summaryCalls, 2, 'provider-supplied reactionSummary avoids extra GET');
  assert.match(summaryNode(nodes).props['aria-label'], /4 lượt/);
  assert.equal(top(nodes).length, 3);
});
