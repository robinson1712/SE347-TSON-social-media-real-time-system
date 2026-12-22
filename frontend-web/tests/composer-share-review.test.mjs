import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';
import { ApiError, SessionChangedError } from '../src/lib/api-client.ts';
import * as adapters from '../src/lib/adapters.ts';
import * as data from '../src/lib/data.ts';
import * as i18n from '../src/lib/i18n.ts';
import * as placeContract from '../src/lib/place-contract.ts';
import * as postContract from '../src/lib/place-post-contract.ts';

const copy = value => JSON.parse(JSON.stringify(value));
const ACTIVE_PLACE = {
  id: 'place-1', name: 'Cà phê Góc Sân', primaryCategoryId: 'cafe', secondaryCategoryIds: [],
  businessStatus: 'ACTIVE', recordStatus: 'ACTIVE',
  location: { address: '227 Nguyễn Văn Cừ', latitude: 10.77, longitude: 106.66 },
};

async function settle() { for (let i = 0; i < 30; i++) await Promise.resolve(); }

function composerHarness({ responses = [], draft = {}, locale = 'vi', suggestedScores } = {}) {
  const composerSlots = [], assistSlots = [], sectionSlots = [];
  const effects = [], calls = [], toasts = [];
  let slots = composerSlots, cursor = 0, nodes = [];
  const queue = [...responses];
  let composerDraft = { text: '', attachments: [], audience: null, postType: 'SHARE', target: null, authorScore: null, attributes: [], ...draft };
  function scheduleEffect(callback, deps) {
    const i = cursor++, old = slots[i];
    if (!old || !deps || deps.some((value, index) => !Object.is(value, old.deps?.[index]))) {
      const effect = slots[i] = { deps, cleanup: old?.cleanup };
      effects.push(() => { effect.cleanup?.(); effect.cleanup = callback(); });
    }
  }
  const hooks = {
    useRef: initial => { const i = cursor++; return slots[i] ??= { current: initial }; },
    useState: initial => {
      const state = slots, i = cursor++;
      if (!(i in state)) state[i] = typeof initial === 'function' ? initial() : initial;
      return [state[i], value => { state[i] = typeof value === 'function' ? value(state[i]) : value; }];
    },
    useCallback: fn => fn,
    useMemo: fn => fn(),
    useEffect: scheduleEffect,
    useLayoutEffect: scheduleEffect,
  };
  const social = {
    self: { id: 'user-1', name: 'Thiên Sơn', avatar: 'share_avatar_circle.png', bio: '', location: '' },
    session: { accountId: 'user-1', email: 'son@example.test', accessToken: 'access-user-1', refreshToken: 'refresh-user-1' },
    preferences: { audience: 'Public', notifications: true },
    locale, setLocale() {},
    preview: null, setPreview() {},
    trackObjectURL() {}, releaseObjectURL() {},
    setToast: message => toasts.push(message),
    get composerDraft() { return composerDraft; },
    setComposerDraft: update => { composerDraft = typeof update === 'function' ? update(composerDraft) : update; },
    composerSignal: 0,
    async uploadMedia() { return { mediaId: 'media-uploaded-1', url: '/api/media/media-uploaded-1/content/tiny.png', name: 'tiny.png', type: 'image' }; },
    async createTypedPost(body, key) {
      calls.push({ body, key });
      const next = queue.shift();
      if (typeof next === 'function') return next(body, key);
      if (next instanceof Error) throw next;
      return next ?? { postId: 'post-new', postType: body.postType, visibility: body.visibility, placeId: body.placeId, publishStatus: 'PUBLISHED', editCount: 0, version: 1 };
    },
  };
  const jsx = (type, props, key) => ({ type, props, key });
  const fallback = new Proxy({}, { get: (_target, name) => `x:${String(name)}` });
  const requireModule = name => name === 'react' ? hooks
      : name === 'react/jsx-runtime' ? { jsx, jsxs: jsx, Fragment: 'fragment' }
      : name.includes('api-client') ? { ApiError, SessionChangedError }
      : name.includes('motion/react') ? { motion: new Proxy({}, { get: () => 'motion' }), MotionConfig: 'motion-config' }
      : name.includes('lucide-react') ? new Proxy({}, { get: (_t, icon) => `icon:${String(icon)}` })
      : name.includes('ui/dropdown-menu') ? {
        DropdownMenu: 'dropdown',
        DropdownMenuTrigger: 'dropdown-trigger',
        DropdownMenuContent: 'dropdown-content',
        DropdownMenuRadioGroup: 'radio-group',
        DropdownMenuRadioItem: 'radio-item',
      }
      : name.includes('ui/popover') ? { Popover: 'popover', PopoverContent: 'popover-content', PopoverTrigger: 'popover-trigger' }
      : name.includes('ui/dialog') ? fallback
      : name.includes('ui/') ? new Proxy({}, { get: () => 'ui' })
      : name.includes('social-provider') ? { useSocial: () => social }
      : name.includes('place-target-picker') ? { PlaceTargetPicker: 'place-target-picker' }
      : name.includes('deep-review-section') ? { DeepReviewSection: 'deep-review' }
      : name.includes('review-ai-assist') ? { ReviewAiAssist: 'review-ai-assist' }
      : name.includes('review-assist-api') ? { suggestScores: async () => suggestedScores }
      : name.includes('lib/data') ? data
      : name.includes('lib/i18n') ? i18n
      : name.includes('lib/adapters') ? adapters
      : name.includes('place-contract') ? placeContract
      : name.includes('place-post-contract') ? postContract
      : fallback;
  function load(component) {
    const exports = {};
    runInNewContext(ts.transpileModule(readFileSync(new URL(`../src/components/${component}.tsx`, import.meta.url), 'utf8'),
      { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText, {
      exports, Error, URL: { createObjectURL: file => `blob:${file.name}`, revokeObjectURL() {} }, setTimeout, clearTimeout, AbortController,
      window: { crypto: { randomUUID: (() => { let n = 0; return () => `key-${++n}`; })() } },
      require: requireModule,
    });
    return exports;
  }
  const { Composer } = load('composer');
  const { ReviewAiAssist } = suggestedScores ? load('review-ai-assist') : {};
  const { DeepReviewSection } = suggestedScores ? load('deep-review-section') : {};
  function flatten(tree) { return Array.isArray(tree) ? tree.flatMap(flatten) : tree && typeof tree === 'object' ? [tree, ...flatten(tree.props?.children)] : []; }
  function renderComponent(component, props, componentSlots) {
    slots = componentSlots;
    cursor = 0;
    return flatten(component(props));
  }
  function textOf(node) {
    const parts = [];
    const walk = value => {
      if (typeof value === 'string' || typeof value === 'number') parts.push(String(value));
      else if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === 'object') walk(value.props?.children);
    };
    walk(node.props?.children);
    return parts.join(' ');
  }
  let isVisible = true;
  const h = {
    calls, toasts,
    get draft() { return composerDraft; },
    setSignal(next) { social.composerSignal = next; },
    render(visible = isVisible) {
      isVisible = visible;
      nodes = renderComponent(Composer, { visible }, composerSlots);
      const assist = nodes.find(node => node.type === 'review-ai-assist');
      if (assist && ReviewAiAssist) {
        nodes.push(...renderComponent(ReviewAiAssist, assist.props, assistSlots));
      }
      const section = nodes.find(node => node.type === 'deep-review');
      if (section && DeepReviewSection) {
        nodes.push(...renderComponent(DeepReviewSection, section.props, sectionSlots));
      }
      for (const run of effects.splice(0)) run();
      return nodes;
    },
    node(predicate) { return nodes.find(predicate); },
    byId(id) { return nodes.find(node => node.props?.id === id); },
    list(predicate) { return nodes.filter(predicate); },
    button(label) {
      const node = nodes.find(node => node.type === 'ui' && textOf(node) === label);
      assert.ok(node, `missing ${label} button`);
      return node;
    },
    alerts() { return nodes.filter(node => node.props?.role === 'alert').map(textOf); },
    statuses() { return nodes.filter(node => node.props?.role === 'status').map(textOf); },
    click(id) { const node = h.byId(id); assert.ok(node, `missing #${id}`); node.props.onClick({ detail: 1 }); h.render(); },
    type(value) { h.byId('shareTextInput').props.onChange({ target: { value } }); h.render(); },
    selectTarget(target) { nodes.find(node => node.type === 'place-target-picker').props.onSelect(target); h.render(); },
    async send() { h.byId('sendPostBtn').props.onClick(); await settle(); h.render(); },
  };
  h.render(); h.render();
  return h;
}

test('AC1: missing target or REVIEW without stars blocks the submit with field alerts and no network call', async () => {
  const h = composerHarness();
  h.click('composerToggle');
  h.type('Bài viết chưa gắn địa điểm');
  await h.send();
  assert.equal(h.calls.length, 0, 'no POST without a Place or Proposal');
  assert.ok(h.alerts().some(text => /địa điểm hoặc đề xuất/.test(text)));

  h.selectTarget({ kind: 'place', place: ACTIVE_PLACE });
  h.click('postTypeTabREVIEW');
  await h.send();
  assert.equal(h.calls.length, 0, 'REVIEW requires an integer authorScore');
  assert.ok(h.alerts().some(text => /số sao nguyên/.test(text)), h.alerts().join(' | '));
});

test('AC2: audience options are only Public and Friends, and SHARE never sends a review object', async () => {
  const h = composerHarness();
  h.click('composerToggle');
  const options = h.list(node => node.type === 'radio-item').map(node => node.props.value);
  assert.deepEqual(options, ['Public', 'Friends'], 'legacy "Only Me" is gone from the composer');

  h.type('Ghé quán');
  h.selectTarget({ kind: 'place', place: ACTIVE_PLACE });
  await h.send();
  assert.equal(h.calls.length, 1);
  const body = copy(h.calls[0].body);
  assert.equal('review' in body, false, 'SHARE payload must not contain review');
  assert.equal(body.postType, 'SHARE');
  assert.equal(body.placeId, 'place-1');
  assert.equal(body.visibility, 'PUBLIC');
  assert.ok(typeof h.calls[0].key === 'string' && h.calls[0].key.length > 0, 'POST carries an Idempotency-Key');
  assert.equal(h.draft.text, '', 'draft clears after a published post');
});

test('AC1 / Review Focus #2: REVIEW sends authorScore with attributes; retry reuses the key and editing rotates it', async () => {
  let attempt = 0;
  const h = composerHarness({
    responses: [
      () => { attempt++; throw new ApiError('Fixture: POST /api/posts failed', 500); },
      () => { attempt++; throw new ApiError('Fixture: POST /api/posts failed', 500); },
    ],
  });
  h.click('composerToggle');
  h.click('postTypeTabREVIEW');
  h.type('Quán ngon, yên tĩnh');
  h.selectTarget({ kind: 'place', place: ACTIVE_PLACE });
  h.node(node => node.type === 'deep-review').props.onChange([{ attributeId: 'drink-quality', score: 5 }, { attributeId: 'quiet-space', score: null }]);
  h.render();
  h.list(node => node.props?.['data-author-score'] === 4)[0].props.onClick();
  h.render();

  await h.send();
  assert.equal(attempt, 1);
  assert.ok(h.alerts().some(text => /tạm gián đoạn/.test(text)), 'a 500 reads as a temporary service failure');
  assert.ok(!h.alerts().some(text => text.includes('Fixture')), 'raw server text stays hidden');
  assert.equal(h.draft.text, 'Quán ngon, yên tĩnh', 'failed submit keeps the draft');

  await h.send();
  assert.equal(h.calls.length, 2);
  assert.equal(h.calls[1].key, h.calls[0].key, 'identical retry reuses the same Idempotency-Key');
  assert.equal(attempt, 2);
  const reviewBody = copy(h.calls[1].body);
  assert.deepEqual(reviewBody.review, { authorScore: 4, attributes: [{ attributeId: 'drink-quality', score: 5 }] });
  assert.equal(reviewBody.postType, 'REVIEW');

  h.type('Quán ngon, yên tĩnh, giá hợp lý');
  h.selectTarget({ kind: 'place', place: ACTIVE_PLACE });
  h.node(node => node.type === 'deep-review').props.onChange([]);
  h.render();
  const scoreFour = h.list(node => node.props?.['data-author-score'] === 4)[0];
  assert.equal(scoreFour.props['aria-pressed'], true, 'authorScore survives a failed submit');
  await h.send();
  assert.equal(h.calls.length, 3);
  assert.notEqual(h.calls[2].key, h.calls[0].key, 'editing the payload rotates the key');
});

test('AC1: PENDING_PLACE creation shows a pending notice and never claims a published post', async () => {
  const h = composerHarness({
    responses: [{
      postId: 'post-pending', postType: 'REVIEW', placeProposalId: 'proposal-1', visibility: 'FRIENDS',
      publishStatus: 'PENDING_PLACE', editCount: 0, version: 1,
    }],
  });
  h.click('composerToggle');
  h.click('postTypeTabREVIEW');
  h.type('Bài chờ duyệt địa điểm');
  h.selectTarget({
    kind: 'proposal',
    proposal: {
      id: 'proposal-1', status: 'PENDING', name: 'Quán chờ duyệt', primaryCategoryId: 'cafe',
      imageIds: ['media-1'], address: '12 Lê Lợi', latitude: 10.77, longitude: 106.7, createdAt: '2026-11-23T00:00:00Z',
    },
  });
  h.list(node => node.props?.['data-author-score'] === 5)[0].props.onClick();
  h.render();
  await h.send();
  const body = copy(h.calls[0].body);
  assert.equal(body.placeProposalId, 'proposal-1');
  assert.equal('placeId' in body, false);
  assert.ok(h.statuses().some(text => /chờ duyệt địa điểm/.test(text)), h.statuses().join(' | '));
  assert.ok(h.toasts.some(text => /chờ duyệt/.test(text)));
  assert.equal(h.alerts().length, 0);
});

test('AC1: a media-only post uploads first and sends mediaIds from POST /api/media/upload', async () => {
  const h = composerHarness();
  h.click('composerToggle');
  h.selectTarget({ kind: 'place', place: ACTIVE_PLACE });
  const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'tiny.png', { type: 'image/png' });
  h.byId('imageAttachmentInput').props.onChange({ target: { files: [file], value: '' } });
  h.render();
  await h.send();
  assert.equal(h.calls.length, 1, 'media-only post passes content-or-media validation');
  const body = copy(h.calls[0].body);
  assert.deepEqual(body.mediaIds, ['media-uploaded-1']);
  assert.equal('content' in body, false);
});

