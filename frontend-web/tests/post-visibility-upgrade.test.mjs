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

function postCardHarness({ post, upgrade = async () => {} }) {
  const slots = [], effects = [], toasts = [], upgrades = [];
  let cursor = 0, nodes = [];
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
  const social = {
    people: [{ id: 'user-1', name: 'Thiên Sơn', avatar: '', bio: '', location: '' }],
    self: { id: 'viewer-1', name: 'Viewer', avatar: '', bio: '', location: '' },
    reactToPost: async () => {}, setPreview: () => {}, saved: [], toggleSave: async () => {},
    setToast: message => toasts.push(message), deletePost: async () => {}, friends: [],
    sharePost: async () => {}, editPost: async () => {}, editComment: async () => {}, deleteComment: async () => {},
    reportPost: async () => {}, addComment: async () => {}, loadComments: async () => {},
    async upgradePostVisibility(id, version, key) {
      upgrades.push({ id, version, key });
      return upgrade(id, version, key);
    },
  };
  const exports = {}, jsx = (type, props) => ({ type, props });
  const fallback = new Proxy({}, { get: (_target, name) => String(name) });
  runInNewContext(ts.transpileModule(readFileSync(new URL('../src/components/post-card.tsx', import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText, {
    exports, Error, URL, setTimeout, clearTimeout, AbortController,
    window: { crypto: { randomUUID: (() => { let n = 0; return () => `key-${++n}`; })() }, location: { origin: 'http://localhost' } },
    navigator: { clipboard: { writeText: async () => {} } },
    require: name => name === 'react' ? hooks
      : name === 'react/jsx-runtime' ? { jsx, jsxs: jsx, Fragment: 'fragment' }
      : name === 'next/link' ? { default: 'a' }
      : name.includes('motion/react') ? { motion: new Proxy({}, { get: () => 'motion' }), AnimatePresence: 'animate-presence' }
      : name.includes('lucide-react') ? new Proxy({}, { get: (_t, icon) => `icon:${String(icon)}` })
      : name.includes('api-client') ? { ApiError, SessionChangedError }
      : name.includes('ui/dropdown-menu') ? {
        DropdownMenu: 'dropdown',
        DropdownMenuTrigger: 'dropdown-trigger',
        DropdownMenuContent: 'dropdown-content',
        DropdownMenuItem: 'dropdown-item',
      }
      : name.includes('ui/popover') ? { Popover: 'popover', PopoverContent: 'popover-content', PopoverTrigger: 'popover-trigger' }
      : name.includes('ui/') ? new Proxy({}, { get: (_t, k) => `ui:${String(k)}` })
      : name.includes('social-provider') ? { useSocial: () => social }
      : name.includes('app-shell') ? { useSpatialFocus: () => ({ activePlaceId: null, setActivePlaceId() {} }) }
      : name.includes('secure-media') ? { SecureImage: 'secure-image', SecureVideo: 'secure-video' }
      : name.includes('review-community-rating') ? { ReviewCommunityRating: 'review-community-rating' }
      : name.includes('deep-review-section') ? { DeepReviewSection: 'deep-review-section' }
      : name.includes('lib/adapters') ? adapters
      : name.includes('lib/i18n') ? i18n
      : name.includes('place-contract') ? placeContract
      : name.includes('place-post-contract') ? postContract
      : name.includes('saved-contract') ? savedContract
      : fallback,
  });
  function flatten(tree) { return Array.isArray(tree) ? tree.flatMap(flatten) : tree && typeof tree === 'object' ? [tree, ...flatten(tree.props?.children)] : []; }
  const h = {
    toasts, upgrades,
    render() {
      cursor = 0;
      nodes = flatten(exports.PostCard({ post }));
      for (const run of effects.splice(0)) run();
      return nodes;
    },
    menuItems() { return nodes.filter(node => node.type === 'dropdown-item').map(node => node.props.children).flat().filter(value => typeof value === 'string'); },
    upgradeItem() { return nodes.find(node => node.type === 'dropdown-item' && node.props?.['data-testid'] === 'post-upgrade-visibility'); },
    async clickUpgrade() {
      h.upgradeItem().props.onSelect();
      for (let i = 0; i < 30; i++) await Promise.resolve();
      h.render();
    },
  };
  h.render(); h.render();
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
  h.alerts = () => nodes.filter(node => node.props?.role === 'alert').map(textOf);
  h.openMenuAction = actionOrLabel => {
    const item = nodes.find(
      node =>
        node.type === 'dropdown-item' &&
        (node.props?.['data-menu-action'] === actionOrLabel ||
          [].concat(node.props.children).flat().includes(actionOrLabel)),
    );
    assert.ok(item, `${actionOrLabel} action exists`);
    item.props.onSelect();
    h.render();
  };
  h.hasMenuAction = action => nodes.some(node => node.type === 'dropdown-item' && node.props?.['data-menu-action'] === action);
  h.openEdit = () => h.openMenuAction('edit');
  h.openDelete = () => h.openMenuAction('delete');
  return h;
}

const basePost = overrides => ({
  id: 'post-7', authorId: 'viewer-1', author: 'Viewer', text: 'Bài đánh giá', theme: 'blue', time: 'vừa xong',
  likes: 0, comments: [], audience: 'Friends', own: true, postType: 'REVIEW', placeId: 'place-1',
  publishStatus: 'PUBLISHED', version: 3, authorScore: 4, ...overrides,
});

test('AC2 / AT-30: owner of a published FRIENDS post gets a one-way "Chuyển sang Công khai" action', async () => {
  const h = postCardHarness({ post: basePost({}) });
  const item = h.upgradeItem();
  assert.ok(item, 'upgrade action is offered for an owner FRIENDS post');
  assert.equal(item.props.children, 'Chuyển sang Công khai');
  await h.clickUpgrade();
  assert.equal(h.upgrades.length, 1);
  assert.equal(h.upgrades[0].id, 'post-7');
  assert.equal(h.upgrades[0].version, 3);
  assert.ok(typeof h.upgrades[0].key === 'string' && h.upgrades[0].key.length > 0, 'PATCH carries an Idempotency-Key');
  assert.ok(h.toasts.some(text => /Công khai/.test(text)));
});

test('AC2: PUBLIC posts and other authors never get a downgrade or upgrade control', () => {
  const publicPost = postCardHarness({ post: basePost({ audience: 'Public' }) });
  assert.equal(publicPost.upgradeItem(), undefined, 'a PUBLIC post has no control at all (no downgrade)');

  const foreign = postCardHarness({ post: basePost({ authorId: 'user-2', own: false }) });
  assert.equal(foreign.upgradeItem(), undefined, 'non-owners never see visibility controls');
});

test('AC2 / Review Focus #5: 409 / 404 keep "Friends", surface an error, and retry the same Idempotency-Key', async () => {
  let attempt = 0;
  const h = postCardHarness({
    post: basePost({}),
    upgrade: async () => {
      attempt++;
      throw new ApiError('conflict', 409, 'VISIBILITY_DOWNGRADE_NOT_ALLOWED');
    },
  });
  await h.clickUpgrade();
  assert.equal(attempt, 1);
  assert.equal(h.toasts.length, 1);
  assert.match(h.toasts[0], /một chiều|Công khai/i);
  assert.equal(h.menuItems().includes('Chuyển sang Công khai'), true, 'failed upgrade keeps the FRIENDS state and its action');

  await h.clickUpgrade();
  assert.equal(attempt, 2);
  assert.equal(h.upgrades[1].key, h.upgrades[0].key, 'identical retry reuses the same Idempotency-Key');
});

test('AC2 / Review Focus #5: an unmounted PATCH endpoint (404/501) degrades gracefully', async () => {
  const h = postCardHarness({ post: basePost({}), upgrade: async () => { throw new ApiError('not implemented', 501); } });
  await h.clickUpgrade();
  assert.equal(h.toasts.length, 1);
  assert.equal(h.menuItems().includes('Chuyển sang Công khai'), true, 'still FRIENDS after an unsupported PATCH');
});

test('REVIEW cards link to the Place and show the author score badge', () => {
  const h = postCardHarness({ post: basePost({}) });
  const link = h.render().find(node => node.props?.['data-testid'] === 'post-place-link');
  assert.equal(link.props.href, '/places/place-1');
  const score = h.render().find(node => node.type === 'review-community-rating');
  assert.ok(score, 'REVIEW score section is rendered');
});

// --- SE214-27 deep review fixes -------------------------------------------------

test('Important #6: legacy posts never offer "Chuyển sang Công khai"', () => {
  const legacy = postCardHarness({ post: basePost({ postType: undefined, publishStatus: undefined }) });
  assert.equal(legacy.upgradeItem(), undefined, 'only typed, published posts are upgradeable');

  const pending = postCardHarness({ post: basePost({ publishStatus: 'PENDING_PLACE' }) });
  assert.equal(pending.upgradeItem(), undefined, 'a pending proposal post has nothing to upgrade');

  const missingVersion = postCardHarness({ post: basePost({ version: undefined }) });
  assert.equal(missingVersion.upgradeItem(), undefined, 'a FRIENDS post without server version cannot upgrade');

  const zeroVersion = postCardHarness({ post: basePost({ version: 0 }) });
  assert.equal(zeroVersion.upgradeItem(), undefined, 'a FRIENDS post with version 0 cannot upgrade');
});

test('Important #7: IDEMPOTENCY_KEY_REUSED rotates the key so the retry is not deadlocked', async () => {
  let attempt = 0;
  const h = postCardHarness({
    post: basePost({}),
    upgrade: async () => {
      attempt++;
      if (attempt === 1) throw new ApiError('reused', 409, 'IDEMPOTENCY_KEY_REUSED');
    },
  });
  await h.clickUpgrade();
  assert.equal(attempt, 1);
  assert.match(h.toasts[0], /khóa này|Hãy gửi lại/i);

  await h.clickUpgrade();
  assert.equal(attempt, 2, 'retry reaches the server');
  assert.notEqual(h.upgrades[1].key, h.upgrades[0].key, 'a rejected idempotency key is never replayed');
});

test('Important #7: an upgrade error never leaks into the Edit/Delete dialog error slot', async () => {
  const h = postCardHarness({ post: basePost({}), upgrade: async () => { throw new ApiError('boom', 500); } });
  await h.clickUpgrade();
  assert.equal(h.toasts.length, 1);
  h.openDelete();
  assert.equal(h.alerts().some(text => /boom/.test(text)), false, 'menu action error stays out of dialog state');
});

test('SE214-51: Edit Post is shown for own legacy posts and restored for own published SHARE/REVIEW posts', () => {
  const legacy = postCardHarness({ post: basePost({ postType: undefined, publishStatus: undefined, placeId: undefined, authorScore: undefined }) });
  assert.equal(legacy.hasMenuAction('edit'), true, 'own legacy post keeps Edit Post');
  legacy.openEdit();

  const share = postCardHarness({ post: basePost({ postType: 'SHARE', authorScore: undefined, editCount: 0 }) });
  assert.equal(share.hasMenuAction('edit'), true, 'own published SHARE post shows Edit Post');
  assert.equal(share.hasMenuAction('delete'), true, 'own SHARE post keeps Delete Post');

  const review = postCardHarness({ post: basePost({ postType: 'REVIEW', editCount: 0 }) });
  assert.equal(review.hasMenuAction('edit'), true, 'own published REVIEW post shows Edit Post');
  assert.equal(review.hasMenuAction('delete'), true, 'own REVIEW post keeps Delete Post');
});
