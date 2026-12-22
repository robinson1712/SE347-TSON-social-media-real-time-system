import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';
import { ApiError, SessionChangedError } from '../src/lib/api-client.ts';
import * as adapters from '../src/lib/adapters.ts';
import * as i18n from '../src/lib/i18n.ts';
import * as placeContract from '../src/lib/place-contract.ts';
import * as postContract from '../src/lib/place-post-contract.ts';
import * as savedContract from '../src/lib/saved-contract.ts';
import * as socialContract from '../src/lib/social-relationship-contract.ts';

function typedEditHarness({
  post,
  placesById = {},
  locale = 'vi',
  loadPost,
  refreshPlaceSummary,
  editSharePost,
  editReviewPost,
  uploadMedia,
} = {}) {
  const slots = [];
  const effects = [];
  const toasts = [];
  const shareEdits = [];
  const reviewEdits = [];
  const loadedPosts = [];
  const refreshedPlaces = [];
  let cursor = 0;
  let nodes = [];
  let keySeq = 0;

  // Strictly ONLY useState, useRef, useEffect (Review Focus #5)
  const hooks = {
    useRef: initial => {
      const i = cursor++;
      return (slots[i] ??= { current: initial });
    },
    useState: initial => {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [
        slots[i],
        value => {
          slots[i] = typeof value === 'function' ? value(slots[i]) : value;
        },
      ];
    },
    useEffect: (callback, deps) => {
      const i = cursor++;
      const old = slots[i];
      if (!old || !deps || deps.some((v, idx) => !Object.is(v, old.deps?.[idx]))) {
        slots[i] = { deps, cleanup: old?.cleanup };
        effects.push(() => {
          slots[i].cleanup?.();
          slots[i].cleanup = callback();
        });
      }
    },
  };

  const social = {
    session: { accountId: 'viewer-1' },
    people: [{ id: 'viewer-1', name: 'Viewer', avatar: '', bio: '', location: '' }],
    self: { id: 'viewer-1', name: 'Viewer', avatar: '', bio: '', location: '' },
    locale,
    placesById,
    reviewRatingRevisions: {},
    reactToPost: async () => {},
    setPreview: () => {},
    saved: [],
    toggleSave: async () => {},
    setToast: msg => toasts.push(msg),
    deletePost: async () => {},
    friends: [],
    sharePost: async () => {},
    editPost: async () => {},
    editComment: async () => {},
    deleteComment: async () => {},
    reportPost: async () => {},
    addComment: async () => {},
    loadComments: async () => {},
    upgradePostVisibility: async () => {},
    loadPost: async id => {
      loadedPosts.push(id);
      return loadPost ? loadPost(id) : post;
    },
    refreshPlaceSummary: async id => {
      refreshedPlaces.push(id);
      return refreshPlaceSummary ? refreshPlaceSummary(id) : (placesById[id] ?? null);
    },
    editSharePost: async (id, body, key) => {
      shareEdits.push({ id, body, key });
      if (editSharePost) return editSharePost(id, body, key);
      return { postId: id, postType: 'SHARE', editCount: (post.editCount ?? 0) + 1, remainingEdits: 1, version: (post.version ?? 1) + 1, content: body.content ?? post.text, mediaUrls: [] };
    },
    editReviewPost: async (id, body, key) => {
      reviewEdits.push({ id, body, key });
      if (editReviewPost) return editReviewPost(id, body, key);
      return { reviewId: id, postId: id, editCount: (post.editCount ?? 0) + 1, remainingEdits: 1, version: (post.version ?? 1) + 1, ratingRecalculation: 'NOT_NEEDED' };
    },
    uploadMedia: uploadMedia || (async file => ({ url: `/api/media/uploaded-1/content/${file.name}`, mediaId: 'uploaded-1', name: file.name, type: 'image' })),
    submitCommunityRating: async () => ({ reviewId: post.id, authorScore: 5, communityCount: 1, communityAverage: 5, reviewScore: 5, weight: 2, myScore: 5, summaryVersion: 2 }),
  };

  const exports = {};
  const jsx = (type, props) => ({ type, props });
  const fallback = new Proxy({}, { get: (_t, k) => String(k) });
  runInNewContext(
    ts.transpileModule(readFileSync(new URL('../src/components/post-card.tsx', import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    }).outputText,
    {
      exports,
      Error,
      URL,
      Set,
      Map,
      Object,
      Array,
      Promise,
      setTimeout,
      clearTimeout,
      AbortController,
      window: { crypto: { randomUUID: () => `edit-key-${++keySeq}` }, location: { origin: 'http://localhost' } },
      navigator: { clipboard: { writeText: async () => {} } },
      require: name => {
        if (name === 'react') return hooks;
        if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'fragment' };
        if (name === 'next/link') return { default: 'a' };
        if (name.includes('motion/react')) return { motion: new Proxy({}, { get: () => 'motion' }), AnimatePresence: 'animate-presence' };
        if (name.includes('lucide-react')) return new Proxy({}, { get: (_t, icon) => `icon:${String(icon)}` });
        if (name.includes('api-client')) return { ApiError, SessionChangedError };
        if (name.includes('ui/dropdown-menu')) return { DropdownMenu: 'dropdown', DropdownMenuTrigger: 'dropdown-trigger', DropdownMenuContent: 'dropdown-content', DropdownMenuItem: 'dropdown-item' };
        if (name.includes('ui/dialog')) return { Dialog: 'dialog', DialogContent: 'dialog-content', DialogDescription: 'dialog-description', DialogHeader: 'dialog-header', DialogTitle: 'dialog-title' };
        if (name.includes('ui/popover')) return { Popover: 'popover', PopoverContent: 'popover-content', PopoverTrigger: 'popover-trigger' };
        if (name.includes('ui/button')) return { Button: 'button' };
        if (name.includes('ui/input')) return { Input: 'input' };
        if (name.includes('ui/textarea')) return { Textarea: 'textarea' };
        if (name.includes('social-provider')) return { useSocial: () => social };
        if (name.includes('app-shell')) return { useSpatialFocus: () => ({ activePlaceId: null, setActivePlaceId() {} }) };
        if (name.includes('secure-media')) return { SecureImage: 'secure-image', SecureVideo: 'secure-video' };
        if (name.includes('review-community-rating')) return { ReviewCommunityRating: 'review-community-rating' };
        if (name.includes('deep-review-section')) return { DeepReviewSection: 'deep-review-section' };
        if (name.includes('lib/adapters')) return adapters;
        if (name.includes('lib/i18n')) return i18n;
        if (name.includes('place-contract')) return placeContract;
        if (name.includes('place-post-contract')) return { ...postContract, createIdempotencyKey: () => `edit-key-${++keySeq}` };
        if (name.includes('saved-contract')) return savedContract;
        if (name.includes('social-relationship-contract')) return socialContract;
        return fallback;
      },
    },
  );

  function flatten(tree) {
    return Array.isArray(tree)
      ? tree.flatMap(flatten)
      : tree && typeof tree === 'object'
        ? [tree, ...flatten(tree.props?.children)]
        : [];
  }
  function textOf(node) {
    const parts = [];
    const walk = v => {
      if (typeof v === 'string' || typeof v === 'number') parts.push(String(v));
      else if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') walk(v.props?.children);
    };
    walk(node?.props?.children);
    return parts.join(' ');
  }
  async function flush() {
    for (let i = 0; i < 30; i++) await Promise.resolve();
  }

  const h = {
    toasts,
    shareEdits,
    reviewEdits,
    loadedPosts,
    refreshedPlaces,
    render() {
      cursor = 0;
      nodes = flatten(exports.PostCard({ post }));
      for (const run of effects.splice(0)) run();
      return nodes;
    },
    find(pred) {
      return nodes.find(pred);
    },
    list(pred) {
      return nodes.filter(pred);
    },
    alerts() {
      return nodes.filter(n => n.props?.role === 'alert').map(textOf);
    },
    async openEdit() {
      const item = nodes.find(n => n.type === 'dropdown-item' && n.props?.['data-menu-action'] === 'edit');
      assert.ok(item, 'edit menu item exists');
      assert.equal(Boolean(item.props.disabled), false, 'edit menu item is enabled');
      item.props.onSelect();
      await flush();
      h.render();
    },
    async submitEdit() {
      const form = nodes.find(n => n.type === 'form' && n.props?.['data-testid'] === 'typed-edit-form');
      assert.ok(form, 'typed edit form exists');
      form.props.onSubmit({ preventDefault() {} });
      await flush();
      h.render();
    },
  };
  h.render();
  return h;
}

