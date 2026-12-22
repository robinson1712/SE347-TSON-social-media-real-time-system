import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';
import * as postContract from '../src/lib/place-post-contract.ts';
import * as placeContract from '../src/lib/place-contract.ts';
import * as chatRequestContract from '../src/lib/chat-request-contract.ts';
import * as chatRequestApi from '../src/lib/chat-request-api.ts';
import * as fanpageContract from '../src/lib/fanpage-contract.ts';
import * as adapters from '../src/lib/adapters.ts';
import * as i18n from '../src/lib/i18n.ts';
import * as savedContract from '../src/lib/saved-contract.ts';
import * as socialContract from '../src/lib/social-relationship-contract.ts';
import { ApiError } from '../src/lib/api-client.ts';
import { notificationHref } from '../src/lib/notification-link.ts';

/**
 * SE214-38 / AT-37 cross-module block UX. Both components run through a hooks/jsx
 * shim so the real render tree (not a copy of the logic) is asserted.
 */
function shim() {
  const slots = [];
  const effects = [];
  let cursor = 0;
  const hooks = {
    useRef: initial => { const i = cursor++; return slots[i] ??= { current: initial }; },
    useState: initial => { const i = cursor++; if (!(i in slots)) slots[i] = initial; return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }]; },
    useCallback: callback => callback,
    useMemo: callback => callback(),
    useEffect: effect => { effects.push(effect); },
  };
  return { hooks, effects, reset: () => { cursor = 0; effects.length = 0; } };
}

/** Mirrors React's render: local function components are executed, host stubs stay as nodes. */
const flatten = tree => Array.isArray(tree) ? tree.flatMap(flatten)
  : tree && typeof tree === 'object'
    ? typeof tree.type === 'function' ? flatten(tree.type(tree.props)) : [tree, ...flatten(tree.props?.children)]
    : [];
const textOf = node => {
  const parts = [];
  const walk = value => {
    if (typeof value === 'string' || typeof value === 'number') parts.push(String(value));
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === 'object') walk(value.props?.children);
  };
  walk(node);
  return parts.join(' ').replace(/\s+/g, ' ').trim();
};
const tick = async () => { for (let i = 0; i < 16; i++) await Promise.resolve(); };
const jsx = (type, props) => ({ type, props });

const motionStub = {
  motion: new Proxy({}, { get: () => 'motion' }),
  AnimatePresence: 'animate-presence',
  useAnimationControls: () => ({ start: async () => {} }),
};
const iconsStub = new Proxy({}, { get: (_target, icon) => `icon:${String(icon)}` });
const uiStub = name => name.includes('ui/button') ? { Button: 'button' }
  : name.includes('ui/input') ? { Input: 'input' }
    : name.includes('ui/textarea') ? { Textarea: 'textarea' }
      : name.includes('ui/dialog') ? { Dialog: 'dialog', DialogContent: 'dialog-content', DialogHeader: 'dialog-header', DialogTitle: 'dialog-title', DialogDescription: 'dialog-description' }
        : name.includes('ui/popover') ? { Popover: 'popover', PopoverContent: 'popover-content', PopoverTrigger: 'popover-trigger' }
          : name.includes('ui/dropdown-menu') ? { DropdownMenu: 'dropdown', DropdownMenuTrigger: 'dropdown-trigger', DropdownMenuContent: 'dropdown-content', DropdownMenuItem: 'dropdown-item' }
            : null;

function makeRequire(hooks, social) {
  return name => hooks && name === 'react' ? hooks
    : name === 'react/jsx-runtime' ? { jsx, jsxs: jsx, Fragment: 'fragment' }
      : name.includes('next/link') ? { default: 'link' }
        : name.includes('next/navigation') ? { useRouter: () => ({ push() {} }) }
          : name.includes('motion/react') ? motionStub
            : uiStub(name) || (name.includes('social-provider') ? { useSocial: () => social }
              : name.includes('post-card') ? { PostCard: 'post-card' }
                : name.includes('viewers') ? { MediaGrid: 'media-grid' }
                  : name.includes('relationship-actions') ? { RelationshipActions: 'relationship-actions' }
                    : name.includes('secure-media') ? { SecureImage: 'secure-image', SecureVideo: 'secure-video' }
                      : name.includes('review-community-rating') ? { ReviewCommunityRating: 'review-community-rating' }
                        : name.includes('deep-review-section') ? { DeepReviewSection: 'deep-review-section' }
                          : name.includes('api-client') ? { ApiError }
                            : name.includes('lib/adapters') ? adapters
                              : name.includes('lib/i18n') ? i18n
                                : name.includes('place-contract') ? placeContract
                                  : name.includes('place-post-contract') ? postContract
                                    : name.includes('saved-contract') ? savedContract
                                      : name.includes('chat-request-contract') ? chatRequestContract
                                        : name.includes('chat-request-api') ? chatRequestApi
                                          : name.includes('fanpage-contract') ? fanpageContract
                                            : name.includes('chat-request-inbox') ? loadModuleStub('chat-request-inbox.tsx', hooks, social)
                                              : name.includes('chat-request-gate') ? loadModuleStub('chat-request-gate.tsx', hooks, social)
                                                : name.includes('social-relationship-contract') ? socialContract
                                                  : name.includes('lucide-react') ? iconsStub
                                                    : {});
}