test('AC3 / AT-06/07: adapters refuse ANONYMOUS_READ_ONLY projections from Feed or Profile hydration', () => {
  const anonymous = adapters.toPost({
    id: 'post-anon', authorId: 'user-2', content: 'Ẩn danh', postType: 'REVIEW',
    placeId: 'place-1', publishStatus: 'PUBLISHED', accessMode: 'ANONYMOUS_READ_ONLY', authorDisplay: 'Người dùng ẩn danh',
  }, [], 'user-1');
  assert.equal(anonymous, null, 'anonymous place projection must never hydrate into Feed state');

  assert.equal(adapters.normalizePostDto({ postId: 'p-full', author: { id: 'user-2' }, postType: 'SHARE' }).id, 'p-full');
  assert.equal(adapters.normalizePostDto({ content: 'no ids' }), null);
  const typed = adapters.toPost(adapters.normalizePostDto({ postId: 'p-full', author: { id: 'user-2', displayName: 'Bạn' }, postType: 'REVIEW', placeId: 'place-1', review: { authorScore: 5 } }), [], 'user-1');
  assert.equal(typed.id, 'p-full');
  assert.equal(typed.authorId, 'user-2');
  assert.equal(typed.authorScore, 5);

  const full = adapters.toPost({
    id: 'post-full', authorId: 'user-2', content: 'Công khai', postType: 'REVIEW', placeId: 'place-1',
    publishStatus: 'PUBLISHED', version: 2, accessMode: 'FULL', review: { authorScore: 4 },
  }, [], 'user-1');
  assert.equal(full.postType, 'REVIEW');
  assert.equal(full.placeId, 'place-1');
  assert.equal(full.authorScore, 4);
  assert.equal(full.version, 2);
});

