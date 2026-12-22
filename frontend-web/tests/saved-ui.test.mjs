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
import * as profileContract from '../src/lib/profile-contract.ts';
import * as savedContract from '../src/lib/saved-contract.ts';
import * as uiError from '../src/lib/ui-error.ts';
import * as socialContract from '../src/lib/social-relationship-contract.ts';

const jsx = (type, props) => ({ type, props });
const flatten = tree =>
  Array.isArray(tree)
    ? tree.flatMap(flatten)
    : tree && typeof tree === 'object'
      ? typeof tree.type === 'function'
        ? flatten(tree.type(tree.props))
        : [tree, ...flatten(tree.props?.children)]
      : [];
const tick = async () => {
  for (let i = 0; i < 16; i++) await Promise.resolve();
};

function createHooks() {
  const slots = [];
  const pendingEffects = [];
  let cursor = 0;
  let version = 1;
  const hooks = {
    useRef: initial => (slots[cursor++] ??= { current: initial }),
    useState: initial => {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [
        slots[i],
        next => {
          slots[i] = typeof next === 'function' ? next(slots[i]) : next;
        },
      ];
    },
    useCallback: (cb, deps) => {
      const i = cursor++;
      const prev = slots[i];
      if (
        prev &&
        Array.isArray(deps) &&
        Array.isArray(prev.deps) &&
        deps.length === prev.deps.length &&
        deps.every((d, idx) => Object.is(d, prev.deps[idx]))
      ) {
        return prev.fn;
      }
      slots[i] = { fn: cb, deps };
      return cb;
    },
    useMemo: cb => cb(),
    useSyncExternalStore: (subscribe, getSnapshot) => {
      const i = cursor++;
      if (!(i in slots)) slots[i] = { unsub: subscribe(() => {}) };
      return getSnapshot();
    },
    useEffect: (cb, deps) => {
      const i = cursor++;
      const prev = slots[i];
      if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps?.[idx]))) {
        slots[i] = { deps, cleanup: prev?.cleanup };
        pendingEffects.push(() => {
          slots[i].cleanup?.();
          slots[i].cleanup = cb();
        });
      }
    },
  };
  return {
    hooks,
    resetCursor() {
      cursor = 0;
    },
    flushEffects() {
      for (const run of pendingEffects.splice(0)) run();
    },
    getVersion: () => version,
  };
}