function loadModuleStub(component, hooks, social) {
  const exports = {};
  runInNewContext(
    ts.transpileModule(readFileSync(new URL(`../src/components/${component}`, import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
      fileName: component,
    }).outputText,
    {
      exports,
      require: makeRequire(hooks, social),
    },
  );
  return exports;
}

const person = (id, name) => ({ id, name, avatar: 'share_avatar_circle.png', bio: '', location: '' });

function load(component, social) {
  const { hooks, reset, effects } = shim();
  const exports = {};
  const file = `../src/components/${component}`;
  runInNewContext(ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX }, fileName: component,
  }).outputText, {
    exports,
    FormData: class { constructor(entries) { this.entries = entries; } get(k) { return this.entries.get(k); } },
    setTimeout, clearTimeout,
    require: makeRequire(hooks, social),
  });
  let tree = [];
  return {
    render(element) { reset(); tree = flatten(element(exports)); return tree; },
    runEffects() { effects.forEach(effect => effect()); },
    get nodes() { return tree; },
    find(predicate) { return tree.find(predicate); },
    list(predicate) { return tree.filter(predicate); },
    alerts() { return tree.filter(node => node.props?.role === 'alert').map(textOf); },
    text() { return tree.map(textOf).join(' '); },
  };
}


const noop = async () => {};
const emptyList = [];
const states = (map) => key => map[key] ?? 'ready';
function social(overrides = {}) {
  const retried = [];
  return {
    retried,
    people: [person('user-1', 'Thiên Sơn'), person('user-2', 'Bạn Kiểm Thử')], self: person('user-1', 'Thiên Sơn'),
    friends: emptyList, requests: emptyList, following: emptyList, blocked: emptyList, friendshipStatuses: {},
    notifications: emptyList, conversations: {}, messageDrafts: {}, setMessageDrafts: () => {},
    loadProfile: noop, openConversation: noop, searchPeople: noop, unblockUser: noop, sendMessage: noop, ensureProfiles: noop,
    retryRegion: async region => { retried.push(region); },
    loadStates: {}, regionStatus: states({}),
    ...overrides,
  };
}
const retryButton = view => view.find(node => node.props?.onRetry);

test('Friends: a failed friends load shows an error with Retry instead of the empty copy', () => {
  const s = social({ regionStatus: states({ friends: 'error' }) });
  const view = load('screens.tsx', s);
  view.render(exports => exports.FriendsScreen({ filter: 'all' }));
  assert.equal(view.find(node => node.props?.testId === 'friends-load-error')?.props.message, 'Chưa tải được danh sách bạn bè.');
  assert.doesNotMatch(view.text(), /Danh sách hiện đang trống|Không tìm thấy kết quả/);
  retryButton(view).props.onRetry();
  assert.deepEqual(s.retried, ['friends']);
});

test('Friends: a failed requests load keeps loaded rows next to the error, a loaded empty list shows empty copy, loading shows loading', () => {
  const kept = social({ requests: ['user-2'], regionStatus: states({ requests: 'error' }) });
  const withData = load('screens.tsx', kept);
  withData.render(exports => exports.FriendsScreen({ filter: 'requests' }));
  assert.match(withData.text(), /Bạn Kiểm Thử/);
  assert.equal(withData.find(node => node.props?.testId === 'friends-load-error')?.props.hint, 'Đang hiển thị dữ liệu đã tải trước đó.');

  const empty = load('screens.tsx', social({ requests: emptyList }));
  empty.render(exports => exports.FriendsScreen({ filter: 'requests' }));
  assert.match(empty.text(), /Không có lời mời mới/);
  assert.equal(empty.find(node => node.props?.testId === 'friends-load-error'), undefined);

  const pending = load('screens.tsx', social({ regionStatus: states({ requests: 'loading' }) }));
  pending.render(exports => exports.FriendsScreen({ filter: 'requests' }));
  assert.match(pending.text(), /Đang tải/);
  assert.doesNotMatch(pending.text(), /Không có lời mời mới/);
});