// --- SE214-27 deep review fixes -------------------------------------------------

test('Critical #1: PB-02 PostFull hydrates visibility and publishedAt without legacy fields', () => {
  const dto = adapters.normalizePostDto({
    postId: 'post-full-1', postType: 'SHARE', visibility: 'FRIENDS', placeId: 'place-1',
    publishStatus: 'PUBLISHED', publishedAt: '2026-11-23T08:00:00Z', accessMode: 'FULL', version: 1,
    author: { id: 'user-2', displayName: 'Ngọc Hà' }, content: 'Chia sẻ quán',
  });
  const post = adapters.toPost(dto, [], 'user-2');
  assert.equal(post.audience, 'Friends', 'visibility drives audience when privacy is absent');
  assert.ok(post.time.length > 0, 'publishedAt drives the timestamp when createdAt is absent');
  assert.equal(post.author, 'Ngọc Hà');
  assert.equal(postContract.canUpgradeVisibility(post), true, 'a FRIENDS PostFull with version is upgradeable');
});

test('Critical #3: a 404 while creating a post is a place error, not "PATCH unsupported"', () => {
  const missing = postContract.mapTypedPostError(new ApiError('Place not found', 404, 'PLACE_NOT_FOUND'), 'create');
  assert.match(missing, /địa điểm/i);
  assert.doesNotMatch(missing, /Máy chủ chưa hỗ trợ/i);

  const payload = postContract.mapTypedPostError(new ApiError('bad', 422, 'INVALID_POST_PAYLOAD'), 'create');
  assert.match(payload, /không hợp lệ/i, payload);

  assert.match(postContract.mapTypedPostError(new ApiError('plain 404', 404), 'create'), /không gửi được|không tìm thấy/i);
  assert.match(postContract.mapTypedPostError(new ApiError('plain 404', 404), 'visibility'), /Máy chủ chưa hỗ trợ/i);
  assert.match(postContract.mapTypedPostError(new ApiError('plain 501', 501), 'visibility'), /Máy chủ chưa hỗ trợ/i);
});