function mountPostCard({
  post,
  saved = [],
  placesById = {},
  locale = 'vi',
  toggleSave = async () => ({ saved: true }),
}) {
  const h = createHooks();
  const toasts = [];
  const social = {
    session: { accountId: 'viewer-1' },
    people: [{ id: 'author-1', name: 'Tác Giả', avatar: '', bio: '', location: '' }],
    self: { id: 'viewer-1', name: 'Người Xem', avatar: '', bio: '', location: '' },
    locale,
    setLocale() {},
    placesById,
    saved,
    toggleSave,
    setToast: msg => toasts.push(msg),
    reactToPost: async () => {},
    setPreview() {},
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
  };
  const exports = {};
  const fallback = new Proxy({}, { get: (_t, k) => String(k) });
  runInNewContext(
    ts.transpileModule(readFileSync(new URL('../src/components/post-card.tsx', import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    }).outputText,
    {
      exports,
      Error,
      URL,
      setTimeout,
      clearTimeout,
      AbortController,
      window: { crypto: { randomUUID: () => 'idem-1' }, location: { origin: 'http://localhost' } },
      navigator: { clipboard: { writeText: async () => {} } },
      require: name =>
        name === 'react'
          ? h.hooks
          : name === 'react/jsx-runtime'
            ? { jsx, jsxs: jsx, Fragment: 'fragment' }
            : name === 'next/link'
              ? { default: 'a' }
              : name.includes('motion/react')
                ? { motion: new Proxy({}, { get: () => 'motion' }), AnimatePresence: 'animate-presence' }
                : name.includes('lucide-react')
                  ? new Proxy({}, { get: (_t, icon) => `icon:${String(icon)}` })
                  : name.includes('api-client')
                    ? { ApiError, SessionChangedError }
                    : name.includes('ui/dropdown-menu')
                      ? {
                          DropdownMenu: 'dropdown',
                          DropdownMenuTrigger: 'dropdown-trigger',
                          DropdownMenuContent: 'dropdown-content',
                          DropdownMenuItem: 'dropdown-item',
                        }
                      : name.includes('ui/dialog')
                        ? {
                            Dialog: 'dialog',
                            DialogContent: 'dialog-content',
                            DialogDescription: 'dialog-description',
                            DialogHeader: 'dialog-header',
                            DialogTitle: 'dialog-title',
                          }
                        : name.includes('ui/popover')
                          ? { Popover: 'popover', PopoverContent: 'popover-content', PopoverTrigger: 'popover-trigger' }
                          : name.includes('ui/')
                            ? new Proxy({}, { get: (_t, k) => `ui:${String(k)}` })
                            : name.includes('social-provider')
                              ? { useSocial: () => social }
                              : name.includes('secure-media')
                                ? { SecureImage: 'secure-image', SecureVideo: 'secure-video' }
                                : name.includes('review-community-rating')
                                  ? { ReviewCommunityRating: 'review-community-rating' }
                                  : name.includes('deep-review-section')
                                    ? { DeepReviewSection: 'deep-review-section' }
                                    : name.includes('lib/adapters')
                                      ? adapters
                                      : name.includes('lib/i18n')
                                        ? i18n
                                        : name.includes('place-contract')
                                          ? placeContract
                                          : name.includes('place-post-contract')
                                            ? postContract
                                            : name.includes('saved-contract')
                                              ? savedContract
                                              : name.includes('social-relationship-contract')
                                                ? socialContract
                                                : fallback,
    },
  );
  return {
    social,
    toasts,
    render(nextPost = post) {
      h.resetCursor();
      const nodes = flatten(exports.PostCard({ post: nextPost }));
      h.flushEffects();
      return nodes;
    },
  };
}

test('PostCard renders footer bookmark toggle, preserves menu save action, and emits both Save and Unsave toasts', async () => {
  const samplePost = {
    id: 'post-1',
    authorId: 'author-1',
    author: 'Tác Giả',
    postType: 'SHARE',
    placeId: 'place-1',
    text: 'Cà phê sáng',
    time: 'Vừa xong',
    audience: 'Public',
    likes: 0,
    comments: [],
    media: [],
  };

  let savedList = [];
  const card = mountPostCard({
    post: samplePost,
    saved: savedList,
    toggleSave: async id => {
      if (savedList.includes(id)) {
        savedList = savedList.filter(x => x !== id);
        card.social.saved = savedList;
        return { saved: false };
      }
      savedList = [id, ...savedList];
      card.social.saved = savedList;
      return { saved: true };
    },
  });

  let nodes = card.render();
  const saveBtn = nodes.find(n => n.props?.['data-testid'] === 'post-save-btn');
  const menuSave = nodes.find(n => n.props?.['data-menu-action'] === 'save');
  assert.ok(saveBtn, 'footer post-save-btn is rendered');
  assert.ok(menuSave, 'dropdown menu save item is preserved');
  assert.equal(saveBtn.props['aria-pressed'], false);
  assert.equal(saveBtn.props['data-saved'], 'false');

  await saveBtn.props.onClick();
  await tick();
  assert.equal(card.toasts.at(-1), i18n.DICTIONARY.vi['saved.toastAdded']);

  nodes = card.render();
  const savedBtnAfter = nodes.find(n => n.props?.['data-testid'] === 'post-save-btn');
  assert.equal(savedBtnAfter.props['aria-pressed'], true);
  assert.equal(savedBtnAfter.props['data-saved'], 'true');

  // Unsave returning { saved: false } MUST NOT be swallowed by runAction!
  await savedBtnAfter.props.onClick();
  await tick();
  assert.equal(card.toasts.at(-1), i18n.DICTIONARY.vi['saved.toastRemoved']);

  // Fallback compatibility when unit test stubs return undefined
  card.social.toggleSave = async () => undefined;
  await card.render().find(n => n.props?.['data-testid'] === 'post-save-btn').props.onClick();
  await tick();
  assert.equal(card.toasts.at(-1), i18n.DICTIONARY.vi['saved.toastAdded']);
});

test('PostCard disables new Save on PERMANENTLY_CLOSED Place while keeping Unsave enabled', async () => {
  const closedPlace = {
    'place-closed': {
      id: 'place-closed',
      name: 'Quán Đóng Cửa',
      primaryCategoryId: 'cafe',
      secondaryCategoryIds: [],
      businessStatus: 'PERMANENTLY_CLOSED',
      recordStatus: 'ACTIVE',
      location: { address: '1 Lê Lợi', latitude: 10.77, longitude: 106.7 },
    },
  };
  const post = {
    id: 'post-closed',
    authorId: 'author-1',
    author: 'Tác Giả',
    postType: 'SHARE',
    placeId: 'place-closed',
    text: 'Kỷ niệm cũ',
    time: 'Hôm qua',
    audience: 'Public',
    likes: 2,
    comments: [],
    media: [],
  };

  const unsavedCard = mountPostCard({ post, saved: [], placesById: closedPlace });
  const unsavedNodes = unsavedCard.render();
  assert.equal(unsavedNodes.find(n => n.props?.['data-testid'] === 'post-save-btn')?.props.disabled, true);
  assert.equal(unsavedNodes.find(n => n.props?.['data-menu-action'] === 'save')?.props.disabled, true);

  let unsaveCalled = 0;
  const savedCard = mountPostCard({
    post,
    saved: ['post-closed'],
    placesById: closedPlace,
    toggleSave: async () => {
      unsaveCalled++;
      return { saved: false };
    },
  });
  const savedNodes = savedCard.render();
  const unsaveBtn = savedNodes.find(n => n.props?.['data-testid'] === 'post-save-btn');
  assert.equal(unsaveBtn?.props.disabled, false, 'already-saved post on closed Place remains unsavable');
  await unsaveBtn.props.onClick();
  await tick();
  assert.equal(unsaveCalled, 1);
  assert.equal(savedCard.toasts.at(-1), i18n.DICTIONARY.vi['saved.toastRemoved']);
});

function mountPlaceDetail({ responder, session = null, saved = [], toggleSave, locale = 'vi' }) {
  const h = createHooks();
  const toasts = [];
  const api = {
    getVersion: () => 1,
    getSession: () => session,
    subscribe: () => () => {},
    request: async (path, options) => responder(path, options),
  };
  const social = {
    session,
    locale,
    setLocale() {},
    saved,
    ...(toggleSave ? { toggleSave } : {}),
    setToast: msg => toasts.push(msg),
    openComposerForPlace() {},
  };
  const exports = {};
  const fallback = new Proxy({}, { get: (_t, k) => String(k) });
  runInNewContext(
    ts.transpileModule(readFileSync(new URL('../src/components/place-detail.tsx', import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    }).outputText,
    {
      exports,
      process: { env: {} },
      require: name =>
        name === 'react'
          ? h.hooks
          : name === 'react/jsx-runtime'
            ? { jsx, jsxs: jsx, Fragment: 'fragment' }
            : name === 'next/link'
              ? { default: 'a' }
              : name.includes('lucide-react')
                ? new Proxy({}, { get: (_t, icon) => `icon:${String(icon)}` })
                : name.includes('api-client')
                  ? { api, ApiError, SessionChangedError }
                  : name.includes('social-provider')
                    ? { useSocial: () => social }
                    : name.includes('lib/i18n')
                      ? i18n
                      : name.includes('place-map')
                        ? { PlaceMap: 'PlaceMap' }
                        : name.includes('secure-media')
                          ? { SecureImage: 'SecureImage' }
                          : name.includes('review-community-rating')
                            ? { ReviewCommunityRating: 'ReviewCommunityRating' }
                            : name.includes('ui/button')
                              ? { Button: 'button' }
                              : name.includes('ui/skeleton')
                                ? {
                                    Skeleton: 'Skeleton',
                                    PlaceDetailSkeleton: 'PlaceDetailSkeleton',
                                    PostCardSkeleton: 'PostCardSkeleton',
                                  }
                                : name.includes('ui-error')
                                  ? uiError
                                  : name.includes('place-contract')
                                ? placeContract
                                : name.includes('place-post-contract')
                                  ? postContract
                                  : name.includes('saved-contract')
                                    ? savedContract
                                    : fallback,
    },
  );
  return {
    social,
    toasts,
    render(id = 'place-1') {
      h.resetCursor();
      const nodes = flatten(exports.PlaceDetail({ id }));
      h.flushEffects();
      return nodes;
    },
  };
}

test('PlaceDetail renders bookmark button ONLY on FULL authenticated post cards and enforces closed-place asymmetry', async () => {
  let businessStatus = 'ACTIVE';
  const responder = path => {
    if (path === '/api/places/place-1') {
      return {
        id: 'place-1',
        name: 'Góc Sân',
        primaryCategoryId: 'cafe',
        secondaryCategoryIds: [],
        businessStatus,
        recordStatus: 'ACTIVE',
        location: { address: '227 Nguyễn Văn Cừ', latitude: 10.76, longitude: 106.68 },
      };
    }
    if (path === '/api/places/place-1/rating') {
      return { placeId: 'place-1', rating: 4.5, nReview: 2, summaryVersion: 1 };
    }
    if (path.startsWith('/api/places/place-1/posts')) {
      return {
        page: 0,
        size: 20,
        totalElements: 3,
        totalPages: 1,
        last: true,
        content: [
          {
            postId: 'post-full-unsaved',
            placeId: 'place-1',
            postType: 'SHARE',
            visibility: 'PUBLIC',
            publishStatus: 'PUBLISHED',
            accessMode: 'FULL',
            author: { id: 'user-2', displayName: 'Bạn Bè' },
            content: 'Bài công khai',
            mediaUrls: [],
            publishedAt: '2026-11-26T01:00:00Z',
            permissions: { canViewAuthor: true, canReact: true, canComment: true, canRate: false },
          },
          {
            postId: 'post-full-saved',
            placeId: 'place-1',
            postType: 'REVIEW',
            visibility: 'PUBLIC',
            publishStatus: 'PUBLISHED',
            accessMode: 'FULL',
            author: { id: 'user-3', displayName: 'Tác Giả 3' },
            content: 'Đánh giá công khai',
            mediaUrls: [],
            review: { authorScore: 5, attributes: [] },
            publishedAt: '2026-11-26T02:00:00Z',
            permissions: { canViewAuthor: true, canReact: true, canComment: true, canRate: true },
          },
          {
            postId: 'post-anon-friends',
            placeId: 'place-1',
            postType: 'REVIEW',
            visibility: 'FRIENDS',
            publishStatus: 'PUBLISHED',
            accessMode: 'ANONYMOUS_READ_ONLY',
            author: null,
            authorDisplay: 'Người dùng ẩn danh',
            content: 'Đánh giá ẩn danh chỉ đọc',
            permissions: { canViewAuthor: false, canReact: false, canComment: false, canRate: false },
          },
        ],
      };
    }
    throw new Error(`Unexpected ${path}`);
  };

  // Guest view: zero save buttons
  const guestView = mountPlaceDetail({ responder, session: null });
  guestView.render();
  await tick();
  assert.equal(guestView.render().filter(n => n.props?.['data-testid'] === 'place-post-save-btn').length, 0);

  // Authenticated view: save buttons on FULL cards only, NEVER on ANONYMOUS_READ_ONLY
  const toggled = [];
  const authView = mountPlaceDetail({
    responder,
    session: { accountId: 'viewer-1' },
    saved: ['post-full-saved'],
    toggleSave: async id => {
      toggled.push(id);
      return { saved: id !== 'post-full-saved' };
    },
  });
  authView.render();
  await tick();
  let saveButtons = authView.render().filter(n => n.props?.['data-testid'] === 'place-post-save-btn');
  assert.deepEqual(
    saveButtons.map(b => b.props['data-post-id']),
    ['post-full-unsaved', 'post-full-saved'],
  );

  await saveButtons[0].props.onClick();
  await tick();
  assert.deepEqual(toggled, ['post-full-unsaved']);
  assert.equal(authView.toasts.at(-1), i18n.DICTIONARY.vi['saved.toastAdded']);

  // Closed Place: unsaved FULL post disabled, saved FULL post still enabled for unsave
  businessStatus = 'PERMANENTLY_CLOSED';
  const closedView = mountPlaceDetail({
    responder,
    session: { accountId: 'viewer-1' },
    saved: ['post-full-saved'],
    toggleSave: async () => ({ saved: false }),
  });
  closedView.render();
  await tick();
  saveButtons = closedView.render().filter(n => n.props?.['data-testid'] === 'place-post-save-btn');
  assert.equal(saveButtons.find(b => b.props['data-post-id'] === 'post-full-unsaved')?.props.disabled, true);
  assert.equal(saveButtons.find(b => b.props['data-post-id'] === 'post-full-saved')?.props.disabled, false);
});

function mountProfileScreen({ socialOverrides = {}, search = '' } = {}) {
  const h = createHooks();
  let refreshCount = 0;
  let shouldFailRefresh = false;
  const social = {
    session: { accountId: 'self' },
    people: [
      { id: 'self', name: 'Chính Tôi', avatar: '', bio: 'Bio', location: 'SG' },
      { id: 'user-2', name: 'Người Khác', avatar: '', bio: 'Bio 2', location: 'HN' },
    ],
    self: { id: 'self', name: 'Chính Tôi', avatar: '', bio: 'Bio', location: 'SG' },
    posts: [
      { id: 'p-1', authorId: 'user-2', author: 'Người Khác', text: 'Bài 1', time: '', likes: 0, comments: [], audience: 'Public' },
      { id: 'p-2', authorId: 'self', author: 'Chính Tôi', text: 'Bài của tôi', time: '', likes: 0, comments: [], audience: 'Public' },
      { id: 'p-3', authorId: 'user-2', author: 'Người Khác', text: 'Bài 3 mới lưu', time: '', likes: 0, comments: [], audience: 'Public' },
    ],
    friends: ['user-2'],
    following: ['user-2'],
    saved: ['p-3', 'p-ghost', 'p-1'],
    savedSynced: true,
    blocked: [],
    profilePostIds: { self: ['p-2'], 'user-2': ['p-1', 'p-3'] },
    locale: 'vi',
    setLocale() {},
    loadProfile: async () => {},
    clearProfilePosts() {},
    refreshSaved: async () => {
      refreshCount++;
      if (shouldFailRefresh) throw new ApiError('Sync failed', 500);
      return social.saved;
    },
    ...socialOverrides,
  };
  const exports = {};
  const fallback = new Proxy({}, { get: (_t, k) => String(k) });
  const win = { location: { search, pathname: '/profile', origin: 'http://localhost' } };
  runInNewContext(
    ts.transpileModule(readFileSync(new URL('../src/components/screens.tsx', import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    }).outputText,
    {
      exports,
      window: win,
      URLSearchParams,
      setTimeout,
      clearTimeout,
      require: name =>
        name === 'react'
          ? h.hooks
          : name === 'react/jsx-runtime'
            ? { jsx, jsxs: jsx, Fragment: 'fragment' }
            : name === 'next/link'
              ? { default: 'a' }
              : name === 'next/navigation'
                ? { useRouter: () => ({ push() {} }) }
                : name.includes('motion/react')
                  ? {
                      motion: new Proxy({}, { get: () => 'motion' }),
                      AnimatePresence: 'animate-presence',
                      useAnimationControls: () => ({ start: async () => {} }),
                    }
                  : name.includes('social-provider')
                    ? { useSocial: () => social }
                    : name.includes('post-card')
                      ? { PostCard: 'post-card' }
                      : name.includes('viewers')
                        ? { MediaGrid: 'media-grid' }
                        : name.includes('relationship-actions')
                          ? { RelationshipActions: 'relationship-actions' }
                          : name.includes('ui/')
                            ? new Proxy({}, { get: (_t, k) => `ui:${String(k)}` })
                            : name.includes('lib/adapters')
                              ? adapters
                              : name.includes('lib/i18n')
                                ? i18n
                                : name.includes('profile-contract')
                                  ? profileContract
                                  : name.includes('saved-contract')
                                    ? savedContract
                                    : name.includes('social-relationship-contract')
                                      ? socialContract
                                      : fallback,
    },
  );
  return {
    social,
    win,
    get refreshCount() {
      return refreshCount;
    },
    setFailRefresh(val) {
      shouldFailRefresh = val;
    },
    render(name = '') {
      h.resetCursor();
      const nodes = flatten(exports.ProfileScreen({ name }));
      h.flushEffects();
      return nodes;
    },
  };
}

test('ProfileScreen Saved tab honors ?tab=saved, refreshes once, orders newest-saved-first, supports retry, and resets on other profiles', async () => {
  const screen = mountProfileScreen({ search: '?tab=saved' });
  screen.render('');
  await tick();
  let nodes = screen.render('');
  await tick();

  assert.equal(screen.refreshCount, 1, 'refreshSaved runs once on Saved tab open without looping');
  const savedList = nodes.find(n => n.props?.['data-testid'] === 'saved-posts-list');
  assert.ok(savedList, 'saved-posts-list container is rendered');
  const renderedPostIds = flatten(savedList)
    .filter(n => n.type === 'post-card')
    .map(n => n.props.post.id);
  assert.deepEqual(renderedPostIds, ['p-3', 'p-1'], 'posts follow saved recency order and drop ghost IDs');

  // Self profile renders Saved stat shortcut button
  assert.ok(nodes.find(n => n.props?.['data-action'] === 'profile-saved-stat'), 'self profile shows saved stat shortcut');

  // Navigating to another user's profile with tab="saved" still in state MUST reset effectiveTab to "posts"
  const otherNodes = screen.render('user-2');
  await tick();
  assert.equal(otherNodes.find(n => n.props?.['data-testid'] === 'saved-posts-list'), undefined, 'other user profile never renders saved-posts-list');
  assert.equal(otherNodes.find(n => n.props?.['data-action'] === 'profile-tab' && n.props?.['data-value'] === 'saved'), undefined);
  assert.equal(
    otherNodes.find(n => n.props?.['data-action'] === 'profile-tab' && n.props?.['data-value'] === 'posts')?.props['aria-pressed'],
    true,
    'other user profile forces effectiveTab back to posts',
  );

  // Error + Retry state on Saved tab
  const errScreen = mountProfileScreen();
  errScreen.setFailRefresh(true);
  let errNodes = errScreen.render('');
  await tick();
  const savedTabBtn = errNodes.find(n => n.props?.['data-action'] === 'profile-tab' && n.props?.['data-value'] === 'saved');
  savedTabBtn.props.onClick();
  errNodes = errScreen.render('');
  await tick();
  errNodes = errScreen.render('');
  const retryBtn = errNodes.find(n => n.props?.['data-action'] === 'retry-saved');
  assert.ok(retryBtn, 'failed refreshSaved renders retry-saved button');

  errScreen.setFailRefresh(false);
  retryBtn.props.onClick();
  await tick();
  errNodes = errScreen.render('');
  assert.ok(errNodes.find(n => n.props?.['data-testid'] === 'saved-posts-list'), 'retry-saved recovers saved list');
});