test('Notifications: failed load never says everything is read; loaded empty does', () => {
  const failed = load('screens.tsx', social({ regionStatus: states({ notifications: 'error' }) }));
  failed.render(exports => exports.NotificationsScreen());
  assert.doesNotMatch(failed.text(), /Bạn đã xem hết thông báo|Bạn chưa có thông báo nào|Đã đọc hết/);
  assert.equal(failed.find(node => node.props?.testId === 'notifications-load-error')?.props.message, 'Chưa tải được thông báo.');

  const ok = load('screens.tsx', social());
  ok.render(exports => exports.NotificationsScreen());
  assert.match(ok.text(), /Bạn đã xem hết thông báo/);
});

test('Messages: failed conversation list and failed history do not suggest saying hello', () => {
  const s = social({
    regionStatus: key => key === 'conversations' || key === 'chat:user-2' ? 'error' : 'ready',
    loadStates: { 'chat:user-2': { loaded: false, failed: true, retrying: false } },
    conversations: { 'user-2': { id: 'conversation-1', participantId: 'user-2', unread: 0, messages: [] } },
  });
  const view = load('screens.tsx', s);
  view.render(exports => exports.MessagesScreen({ name: 'user-2' }));
  assert.ok(view.find(node => node.props?.testId === 'chat-history-error'));
  assert.ok(view.find(node => node.props?.testId === 'conversations-load-error'));
  assert.doesNotMatch(view.text(), /Gửi lời chào|Chưa có cuộc trò chuyện nào/);
  view.find(node => node.props?.testId === 'conversations-load-error').props.onRetry();
  assert.deepEqual(s.retried, ['conversations']);
});

test('Messages: another conversation never shows this conversation error', () => {
  const s = social({
    regionStatus: key => key === 'chat:user-3' ? 'error' : 'ready',
    people: [person('user-1', 'Thiên Sơn'), person('user-2', 'Bạn Kiểm Thử'), person('user-3', 'Người Khác')],
    conversations: { 'user-2': { id: 'conversation-1', participantId: 'user-2', unread: 0, messages: [] } },
  });
  const view = load('screens.tsx', s);
  view.render(exports => exports.MessagesScreen({ name: 'user-2' }));
  assert.equal(view.find(node => node.props?.testId === 'chat-history-error'), undefined);
  assert.match(view.text(), /Gửi lời chào/);
});

test('regionStatus: missing key is loading, failed is error even after an earlier success, no map keeps old behaviour', async () => {
  const { regionStatus } = await import('../src/lib/load-state.ts');
  assert.equal(regionStatus(undefined, 'feed'), 'ready');
  assert.equal(regionStatus({}, 'feed'), 'loading');
  assert.equal(regionStatus({ feed: { loaded: false, failed: false, retrying: true } }, 'feed'), 'loading');
  assert.equal(regionStatus({ feed: { loaded: true, failed: true, retrying: false } }, 'feed'), 'error');
  assert.equal(regionStatus({ feed: { loaded: true, failed: false, retrying: false } }, 'feed'), 'ready');
});

test('Suggestions search: pending shows loading, success with nothing shows no-match, failure shows error, stale response is ignored', async () => {
  const calls = [];
  // The suggestions region itself failed: a search must still report its own outcome, never a blank list.
  const s = social({ regionStatus: states({ suggestions: 'error' }), searchPeople: (keyword, options) => new Promise((resolve, reject) => { calls.push({ keyword, options, resolve, reject }); }) });
  const view = load('screens.tsx', s);
  const screen = () => view.render(exports => exports.FriendsScreen({ filter: 'suggestions' }));
  const type = async text => {
    screen();
    view.find(node => node.props?.['data-search']).props.onChange({ target: { value: text } });
    screen();
    view.runEffects();
    await new Promise(resolve => setTimeout(resolve, 350));
    screen();
  };
  const settle = async () => { await tick(); screen(); };

  await type('zed');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options?.quiet, true);
  assert.match(view.text(), /Đang tải/);
  assert.doesNotMatch(view.text(), /Không tìm thấy kết quả/, 'no-match copy waits for the search to finish');
  calls[0].resolve();
  await settle();
  assert.match(view.text(), /Không tìm thấy kết quả/);
  assert.doesNotMatch(view.text(), /Đang tải/);

  await type('boom');
  assert.doesNotMatch(view.text(), /Không tìm thấy kết quả/, 'a new keyword is pending again');
  calls[1].reject(new Error('500'));
  await settle();
  assert.ok(view.find(node => node.props?.testId === 'friends-search-error'));
  assert.doesNotMatch(view.text(), /Không tìm thấy kết quả/);

  await type('slow');
  await type('slowly');
  assert.equal(calls.length, 4);
  calls[3].resolve();
  await settle();
  assert.match(view.text(), /Không tìm thấy kết quả/);
  calls[2].reject(new Error('stale'));
  await settle();
  assert.equal(view.find(node => node.props?.testId === 'friends-search-error'), undefined, 'a stale failure is ignored');
  assert.match(view.text(), /Không tìm thấy kết quả/);
});