test('Important #4: opening the composer for another category clears attributes and drops a locked REVIEW tab', () => {
  const cafeTarget = { kind: 'place', place: ACTIVE_PLACE };
  const foodPlace = { ...ACTIVE_PLACE, id: 'place-2', primaryCategoryId: 'restaurant-food' };
  const closedPlace = { ...ACTIVE_PLACE, id: 'place-3', businessStatus: 'TEMPORARILY_CLOSED' };
  const draft = { text: 'Đánh giá', attachments: [], audience: null, postType: 'REVIEW', target: cafeTarget, authorScore: 4, attributes: [{ attributeId: 'drink-quality', score: 4 }] };

  const same = postContract.openComposerDraftForPlace({ ...draft }, ACTIVE_PLACE);
  assert.deepEqual(copy(same.attributes), [{ attributeId: 'drink-quality', score: 4 }], 'same category keeps answers');

  const changed = postContract.openComposerDraftForPlace({ ...draft }, foodPlace);
  assert.deepEqual(copy(changed.attributes), [], 'a different primaryCategoryId resets attributes');
  assert.equal(changed.target.place.id, 'place-2');

  const shut = postContract.openComposerDraftForPlace({ ...draft }, closedPlace);
  assert.equal(shut.postType, 'SHARE', 'TEMPORARILY_CLOSED cannot stay on the locked REVIEW tab');
  assert.equal(shut.authorScore, null);
});