const activePlace = {
  id: 'place-1',
  name: 'Cà phê Góc Sân',
  primaryCategoryId: 'cafe',
  secondaryCategoryIds: [],
  businessStatus: 'ACTIVE',
  recordStatus: 'ACTIVE',
  location: { address: '227 NVC', latitude: 10.77, longitude: 106.66 },
};

const sharePost = overrides => ({
  id: 'share-1',
  authorId: 'viewer-1',
  author: 'Viewer',
  text: 'Khoảnh khắc đầu tiên',
  theme: 'blue',
  time: 'vừa xong',
  likes: 0,
  comments: [],
  audience: 'Public',
  own: true,
  postType: 'SHARE',
  placeId: 'place-1',
  publishStatus: 'PUBLISHED',
  version: 2,
  editCount: 0,
  media: [{ url: '/api/media/m-1/content/pic.png', type: 'image', name: 'pic.png' }],
  ...overrides,
});

const reviewPost = overrides => ({
  id: 'rev-1',
  authorId: 'viewer-1',
  author: 'Viewer',
  text: 'Đánh giá ban đầu',
  theme: 'blue',
  time: 'vừa xong',
  likes: 0,
  comments: [],
  audience: 'Public',
  own: true,
  postType: 'REVIEW',
  placeId: 'place-1',
  publishStatus: 'PUBLISHED',
  version: 2,
  editCount: 0,
  authorScore: 4,
  reviewAttributes: [{ attributeId: 'drink-quality', score: 4 }],
  media: [{ url: '/api/media/m-1/content/pic.png', type: 'image', name: 'pic.png' }],
  ...overrides,
});