test('#270 Messages: opening a thread calls openConversation without depending on loadProfile and stays retryable if profile lookup fails', async () => {
  const opened = [];
  let loadProfileCalled = false;
  const s = social({
    people: [person('user-1', 'Thiên Sơn')],
    loadProfile: async () => {
      loadProfileCalled = true;
      throw new Error('author posts 500');
    },
    ensureProfiles: async () => {
      throw new Error('profile lookup 500');
    },
    openConversation: async target => {
      opened.push(target);
      throw new Error('chat history 500');
    },
    regionStatus: key => (key === 'chat:user-2' ? 'error' : 'ready'),
    loadStates: { 'chat:user-2': { loaded: false, failed: true, retrying: false } },
  });
  const view = load('screens.tsx', s);
  view.render(exports => exports.MessagesScreen({ name: 'user-2' }));
  view.runEffects();
  await tick();
  view.render(exports => exports.MessagesScreen({ name: 'user-2' }));
  assert.equal(loadProfileCalled, false, 'MessagesScreen does not depend on loadProfile/author posts');
  assert.deepEqual(opened, ['user-2'], 'openConversation still runs even when profile lookup fails');
  const historyError = view.find(node => node.props?.testId === 'chat-history-error');
  assert.ok(historyError, 'chat history error with Retry is rendered instead of stuck loading');
  historyError.props.onRetry();
  await tick();
  assert.deepEqual(opened, ['user-2', 'user-2'], 'Retry calls openConversation again');
});

test('#270 Messages: Fanpage inbox uses its own load state and retry action independently from personal conversations', async () => {
  const loadedFanpages = [];
  const sOk = social({
    regionStatus: states({ conversations: 'error', 'fanpage-inbox:fp-1': 'ready' }),
    loadStates: { conversations: { loaded: false, failed: true, retrying: false } },
    fanpageProfiles: { 'fp-1': { id: 'fp-1', name: 'Quán Góc Sân' } },
    fanpageConversations: {
      'fp-1': { 'dm-page:fp-1:user-2': { id: 'dm-page:fp-1:user-2', participantId: 'user-2', fanpageId: 'fp-1', unread: 0, messages: [] } },
    },
    loadFanpageInbox: async fpId => { loadedFanpages.push(fpId); },
  });
  const okView = load('screens.tsx', sOk);
  okView.render(exports => exports.MessagesScreen({ initialFanpageId: 'fp-1' }));
  assert.equal(
    okView.find(node => node.props?.testId === 'conversations-load-error'),
    undefined,
    'ready Fanpage inbox must not show personal conversations error',
  );

  const sErr = social({
    regionStatus: states({ conversations: 'ready', 'fanpage-inbox:fp-1': 'error' }),
    loadStates: { 'fanpage-inbox:fp-1': { loaded: false, failed: true, retrying: false } },
    fanpageProfiles: { 'fp-1': { id: 'fp-1', name: 'Quán Góc Sân' } },
    fanpageConversations: {},
    loadFanpageInbox: async fpId => { loadedFanpages.push(fpId); },
  });
  const errView = load('screens.tsx', sErr);
  errView.render(exports => exports.MessagesScreen({ initialFanpageId: 'fp-1' }));
  const errBox = errView.find(node => node.props?.testId === 'conversations-load-error');
  assert.ok(errBox, 'failed Fanpage inbox shows load error');
  errBox.props.onRetry();
  await tick();
  assert.deepEqual(loadedFanpages, ['fp-1'], 'Fanpage inbox Retry calls loadFanpageInbox(fp-1)');
  assert.deepEqual(sErr.retried, [], 'Fanpage inbox Retry must not call personal retryRegion("conversations")');
});