test('Important #7 / Minor #10: IDEMPOTENCY_KEY_REUSED rotates the key and the toast is Vietnamese', async () => {
  const h = composerHarness({
    responses: [
      () => { throw new ApiError('Idempotency key reused with a different body', 409, 'IDEMPOTENCY_KEY_REUSED'); },
      () => ({ postId: 'post-new', postType: 'SHARE', visibility: 'PUBLIC', placeId: 'place-1', publishStatus: 'PUBLISHED', editCount: 0, version: 1 }),
      () => { throw new ApiError('Place is permanently closed', 409, 'PLACE_CLOSED'); },
    ],
  });
  h.click('composerToggle');
  h.type('Chia sẻ quán');
  h.selectTarget({ kind: 'place', place: ACTIVE_PLACE });
  await h.send();
  const firstKey = h.calls[0].key;
  await h.send();
  assert.equal(h.calls.length, 2, 'the retry reaches the server instead of deadlocking');
  assert.notEqual(h.calls[1].key, firstKey, 'a reused key is rotated before the retry');

  h.type('Quán đóng cửa rồi');
  h.selectTarget({ kind: 'place', place: ACTIVE_PLACE });
  await h.send();
  assert.ok(h.alerts().some(text => /đã đóng cửa/i.test(text)), h.alerts().join(' | '));
  assert.ok(!h.toasts.some(text => /đã đóng cửa/i.test(text)), 'the inline error is not repeated as a toast');
});