test('SHARE edit sends strict { expectedVersion, content?, mediaIds? }, skips no-op, blocks clearing text, and preserves external URLs on content-only edit', async () => {
  // 1. No-op save skips API and shows editNoChanges toast
  const noopH = typedEditHarness({ post: sharePost(), placesById: { 'place-1': activePlace } });
  await noopH.openEdit();
  assert.ok(noopH.find(n => n.props?.['data-testid'] === 'typed-edit-dialog'));
  assert.ok(noopH.find(n => n.props?.['data-testid'] === 'edit-remaining-badge'));
  await noopH.submitEdit();
  assert.equal(noopH.shareEdits.length, 0, 'no-op edit must not send PATCH');
  assert.ok(noopH.toasts.some(t => /Không có thay đổi/i.test(t)));

  // 2. Edit text + remove media + add new file -> strict SHARE payload
  const editH = typedEditHarness({ post: sharePost(), placesById: { 'place-1': activePlace } });
  await editH.openEdit();
  editH.find(n => n.props?.['data-testid'] === 'edit-post-textarea').props.onChange({ target: { value: 'Khoảnh khắc mới' } });
  editH.render();
  editH.find(n => n.props?.['data-remove-edit-media'] === 0).props.onClick();
  editH.render();
  const fileInput = editH.find(n => n.props?.['data-testid'] === 'edit-media-input');
  fileInput.props.onChange({ target: { files: [{ name: 'fresh.png', type: 'image/png', size: 100 }], value: '' } });
  editH.render();
  await editH.submitEdit();
  assert.equal(editH.shareEdits.length, 1);
  assert.deepEqual(
    { ...editH.shareEdits[0].body, mediaIds: Array.from(editH.shareEdits[0].body.mediaIds) },
    { expectedVersion: 2, content: 'Khoảnh khắc mới', mediaIds: ['uploaded-1'] },
  );
  assert.equal('postType' in editH.shareEdits[0].body, false);
  assert.equal('placeId' in editH.shareEdits[0].body, false);
  assert.equal('visibility' in editH.shareEdits[0].body, false);

  // 3. Clearing existing non-blank content is blocked with alert
  const blankH = typedEditHarness({ post: sharePost(), placesById: { 'place-1': activePlace } });
  await blankH.openEdit();
  blankH.find(n => n.props?.['data-testid'] === 'edit-post-textarea').props.onChange({ target: { value: '   ' } });
  blankH.render();
  await blankH.submitEdit();
  assert.equal(blankH.shareEdits.length, 0);
  assert.equal(blankH.alerts().length, 1);

  // 4. Content-only edit on SHARE with legacy external URL omits mediaIds
  const extH = typedEditHarness({
    post: sharePost({ media: [{ url: 'https://cdn.example/legacy.jpg', type: 'image', name: 'legacy.jpg' }] }),
    placesById: { 'place-1': activePlace },
  });
  await extH.openEdit();
  extH.find(n => n.props?.['data-testid'] === 'edit-post-textarea').props.onChange({ target: { value: 'Cập nhật chữ' } });
  extH.render();
  await extH.submitEdit();
  assert.equal(extH.shareEdits.length, 1);
  assert.deepEqual({ ...extH.shareEdits[0].body }, { expectedVersion: 2, content: 'Cập nhật chữ' });
  assert.equal('mediaIds' in extH.shareEdits[0].body, false);
});

test('REVIEW edit updates content, authorScore, and DeepReviewSection attributes and NEVER sends mediaIds', async () => {
  const h = typedEditHarness({ post: reviewPost(), placesById: { 'place-1': activePlace } });
  await h.openEdit();
  h.find(n => n.props?.['data-testid'] === 'edit-post-textarea').props.onChange({ target: { value: 'Quán rất ổn áp' } });
  h.render();
  h.find(n => Number(n.props?.['data-edit-author-score']) === 5).props.onClick();
  h.render();
  const deep = h.find(n => n.type === 'deep-review-section');
  assert.ok(deep, 'REVIEW edit mounts DeepReviewSection');
  assert.equal(deep.props.categoryId, 'cafe');
  deep.props.onChange([{ attributeId: 'drink-quality', score: 5 }]);
  h.render();
  await h.submitEdit();
  assert.equal(h.reviewEdits.length, 1);
  const body = h.reviewEdits[0].body;
  assert.equal(body.expectedVersion, 2);
  assert.equal(body.content, 'Quán rất ổn áp');
  assert.equal(body.authorScore, 5);
  assert.deepEqual(Array.from(body.attributes, a => ({ ...a })), [{ attributeId: 'drink-quality', score: 5 }]);
  assert.equal('mediaIds' in body, false);
  assert.equal('placeId' in body, false);
  assert.equal('visibility' in body, false);
  assert.equal('postType' in body, false);
});

test('opening typed edit hydrates missing editCount/version/reviewAttributes and place category via loadPost + refreshPlaceSummary', async () => {
  const incompleteReview = reviewPost({ editCount: undefined, version: undefined, reviewAttributes: undefined });
  const hydratedReview = reviewPost({ editCount: 1, version: 5, reviewAttributes: [{ attributeId: 'quiet-space', score: 3 }], text: 'Bản mới từ server' });
  const h = typedEditHarness({
    post: incompleteReview,
    placesById: {},
    loadPost: async () => hydratedReview,
    refreshPlaceSummary: async () => activePlace,
  });
  await h.openEdit();
  assert.deepEqual(h.loadedPosts, ['rev-1']);
  assert.deepEqual(h.refreshedPlaces, ['place-1']);
  assert.equal(h.find(n => n.props?.['data-testid'] === 'edit-post-textarea')?.props?.value, 'Bản mới từ server');
  assert.equal(h.find(n => n.type === 'deep-review-section')?.props?.categoryId, 'cafe');
  h.find(n => Number(n.props?.['data-edit-author-score']) === 5).props.onClick();
  h.render();
  await h.submitEdit();
  assert.equal(h.reviewEdits[0].body.expectedVersion, 5);
});

test('handles 409 CONCURRENT_MODIFICATION & SHARE_EDIT_LIMIT_REACHED and locks canUpgradeVisibility on PERMANENTLY_CLOSED', async () => {
  let code = 'CONCURRENT_MODIFICATION';
  const h = typedEditHarness({
    post: sharePost(),
    placesById: { 'place-1': activePlace },
    editSharePost: async () => { throw new ApiError('raw', 409, code); },
  });
  await h.openEdit();
  h.find(n => n.props?.['data-testid'] === 'edit-post-textarea').props.onChange({ target: { value: 'Change 1' } });
  h.render();
  await h.submitEdit();
  assert.ok(h.alerts().some(t => /thay đổi ở nơi khác/i.test(t)));

  code = 'SHARE_EDIT_LIMIT_REACHED';
  await h.submitEdit();
  assert.ok(h.alerts().some(t => /2\/2/i.test(t)));

  const closedUpgrade = typedEditHarness({
    post: sharePost({ audience: 'Friends' }),
    placesById: { 'place-1': { ...activePlace, businessStatus: 'PERMANENTLY_CLOSED' } },
  });
  assert.equal(
    closedUpgrade.find(n => n.props?.['data-testid'] === 'post-upgrade-visibility'),
    undefined,
    'PERMANENTLY_CLOSED place hides visibility upgrade',
  );
});