test('Minor #9: the deep review section is not rendered before a Place is chosen', async () => {
  const h = composerHarness();
  h.click('composerToggle');
  h.click('postTypeTabREVIEW');
  assert.equal(h.node(node => node.type === 'deep-review'), undefined, 'no category, no attribute rows');

  h.selectTarget({ kind: 'place', place: ACTIVE_PLACE });
  assert.ok(h.node(node => node.type === 'deep-review'), 'a category brings the section back');
});

test('SE214-98: composer resets assist results with draft inputs and shares the existing review rows', () => {
  const h = composerHarness();
  const assist = () => h.node(node => node.type === 'review-ai-assist');
  const deepReview = () => h.node(node => node.type === 'deep-review');
  h.click('composerToggle');
  assert.equal(assist(), undefined, 'SHARE has no review assistant');

  h.click('postTypeTabREVIEW');
  assert.equal(assist().props.placeId, null);
  const noPlaceKey = assist().key;
  h.selectTarget({ kind: 'place', place: ACTIVE_PLACE });
  assert.equal(assist().props.placeId, ACTIVE_PLACE.id);
  assert.notEqual(assist().key, noPlaceKey);

  const noTextKey = assist().key;
  h.type('Quán ồn nhưng cà phê ngon');
  assert.notEqual(assist().key, noTextKey);
  const publicKey = assist().key;
  assert.equal(assist().props.friends, false);
  h.node(node => node.type === 'radio-group').props.onValueChange('Friends');
  h.render();
  assert.equal(assist().props.friends, true);
  assert.notEqual(assist().key, publicKey);

  const rows = [{ attributeId: 'quiet-space', score: null }];
  deepReview().props.onChange(rows);
  h.render();
  assert.equal(assist().props.rows, rows);
  assist().props.onChange([{ attributeId: 'quiet-space', score: 1 }]);
  h.render();
  assert.equal(deepReview().props.rows[0].score, 1);
  assert.equal(h.calls.length, 0, 'applying scores never publishes');

  assist().props.onUnavailable();
  h.type('Đã sửa bản nháp');
  assert.equal(assist().props.unavailable, true, '503 stays visible after editing the draft');
});

test('SE214-98: applying all AI scores opens the collapsed deep review with exactly the suggested rows', async () => {
  const h = composerHarness({
    draft: { text: 'Quán ồn nhưng cà phê ngon', postType: 'REVIEW', target: { kind: 'place', place: ACTIVE_PLACE } },
    suggestedScores: [
      { attributeId: 'quiet-space', attributeName: 'Không gian yên tĩnh', suggestedScore: 1, evidence: 'Quán ồn' },
      { attributeId: 'drink-quality', attributeName: 'Chất lượng đồ uống', suggestedScore: 5, evidence: 'cà phê ngon' },
    ],
  });
  h.click('composerToggle');
  await h.button('AI gợi ý').props.onClick();
  h.render();
  assert.equal(h.byId('deepReviewToggle').props['aria-expanded'], false);
  assert.deepEqual(h.draft.attributes, []);

  h.button('Áp dụng tất cả').props.onClick();
  h.render();
  assert.equal(h.byId('deepReviewToggle').props['aria-expanded'], true);
  assert.deepEqual(copy(h.draft.attributes), [
    { attributeId: 'quiet-space', score: 1 },
    { attributeId: 'drink-quality', score: 5 },
  ]);
  assert.equal(h.list(node => node.props?.['data-attribute-id']).length, 2);

  h.click('minimizeComposer');
  h.click('composerToggle');
  assert.equal(h.byId('deepReviewToggle').props['aria-expanded'], false);
});