test('PR108-1 & PR108-3: omitted publishStatus hydrates via loadPost, aborts if non-PUBLISHED, and SHARE prechecks before uploading media', async () => {
  // 1. Feed post with publishStatus omitted allows edit, hydrates via loadPost even when version/editCount present, and saves
  const feedShare = sharePost({ publishStatus: undefined, version: 2, editCount: 0 });
  const hydratedShare = sharePost({ publishStatus: 'PUBLISHED', version: 3, editCount: 1, text: 'Hydrated from server' });
  const okH = typedEditHarness({
    post: feedShare,
    placesById: { 'place-1': activePlace },
    loadPost: async () => hydratedShare,
  });
  const okMenuLabel = okH.find(n => n.type === 'dropdown-item' && n.props?.['data-menu-action'] === 'edit');
  assert.ok(okMenuLabel, 'edit menu item shown when publishStatus is omitted');
  assert.equal(Boolean(okMenuLabel.props.disabled), false);
  await okH.openEdit();
  assert.deepEqual(okH.loadedPosts, ['share-1'], 'omitted publishStatus triggers loadPost hydration');
  assert.equal(okH.find(n => n.props?.['data-testid'] === 'edit-post-textarea')?.props?.value, 'Hydrated from server');
  okH.find(n => n.props?.['data-testid'] === 'edit-post-textarea').props.onChange({ target: { value: 'Edited after hydration' } });
  okH.render();
  await okH.submitEdit();
  assert.equal(okH.shareEdits.length, 1);
  assert.equal(okH.shareEdits[0].body.expectedVersion, 3);

  // 2. Feed post with publishStatus omitted that hydrates as PENDING_PLACE closes edit dialog and shows error toast
  const pendingHydrateH = typedEditHarness({
    post: sharePost({ publishStatus: undefined }),
    placesById: { 'place-1': activePlace },
    loadPost: async () => sharePost({ publishStatus: 'PENDING_PLACE' }),
  });
  await pendingHydrateH.openEdit();
  assert.equal(pendingHydrateH.find(n => n.props?.['data-testid'] === 'typed-edit-dialog'), undefined, 'non-PUBLISHED hydration closes edit dialog');
  assert.ok(pendingHydrateH.toasts.length >= 1, 'non-PUBLISHED hydration emits error toast');

  // 3. Invalid SHARE edit draft (cleared text or kept external URL) with pending file upload fails precheck with ZERO uploadMedia calls
  let uploadCalls = 0;
  const precheckH = typedEditHarness({
    post: sharePost(),
    placesById: { 'place-1': activePlace },
    uploadMedia: async file => {
      uploadCalls++;
      return { url: `/api/media/u-${uploadCalls}/content/${file.name}`, mediaId: `u-${uploadCalls}`, name: file.name, type: 'image' };
    },
  });
  await precheckH.openEdit();
  precheckH.find(n => n.props?.['data-testid'] === 'edit-post-textarea').props.onChange({ target: { value: '   ' } });
  precheckH.render();
  precheckH.find(n => n.props?.['data-testid'] === 'edit-media-input').props.onChange({
    target: { files: [{ name: 'wasted.png', type: 'image/png', size: 100 }], value: '' },
  });
  precheckH.render();
  await precheckH.submitEdit();
  assert.equal(uploadCalls, 0, 'invalid SHARE draft must not upload pending media');
  assert.equal(precheckH.shareEdits.length, 0);
  assert.equal(precheckH.alerts().length, 1);

  const extPrecheckH = typedEditHarness({
    post: sharePost({ media: [{ url: 'https://cdn.example/legacy.jpg', type: 'image', name: 'legacy.jpg' }] }),
    placesById: { 'place-1': activePlace },
    uploadMedia: async file => {
      uploadCalls++;
      return { url: `/api/media/u-${uploadCalls}/content/${file.name}`, mediaId: `u-${uploadCalls}`, name: file.name, type: 'image' };
    },
  });
  await extPrecheckH.openEdit();
  extPrecheckH.find(n => n.props?.['data-testid'] === 'edit-media-input').props.onChange({
    target: { files: [{ name: 'ext-blocked.png', type: 'image/png', size: 100 }], value: '' },
  });
  extPrecheckH.render();
  await extPrecheckH.submitEdit();
  assert.equal(uploadCalls, 0, 'external URL guard must reject before uploading pending media');
  assert.equal(extPrecheckH.alerts().length, 1);
});