test('Minor #11: more than 20 media attachments are rejected before any upload', async () => {
  const errors = postContract.validateTypedPostDraft({
    postType: 'SHARE', target: { kind: 'place', place: ACTIVE_PLACE }, visibility: 'PUBLIC', content: 'x',
    mediaIds: Array.from({ length: 21 }, (_, index) => `media-${index}`), authorScore: null, attributes: [],
  });
  assert.ok(errors?.mediaIds, 'mediaIds above the PB-02 limit are a field error');
  assert.match(errors.mediaIds, /20/);
});

test('PR #60 review: publishing REVIEW with unrated attributes succeeds, omits them, and informs user', async () => {
  const h = composerHarness({
    responses: [
      { postId: 'post-rev-1', postType: 'REVIEW', visibility: 'PUBLIC', placeId: 'place-1', publishStatus: 'PUBLISHED', editCount: 0, version: 1 },
      { postId: 'post-rev-2', postType: 'REVIEW', visibility: 'FRIENDS', placeProposalId: 'proposal-2', publishStatus: 'PENDING_PLACE', editCount: 0, version: 1 },
    ],
  });
  h.click('composerToggle');
  h.click('postTypeTabREVIEW');
  h.type('Đánh giá có thuộc tính bỏ trống');
  h.selectTarget({ kind: 'place', place: ACTIVE_PLACE });
  h.node(node => node.type === 'deep-review').props.onChange([
    { attributeId: 'drink-quality', score: 5 },
    { attributeId: 'quiet-space', score: null },
  ]);
  h.render();
  h.list(node => node.props?.['data-author-score'] === 4)[0].props.onClick();
  h.render();

  await h.send();
  assert.equal(h.calls.length, 1);
  assert.deepEqual(copy(h.calls[0].body.review), {
    authorScore: 4,
    attributes: [{ attributeId: 'drink-quality', score: 5 }],
  });
  assert.ok(h.toasts.some(text => /đã bỏ qua 1 thuộc tính chưa chấm sao/.test(text)), h.toasts.join(' | '));

  h.click('postTypeTabREVIEW');
  h.type('Đánh giá đề xuất có 2 mục bỏ trống');
  h.selectTarget({
    kind: 'proposal',
    proposal: {
      id: 'proposal-2', status: 'PENDING', name: 'Quán mới', primaryCategoryId: 'cafe',
      imageIds: ['media-1'], address: '12 Lê Lợi', latitude: 10.77, longitude: 106.7, createdAt: '2026-11-23T00:00:00Z',
    },
  });
  h.node(node => node.type === 'deep-review').props.onChange([
    { attributeId: 'drink-quality', score: null },
    { attributeId: 'quiet-space', score: null },
  ]);
  h.render();
  h.list(node => node.props?.['data-author-score'] === 3)[0].props.onClick();
  h.render();

  await h.send();
  assert.equal(h.calls.length, 2);
  assert.deepEqual(copy(h.calls[1].body.review), { authorScore: 3 });
  assert.ok(h.statuses().some(text => /đã bỏ qua 2 thuộc tính chưa chấm sao/.test(text)), h.statuses().join(' | '));
});

test('composerSignal expands the dock once per signal and does not re-expand on visible transitions', async () => {
  const flushTimer = () => new Promise(resolve => setTimeout(resolve, 10));
  const h = composerHarness();
  assert.equal(h.byId('composerToggle').props['aria-expanded'], false);

  h.setSignal(1);
  h.render(true);
  await flushTimer();
  h.render(true);
  assert.equal(h.byId('composerToggle').props['aria-expanded'], true, 'new signal expands the dock');

  h.click('minimizeComposer');
  assert.equal(h.byId('composerToggle').props['aria-expanded'], false, 'user minimizes the dock');

  h.render(false);
  h.render(true);
  await flushTimer();
  h.render(true);
  assert.equal(h.byId('composerToggle').props['aria-expanded'], false, 'same signal must not re-expand after visible toggles');

  h.setSignal(2);
  h.render(true);
  await flushTimer();
  h.render(true);
  assert.equal(h.byId('composerToggle').props['aria-expanded'], true, 'incremented signal expands the dock again');
});

test('Review Focus #3: plain Enter and IME Ctrl+Enter never submit; Ctrl+Enter / Cmd+Enter submits valid draft', async () => {
  const h = composerHarness();
  h.click('composerToggle');
  h.type('Dòng đầu tiên của đánh giá');
  h.selectTarget({ kind: 'place', place: ACTIVE_PLACE });

  let prevented = false;
  h.byId('shareTextInput').props.onKeyDown({
    key: 'Enter',
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    nativeEvent: { isComposing: false, keyCode: 13 },
    preventDefault() { prevented = true; },
  });
  await settle();
  h.render();
  assert.equal(prevented, false, 'plain Enter must not preventDefault');
  assert.equal(h.calls.length, 0, 'plain Enter must never auto-submit');

  h.byId('shareTextInput').props.onKeyDown({
    key: 'Enter',
    ctrlKey: true,
    metaKey: false,
    shiftKey: false,
    nativeEvent: { isComposing: true, keyCode: 229 },
    preventDefault() { prevented = true; },
  });
  await settle();
  h.render();
  assert.equal(h.calls.length, 0, 'IME composition Ctrl+Enter must never submit');

  h.byId('shareTextInput').props.onKeyDown({
    key: 'Enter',
    ctrlKey: true,
    metaKey: false,
    shiftKey: false,
    nativeEvent: { isComposing: false, keyCode: 13 },
    preventDefault() { prevented = true; },
  });
  await settle();
  h.render();
  assert.equal(prevented, true, 'Ctrl+Enter prevents default newline and submits');
  assert.equal(h.calls.length, 1, 'Ctrl+Enter submits valid draft');
});

test('Composer localizes button, hint, and change-place aria-label in VI and EN', () => {
  const vi = composerHarness({ locale: 'vi' });
  vi.click('composerToggle');
  vi.selectTarget({ kind: 'place', place: ACTIVE_PLACE });
  assert.ok(vi.node(n => String(n.props?.['aria-label'] ?? '').startsWith('Đổi địa điểm:')));

  const en = composerHarness({ locale: 'en' });
  en.click('composerToggle');
  en.selectTarget({ kind: 'place', place: ACTIVE_PLACE });
  assert.ok(en.node(n => String(n.props?.['aria-label'] ?? '').startsWith('Change place:')));
});

test('SE214-51: selecting TEMPORARILY_CLOSED Place switches REVIEW -> SHARE, disables #postTypeTabREVIEW, and shows status notice', () => {
  const h = composerHarness({ locale: 'en' });
  h.click('composerToggle');
  h.click('postTypeTabREVIEW');
  assert.equal(h.draft.postType, 'REVIEW');
  h.selectTarget({ kind: 'place', place: { ...ACTIVE_PLACE, businessStatus: 'TEMPORARILY_CLOSED' } });
  assert.equal(h.draft.postType, 'SHARE', 'switches REVIEW -> SHARE on TEMPORARILY_CLOSED');
  assert.equal(h.draft.authorScore, null);
  assert.equal(h.byId('postTypeTabREVIEW')?.props?.disabled, true);
  assert.equal(Boolean(h.byId('sendPostBtn')?.props?.disabled), false, 'SHARE submit stays enabled on TEMPORARILY_CLOSED');
  const notice = h.node(n => n.props?.['data-testid'] === 'composer-closure-notice');
  assert.ok(notice, 'composer-closure-notice rendered');
  assert.equal(notice.props.role, 'status');
});

test('SE214-51: selecting PERMANENTLY_CLOSED or RELOCATED Place disables #postTypeTabREVIEW and #sendPostBtn with role="alert" notice', () => {
  for (const status of ['PERMANENTLY_CLOSED', 'RELOCATED']) {
    const h = composerHarness({ locale: 'vi' });
    h.click('composerToggle');
    h.selectTarget({ kind: 'place', place: { ...ACTIVE_PLACE, businessStatus: status } });
    assert.equal(h.byId('postTypeTabREVIEW')?.props?.disabled, true);
    assert.equal(h.byId('sendPostBtn')?.props?.disabled, true);
    const notice = h.node(n => n.props?.['data-testid'] === 'composer-closure-notice');
    assert.ok(notice, `${status} renders composer-closure-notice`);
    assert.equal(notice.props.role, 'alert');
  }
});
