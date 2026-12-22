import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';
import * as adapters from '../src/lib/adapters.ts';
import * as chatRequestApi from '../src/lib/chat-request-api.ts';
import * as chatRequestContract from '../src/lib/chat-request-contract.ts';
import * as fanpageContract from '../src/lib/fanpage-contract.ts';
import * as i18n from '../src/lib/i18n.ts';
import * as placeContract from '../src/lib/place-contract.ts';
import * as postContract from '../src/lib/place-post-contract.ts';
import * as profileContract from '../src/lib/profile-contract.ts';
import * as route from '../src/lib/route.ts';
import * as savedContract from '../src/lib/saved-contract.ts';
import * as socialContract from '../src/lib/social-relationship-contract.ts';
import * as notificationLink from '../src/lib/notification-link.ts';
import * as uiError from '../src/lib/ui-error.ts';
import * as loadState from '../src/lib/load-state.ts';
import { ApiError, SessionChangedError } from '../src/lib/api-client.ts';

// Execute the actual hook with controlled HTTP/socket scheduling. Only expose
// private callbacks in memory; no copy of the synchronization algorithm.
function harness(options = {}) {
  const session = { accountId: 'self', accessToken: 'test' }, slots = [], effects = [], sockets = [], calls = [], intervals = [];
  let cursor = 0, request = async (path, options) => {
    if (path.startsWith('/api/chat/requests')) return [];
    if (path.startsWith('/api/pages/')) {
      const id = path.split('/').at(-1);
      return { id, name: `Fanpage ${id}`, category: 'Cafe', description: null, avatarUrl: null, coverUrl: null, ownerId: 'self', followerCount: 0, verified: true, officialPlaceId: 'place-1', verifiedAt: '2026-11-28T00:00:00Z', createdAt: '2026-11-28T00:00:00Z' };
    }
    if (path.startsWith('/api/users/')) return { id: path.split('/').at(-1), fullName: 'Person' };
    if (path === '/api/chat/conversations') { const chat = { id: 'chat', type: 'PRIVATE', participantIds: ['self', 'friend'] }; return options?.method === 'POST' ? chat : [chat]; }
    if (path.includes('/messages')) return { content: [], last: true };
  };
  const api = { getSession: () => session, getVersion: () => 0, subscribe: () => () => {}, request: (...args) => { calls.push(args); return Promise.resolve(request(...args)); } };
  const hooks = {
    createContext: () => ({}), useContext: () => null,
    useState: initial => { const i = cursor++; if (!(i in slots)) slots[i] = initial; return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }]; },
    useRef: initial => { const i = cursor++; return slots[i] ||= { current: initial }; },
    useCallback: (callback, deps) => {
      const i = cursor++;
      const prev = slots[i];
      if (prev && Array.isArray(deps) && Array.isArray(prev.deps) && deps.length === prev.deps.length && deps.every((d, idx) => Object.is(d, prev.deps[idx]))) {
        return prev.fn;
      }
      slots[i] = { fn: callback, deps };
      return callback;
    },
    useMemo: callback => callback(),
    useEffect: callback => effects.push(callback), useSyncExternalStore: () => session,
  };
  class Socket {
    constructor(options) { this.options = options; this.sent = []; sockets.push(this); }
    connect() { return Promise.resolve(); }
    reconnect() { return Promise.resolve(); }
    send(dest, payload) { this.sent.push([dest, payload]); }
    isConnected() { return true; }
    disconnect() {}
  }
  const source = readFileSync(new URL('../src/components/social-provider.tsx', import.meta.url), 'utf8')
    .replace('    session, ready, loading:', '    __test: { receiveMessage, receiveChatError, receiveChatRequest, receiveReadReceipt, refreshChatRequests, refreshData, loadConversations, renderNotifications, refreshNotifications, setReady, chatSocket }, session, ready, loading:')
    + '\nexport { useSocialState };';
  const exports = {};
  runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText, {
    exports, require: name => name === 'react' ? hooks : name.includes('api-client') ? { api, ApiError, SessionChangedError } : name.includes('adapters') ? adapters : name.includes('chat-request-contract') ? chatRequestContract : name.includes('chat-request-api') ? chatRequestApi : name.includes('fanpage-contract') ? fanpageContract : name.includes('i18n') ? i18n : name.includes('route') ? route : name.includes('place-contract') ? placeContract : name.includes('place-post-contract') ? postContract : name.includes('profile-contract') ? profileContract : name.includes('saved-contract') ? savedContract : name.includes('social-relationship-contract') ? socialContract : name.includes('realtime') ? { StompConnection: Socket } : name.includes('notification-link') ? notificationLink : name.includes('ui-error') ? uiError : name.includes('load-state') ? loadState : {},
    window: { location: { pathname: options.pathname ?? '/messages/friend', origin: 'http://localhost' } }, process: { env: {} }, URL, URLSearchParams,
    setTimeout: (...args) => { const timer = setTimeout(...args); timer.unref(); return timer; }, clearTimeout,
    setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; }, clearInterval, FormData, Blob, File,
  });
  const render = () => {
    cursor = 0; effects.length = 0;
    const state = exports.useSocialState();
    // React flushes commit-time effects; the post-cache snapshot must be current before any action.
    for (const effect of effects) if (String(effect).includes('postCache.current =')) effect();
    return state;
  };
  return { render, effects, sockets, calls, intervals, setRequest: fn => { const previous = request; request = (path, options) => fn(path, options, previous); } };
}
const message = (id, extra = {}) => ({ id, conversationId: 'chat', senderId: 'self', content: 'same text', sentAt: '2026-10-25T01:00:00Z', ...extra });
const tick = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

test('late open-history snapshot preserves a newer socket message exactly once', async () => {
  const h = harness(); let state = h.render();
  await state.__test.loadConversations();
  let release;
  h.setRequest((path, options, previous) => path.includes('/messages') ? new Promise(resolve => { release = resolve; }) : previous(path, options));
  const opening = state.openConversation('friend'); await tick();
  await state.__test.receiveMessage(message('new'));
  release({ content: [], last: true }); await opening;
  assert.deepEqual(Array.from(h.render().conversations.friend.messages, item => item.id), ['new']);
});

test('late conversation refresh preserves realtime messages and other conversations', async () => {
  const h = harness(), state = h.render(); await state.__test.loadConversations();
  let release;
  h.setRequest((path, options, previous) => {
    if (path === '/api/chat/conversations' && options?.body?.participantIds[0] === 'other') return { id: 'chat-other', participantIds: ['self', 'other'] };
    if (path.includes('/chat-other/messages')) return { content: [], last: true };
    return path.includes('/messages') ? new Promise(resolve => { release = resolve; }) : previous(path, options);
  });
  const loading = state.__test.loadConversations(); await tick();
  await state.openConversation('other');
  await state.__test.receiveMessage(message('new'));
  release({ content: [], last: true }); await loading;
  assert.deepEqual(Array.from(h.render().conversations.friend.messages, item => item.id), ['new']);
  assert.equal(h.render().conversations.other.id, 'chat-other');
});

test('reconnect backfills history immediately and marks the open conversation read', async () => {
  const h = harness(); h.render().__test.setReady(true); h.render();
  const socketEffect = h.effects.find(effect => effect.toString().includes('new realtime_1.StompConnection'));
  assert.ok(socketEffect, 'socket lifecycle effect located'); socketEffect(); await tick();
  h.sockets[0].options.onStatus(false); h.sockets[0].options.onStatus(true); await tick();
  assert.ok(h.calls.some(([path]) => path.includes('/messages')), 'connected transition loads missed history before polling');
  assert.ok(h.calls.some(([path, options]) => path.endsWith('/read') && options?.method === 'POST'));
});

test('an old echo cannot acknowledge a pending same-content send; a fresh ID can', async () => {
  const h = harness(), state = h.render();
  h.setRequest((path, options, previous) => path.includes('/messages') ? { content: [message('old')], last: true } : previous(path, options));
  await state.__test.loadConversations();
  state.__test.chatSocket.current = { connect: async () => {}, send: () => {} };
  let confirmed = false;
  const sending = state.sendMessage('friend', 'same text').then(() => { confirmed = true; }); await tick();
  await state.__test.receiveMessage(message('old')); await tick();
  assert.equal(confirmed, false, 'replayed ID must leave draft pending');
  await state.__test.receiveMessage(message('fresh')); await sending;
  assert.equal(confirmed, true);
});

test('attachment metadata must match before an echo confirms the pending send', async () => {
  const h = harness(), state = h.render(); await state.__test.loadConversations();
  state.__test.chatSocket.current = { connect: async () => {}, send: () => {} };
  let confirmed = false;
  const sending = state.sendMessage('friend', 'same text', { mediaUrl: '/file.pdf' }).then(() => { confirmed = true; }); await tick();
  await state.__test.receiveMessage(message('unrelated')); await tick(); assert.equal(confirmed, false);
  await state.__test.receiveMessage(message('reply', { mediaUrl: '/file.pdf' })); await sending;
});

test('comment notification IDs never become post routes', async () => {
  const h = harness(), state = h.render();
  await state.__test.renderNotifications(['POST', 'COMMENT'].map(targetType => ({ id: targetType, type: 'REACTION', actorId: 'friend', targetType, targetId: targetType === 'POST' ? 'post-id' : 'comment-id', createdAt: '2026-10-25T01:00:00Z' })));
  const notifications = h.render().notifications;
  assert.equal(notifications[0].href, '/post/post-id');
  assert.equal(notifications[1].href, '/notifications');
});

test('an empty permission-filtered page does not stop loading older notifications', async () => {
  const h = harness();
  const item = id => ({ id, type: 'FOLLOW', actorId: 'friend', targetType: 'USER', targetId: 'friend', read: false, createdAt: '2026-11-28T01:00:00Z' });
  h.setRequest((path, options, previous) => {
    if (!path.startsWith('/api/notifications/me')) return previous(path, options);
    const page = Number(new URLSearchParams(path.split('?')[1]).get('page'));
    // Page 1 was emptied by a block filter on the server; page 2 still has an older notification.
    return [{ content: [item('n1')], totalPages: 3, last: false }, { content: [], totalPages: 3, last: false },
      { content: [item('n3')], totalPages: 3, last: true }][page];
  });
  const state = h.render();
  await state.__test.refreshNotifications();
  assert.deepEqual([...h.render().notifications.map(n => n.id)], ['n1', 'n3']);
  assert.equal(h.calls.filter(([path]) => path.startsWith('/api/notifications/me')).length, 3);
});

test('restricted notifications show no actor and no link to the withheld post', async () => {
  const h = harness(), state = h.render();
  await state.__test.renderNotifications([{ id: 'n1', type: 'TAG', actorId: null, targetType: null, targetId: null,
    message: 'Nội dung liên quan không còn khả dụng với bạn', restricted: true, read: false, createdAt: '2026-11-28T01:00:00Z' }]);
  const [item] = h.render().notifications;
  assert.equal(item.href, '/notifications');
  assert.equal(item.actorId, undefined);
  assert.equal(item.name, 'Thông báo');
  assert.equal(item.text, 'Nội dung liên quan không còn khả dụng với bạn');
  assert.equal(item.unread, true);
});

// --- SE214-27 deep review fixes -------------------------------------------------

const reviewPlace = (overrides = {}) => ({
  id: 'place-1', name: 'Cà phê Góc Sân', primaryCategoryId: 'cafe', secondaryCategoryIds: [],
  businessStatus: 'ACTIVE', recordStatus: 'ACTIVE',
  location: { address: '227 Nguyễn Văn Cừ', latitude: 10.77, longitude: 106.66 }, ...overrides,
});

test('Critical #2: addComment omits targetOwnerId and does not fetch /api/posts/{id}', async () => {
  const h = harness();
  h.setRequest((path, options, previous) => {
    if (path === '/api/comments' && options?.method === 'POST') return { id: 'comment-1', authorId: 'self', content: options.body.content, createdAt: '2026-11-23T08:00:00Z' };
    if (path.startsWith('/api/comments?')) return [];
    return previous(path, options);
  });
  const state = h.render();
  await state.addComment('post-9', 'Hay quá'); await tick();
  assert.equal(h.calls.some(([path]) => path === '/api/posts/post-9'), false, 'addComment must not request /api/posts/{id}');
  const posted = h.calls.find(([path, options]) => path === '/api/comments' && options?.method === 'POST');
  assert.ok(posted, 'POST /api/comments was sent');
  assert.equal('targetOwnerId' in posted[1].body, false, 'POST /api/comments must omit targetOwnerId');
  assert.equal(posted[1].body.targetType, 'POST');
  assert.equal(posted[1].body.targetId, 'post-9');
  assert.equal(posted[1].body.content, 'Hay quá');
});

test('Important #4: openComposerForPlace resets attributes across categories and unlocks a closed Place', () => {
  const h = harness();
  const state = h.render();
  state.setComposerDraft({
    text: 'Đánh giá', attachments: [], audience: null, postType: 'REVIEW',
    target: { kind: 'place', place: reviewPlace() }, authorScore: 4,
    attributes: [{ attributeId: 'drink-quality', score: 4 }],
  });
  state.openComposerForPlace(reviewPlace({ id: 'place-2', primaryCategoryId: 'restaurant-food' }));
  let draft = h.render().composerDraft;
  assert.deepEqual(Array.from(draft.attributes), [], 'a new category clears incompatible attributes');
  assert.equal(draft.authorScore, null, 'the old score cannot be reused for a new category');

  state.setComposerDraft({ ...draft, postType: 'REVIEW', authorScore: 3 });
  state.openComposerForPlace(reviewPlace({ id: 'place-3', businessStatus: 'TEMPORARILY_CLOSED' }));
  draft = h.render().composerDraft;
  assert.equal(draft.postType, 'SHARE', 'a temporarily closed Place cannot stay on REVIEW');
  assert.equal(draft.authorScore, null);
});

const emptyPage = { content: [], page: 0, size: 50, totalElements: 0, totalPages: 0, last: true };
/** Collection endpoints the provider always loads alongside the feed. */
const collectionStub = path => {
  if (
    path.startsWith('/api/users/me/friends') ||
    path.startsWith('/api/users/me/following') ||
    path.startsWith('/api/users/me/blocked') ||
    path.startsWith('/api/users/me/friend-requests') ||
    path.startsWith('/api/saved/mine')
  ) return emptyPage;
  if (path.startsWith('/api/users/me/suggestions')) return [];
  if (path.startsWith('/api/users/me')) return { id: 'self', fullName: 'Self' };
  return undefined;
};

test('Important #5: Feed ids come from hydrated posts and never include ANONYMOUS_READ_ONLY', async () => {
  const h = harness();
  h.setRequest((path, options, previous) => {
    const stub = collectionStub(path);
    if (stub !== undefined) return stub;
    if (path.startsWith('/api/feed/me')) return [
      { postId: 'post-full-1', postType: 'SHARE', visibility: 'PUBLIC', placeId: 'place-1', publishStatus: 'PUBLISHED', publishedAt: '2026-11-23T08:00:00Z', accessMode: 'FULL', author: { id: 'author-7' }, content: 'A' },
      { postId: 'post-anon-1', postType: 'REVIEW', accessMode: 'ANONYMOUS_READ_ONLY', author: null, content: 'B' },
    ];
    return previous(path, options);
  });
  const state = h.render();
  await state.refreshData(); await tick();
  const current = h.render();
  assert.deepEqual(Array.from(current.feedPosts).map(post => post.id), ['post-full-1']);
  assert.equal(current.feedPosts[0].audience, 'Public');
});

test('Important #5: the server version survives create and visibility upgrade', async () => {
  const h = harness();
  h.setRequest((path, options, previous) => {
    const stub = collectionStub(path);
    if (stub !== undefined) return stub;
    if (path.startsWith('/api/feed/me')) return [
      { postId: 'post-friends', postType: 'SHARE', visibility: 'FRIENDS', placeId: 'place-1', publishStatus: 'PUBLISHED', publishedAt: '2026-11-23T08:00:00Z', accessMode: 'FULL', author: { id: 'self' }, version: 3, content: 'A' },
    ];
    if (path === '/api/posts' && options?.method === 'POST') return { postId: 'post-new', postType: 'SHARE', visibility: 'PUBLIC', placeId: 'place-1', publishStatus: 'PUBLISHED', editCount: 0, version: 1 };
    if (path === '/api/posts/post-new') return { postId: 'post-new', postType: 'SHARE', visibility: 'PUBLIC', placeId: 'place-1', publishStatus: 'PUBLISHED', publishedAt: '2026-11-23T08:00:00Z', accessMode: 'FULL', author: { id: 'self' }, version: 5, content: 'Mới' };
    if (path.endsWith('/visibility') && options?.method === 'PATCH') return { postId: 'post-friends', postType: 'SHARE', visibility: 'PUBLIC', placeId: 'place-1', publishStatus: 'PUBLISHED', version: 9 };
    return previous(path, options);
  });
  const state = h.render();
  await state.refreshData(); await tick();
  assert.equal(h.render().feedPosts[0].version, 3, 'hydrated version is kept');

  await state.createTypedPost({ postType: 'SHARE', visibility: 'PUBLIC', placeId: 'place-1', content: 'Mới' }, 'key-1'); await tick();
  const created = h.render().posts.find(post => post.id === 'post-new');
  assert.equal(created?.version, 5, 'the read-back PostFull version wins over the POST response');

  await state.upgradePostVisibility('post-friends', 3, 'key-2'); await tick();
  const upgraded = h.render().feedPosts.find(post => post.id === 'post-friends');
  assert.equal(upgraded.audience, 'Public');
  assert.equal(upgraded.version, 9, 'the PATCH response version is the source of truth');
});

// --- SE214-38 (#42) friendship, follow, block & privacy matrix ---------------

const privacyPost = (id, authorId, privacy = 'PUBLIC') =>
  ({ id, authorId, content: `post ${id}`, privacy, createdAt: '2026-11-23T08:00:00Z' });
const authorPage = content => ({ content, page: 0, size: 50, totalElements: content.length, totalPages: 1, last: true });

test('AC2 / Review Focus #1: loadProfile keeps only the latest backend-authoritative author post ids', async () => {
  const h = harness();
  let authored = [privacyPost('p-fr', 'user-2', 'FRIENDS'), privacyPost('p-pub', 'user-2')];
  h.setRequest((path, options, previous) => {
    const stub = collectionStub(path); if (stub !== undefined) return stub;
    if (path === '/api/users/user-2') return { id: 'user-2', fullName: 'Bạn Kiểm Thử' };
    if (path.startsWith('/api/posts/author/user-2')) return authorPage(authored);
    if (path === '/api/users/user-2/follow-status') return { following: true, followerCount: 1, followingCount: 2 };
    if (path === '/api/users/user-2/friendship-status') return { status: 'FRIENDS', friendshipId: 'friendship-2' };
    return previous(path, options);
  });
  const state = h.render();
  await state.loadProfile('user-2'); await tick();
  let current = h.render();
  assert.deepEqual(Array.from(current.profilePostIds['user-2']), ['p-fr', 'p-pub']);
  assert.deepEqual({ ...current.friendshipStatuses['user-2'] }, { status: 'FRIENDS', friendshipId: 'friendship-2' });
  assert.equal(current.following.includes('user-2'), true);

  authored = [privacyPost('p-pub', 'user-2')]; // Backend stops authorizing the FRIENDS post.
  await h.render().loadProfile('user-2'); await tick();
  current = h.render();
  assert.deepEqual(Array.from(current.profilePostIds['user-2']), ['p-pub'], 'profile ids follow the Backend answer, not the global cache');
});

test('AC1 / Review Focus #2: requestFriend caches PENDING_SENT and cancelFriendRequest reads the server friendship id', async () => {
  let status = { status: 'PENDING_SENT', friendshipId: 'friendship-9' };
  const handle = (path, options, previous) => {
    const stub = collectionStub(path); if (stub !== undefined) return stub;
    if (path === '/api/users/user-3/friend-request' && options?.method === 'POST') return { id: 'friendship-9', requesterId: 'self', addresseeId: 'user-3', status: 'PENDING' };
    if (path === '/api/users/user-3/friendship-status') return status;
    if (path === '/api/users/friend-requests/friendship-9/decline' && options?.method === 'PUT') return { id: 'friendship-9', status: 'DECLINED' };
    if (path === '/api/users/friend-requests/friendship-11/decline' && options?.method === 'PUT') return { id: 'friendship-11', status: 'DECLINED' };
    return previous(path, options);
  };
  const h = harness(); h.setRequest(handle);
  const state = h.render();
  await state.requestFriend('user-3'); await tick();
  assert.deepEqual({ ...h.render().friendshipStatuses['user-3'] }, { status: 'PENDING_SENT', friendshipId: 'friendship-9' });

  await h.render().cancelFriendRequest('user-3'); await tick();
  assert.ok(h.calls.some(([path, options]) => path === '/api/users/friend-requests/friendship-9/decline' && options?.method === 'PUT'), 'cancel reuses the cached friendship id');
  assert.deepEqual({ ...h.render().friendshipStatuses['user-3'] }, { status: 'NONE', friendshipId: null });

  // Reload path: no locally cached friendshipId, so the id comes from friendship-status instead of a 404.
  const reloaded = harness(); reloaded.setRequest(handle);
  reloaded.render();
  status = { status: 'PENDING_SENT', friendshipId: 'friendship-11' };
  await reloaded.render().cancelFriendRequest('user-3'); await tick();
  assert.ok(reloaded.calls.some(([path]) => path === '/api/users/user-3/friendship-status'), 'friendship id is recovered from the Backend');
  assert.ok(reloaded.calls.some(([path, options]) => path === '/api/users/friend-requests/friendship-11/decline' && options?.method === 'PUT'));
});

test('AC2: removeFriend purges the target FRIENDS posts from posts, feedIds and profilePostIds', async () => {
  const h = harness();
  let feed = [privacyPost('p-pub', 'user-2'), privacyPost('p-fr', 'user-2', 'FRIENDS')];
  h.setRequest((path, options, previous) => {
    const stub = collectionStub(path); if (stub !== undefined) return stub;
    if (path === '/api/users/user-2') return { id: 'user-2', fullName: 'Bạn Kiểm Thử' };
    if (path.startsWith('/api/feed/me')) return feed;
    if (path.startsWith('/api/posts/author/user-2')) return authorPage([...feed]);
    if (path === '/api/users/user-2/follow-status') return { following: true, followerCount: 1, followingCount: 1 };
    if (path === '/api/users/user-2/friendship-status') return { status: 'FRIENDS', friendshipId: 'friendship-2' };
    if (path === '/api/users/friends/user-2' && options?.method === 'DELETE') { feed = [privacyPost('p-pub', 'user-2')]; return null; }
    return previous(path, options);
  });
  const state = h.render();
  await state.refreshData(); await tick();
  await h.render().loadProfile('user-2'); await tick();
  assert.deepEqual(Array.from(h.render().feedPosts).map(post => post.id), ['p-pub', 'p-fr']);

  await h.render().removeFriend('user-2'); await tick();
  const current = h.render();
  assert.ok(h.calls.some(([path, options]) => path === '/api/users/friends/user-2' && options?.method === 'DELETE'));
  assert.deepEqual(Array.from(current.posts).map(post => post.id).filter(id => id.startsWith('p-')), ['p-pub'], 'revoked FRIENDS post leaves the global cache');
  assert.deepEqual(Array.from(current.feedPosts).map(post => post.id), ['p-pub']);
  assert.deepEqual(Array.from(current.profilePostIds['user-2']), ['p-pub']);
  assert.deepEqual({ ...current.friendshipStatuses['user-2'] }, { status: 'NONE', friendshipId: null });
  assert.equal(current.friends.includes('user-2'), false);
});

test('AC3 / AT-37: blockUser purges target posts but never the existing conversation history', async () => {
  const h = harness();
  let blocked = ['user-2'], feed = [privacyPost('p-pub', 'user-2'), privacyPost('p-fr', 'user-2', 'FRIENDS')];
  const history = { id: 'message-1', conversationId: 'conversation-1', senderId: 'user-2', content: 'Tin nhắn từ backend', sentAt: '2026-11-23T08:00:00Z', readBy: [] };
  h.setRequest((path, options, previous) => {
    if (path.startsWith('/api/users/me/blocked')) return { content: blocked.map(id => ({ id, fullName: 'Blocked' })), page: 0, size: 50, totalElements: blocked.length, totalPages: blocked.length ? 1 : 0, last: true };
    if (path.startsWith('/api/users/me/friends')) return authorPage([{ id: 'user-2', fullName: 'Bạn Kiểm Thử' }]);
    if (path.startsWith('/api/users/me/friend-requests')) return authorPage([{ id: 'friendship-1', requesterId: 'user-3', addresseeId: 'self', status: 'PENDING' }]);
    if (path === '/api/users/user-3') return { id: 'user-3', fullName: 'C' };
    const stub = collectionStub(path); if (stub !== undefined) return stub;
    if (path === '/api/users/user-2') return { id: 'user-2', fullName: 'Bạn Kiểm Thử' };
    if (path.startsWith('/api/feed/me')) return feed;
    if (path.startsWith('/api/posts/author/user-2')) return authorPage([...feed]);
    if (path === '/api/users/user-2/follow-status') return { following: true, followerCount: 1, followingCount: 1 };
    if (path === '/api/users/user-2/friendship-status') return { status: 'FRIENDS', friendshipId: 'friendship-2' };
    if (path === '/api/users/user-2/block' && ['POST', 'DELETE'].includes(options?.method)) {
      if (options.method === 'POST') { blocked = ['user-2']; feed = []; } else { blocked = []; }
      return null;
    }
    if (path === '/api/chat/conversations' && options?.method === 'POST') return { id: 'conversation-1', type: 'PRIVATE', participantIds: ['self', 'user-2'] };
    if (path.startsWith('/api/chat/conversations/conversation-1/messages')) return authorPage([history]);
    if (path === '/api/chat/conversations/conversation-1/read') return null;
    return previous(path, options);
  });
  const state = h.render();
  await state.refreshData(); await tick();
  assert.deepEqual(Array.from(h.render().blocked), ['user-2'], 'blocked list is loaded from /api/users/me/blocked');
  assert.equal(h.render().friends.includes('user-2'), false, 'blocked id is filtered out of friends');

  await h.render().openConversation('user-2'); await tick();

  await h.render().unblockUser('user-2'); await tick();
  assert.deepEqual(Array.from(h.render().blocked), []);
  assert.equal(h.render().friends.includes('user-2'), true, 'unblocked friend is restored on refresh');
  assert.ok(h.calls.some(([path, options]) => path === '/api/users/user-2/block' && options?.method === 'DELETE'));

  await h.render().blockUser('user-2'); await tick();
  const current = h.render();
  assert.ok(h.calls.some(([path, options]) => path === '/api/users/user-2/block' && options?.method === 'POST'));
  assert.deepEqual(Array.from(current.blocked), ['user-2']);
  assert.equal(current.friends.includes('user-2'), false, 'a block clears the friendship row (FriendshipService.block)');
  assert.equal(current.requests.includes('user-3'), true, 'an unrelated pending request survives a block on someone else');
  assert.equal(current.following.includes('user-2'), false);
  assert.deepEqual(Array.from(current.profilePostIds['user-2']), []);
  assert.deepEqual(Array.from(current.posts).map(post => post.id).filter(id => id.startsWith('p-')), [], 'every cached post of the blocked user is purged');
  assert.deepEqual(Array.from(current.conversations['user-2'].messages).map(item => item.text), ['Tin nhắn từ backend'], 'AT-37 keeps prior chat history');
});

test('AC3 / Review Focus #5: account reset clears blocked, friendshipStatuses and profilePostIds', async () => {
  const h = harness();
  let blocked = [];
  h.setRequest((path, options, previous) => {
    if (path.startsWith('/api/users/me/blocked')) return { content: blocked.map(id => ({ id, fullName: 'Blocked' })), page: 0, size: 50, totalElements: blocked.length, totalPages: blocked.length ? 1 : 0, last: true };
    const stub = collectionStub(path); if (stub !== undefined) return stub;
    if (path === '/api/users/user-2/block' && options?.method === 'POST') { blocked = ['user-2']; return null; }
    if (path === '/api/users/user-2/block' && options?.method === 'DELETE') { blocked = []; return null; }
    if (path === '/api/users/user-2') return { id: 'user-2', fullName: 'B' };
    if (path === '/api/users/user-3') return { id: 'user-3', fullName: 'C' };
    if (path.startsWith('/api/posts/author/')) return authorPage([privacyPost('p-a', 'user-3')]);
    if (path.endsWith('/friendship-status')) return { status: 'NONE', friendshipId: null };
    if (path.endsWith('/follow-status')) return { following: false, followerCount: 0, followingCount: 0 };
    return previous(path, options);
  });
  const first = h.render();
  await first.blockUser('user-2'); await tick();
  await h.render().loadProfile('user-3'); await tick();
  assert.deepEqual(Array.from(h.render().blocked), ['user-2']);
  assert.deepEqual(Array.from(h.render().profilePostIds['user-3']), ['p-a']);

  h.render().__test.setReady(true);
  h.render();
  h.setRequest(() => Promise.reject(new Error('signed out')));
  const reset = h.effects.find(effect => effect.toString().includes('profileCache.current.clear'));
  assert.ok(reset, 'session reset effect located');
  reset(); await tick();
  const current = h.render();
  assert.deepEqual(Array.from(current.blocked), []);
  assert.deepEqual(Object.keys(current.friendshipStatuses), []);
  assert.deepEqual(Object.keys(current.profilePostIds), []);
});


test('AC3 / AT-37: a STOMP ERROR frame rejects the in-flight send with the translated block reason', async () => {
  const h = harness(); h.render().__test.setReady(true); const state = h.render();
  const socketEffect = h.effects.find(effect => effect.toString().includes('new realtime_1.StompConnection'));
  assert.ok(socketEffect, 'socket lifecycle effect located');
  h.setRequest((path, options, previous) => {
    if (path === '/api/chat/conversations' && options?.method === 'POST') return { id: 'chat', type: 'PRIVATE', participantIds: ['self', 'friend'] };
    if (path.includes('/messages')) return authorPage([{ id: 'old', conversationId: 'chat', senderId: 'friend', content: 'Tin nhắn từ backend', sentAt: '2026-11-23T08:00:00Z' }]);
    return previous(path, options);
  });
  socketEffect(); await tick();
  await state.__test.loadConversations(); await tick();
  assert.deepEqual(Array.from(h.render().conversations.friend.messages).map(item => item.text), ['Tin nhắn từ backend']);

  let settled;
  const sending = state.sendMessage('friend', 'Tin bị chặn').then(() => (settled = 'resolved'), error => (settled = error));
  await tick();
  h.sockets[0].options.onError('You cannot message this user because a block exists between you');
  const toastAfterFrame = h.render().toast;
  await sending;
  assert.equal(settled instanceof Error, true, 'the pending send is rejected, never confirmed');
  assert.equal(settled.status, 403, 'a block rejection carries Forbidden, not the network code');
  assert.match(settled.message, /chặn/i, 'the reason is the Vietnamese block copy, not the raw English frame body');
  assert.match(toastAfterFrame, /chặn/i, 'the toast names the block as well');
  assert.deepEqual(Array.from(h.render().conversations.friend.messages).map(item => item.text), ['Tin nhắn từ backend'],
    'AT-37: prior chat history survives a rejected send');
});

test('AT-37: a plain socket drop still reports the generic disconnect copy', async () => {
  const h = harness(); h.render().__test.setReady(true); const state = h.render();
  const socketEffect = h.effects.find(effect => effect.toString().includes('new realtime_1.StompConnection'));
  socketEffect(); await tick();
  await state.__test.loadConversations(); await tick();
  let settled;
  const sending = state.sendMessage('friend', 'Tin chờ xác nhận').then(() => (settled = 'resolved'), error => (settled = error));
  await tick();
  h.sockets[0].options.onStatus(false);
  await sending;
  assert.equal(settled instanceof Error, true);
  assert.equal(settled.status, 0, 'a real drop is not a block');
  assert.match(settled.message, /Kết nối chat bị ngắt/, 'the generic disconnect copy is preserved');
});

test('AC3 / AT-37: refreshData keeps a blocked id out of following even when follow-status still says true', async () => {
  const h = harness();
  let friends = [{ id: 'user-2', fullName: 'Bạn Kiểm Thử' }], blocked = [{ id: 'user-2', fullName: 'Bạn Kiểm Thử' }];
  h.setRequest((path, options, previous) => {
    if (path.startsWith('/api/users/me/blocked')) return authorPage(blocked);
    if (path.startsWith('/api/users/me/friends')) return authorPage(friends);
    const stub = collectionStub(path); if (stub !== undefined) return stub;
    if (path.startsWith('/api/feed/me')) return [];
    if (path.startsWith('/api/posts/author/user-2')) return authorPage([]);
    if (path === '/api/users/user-2') return { id: 'user-2', fullName: 'Bạn Kiểm Thử' };
    // FriendshipService.block does not delete the Follow row, so the Backend still answers true.
    if (path === '/api/users/user-2/follow-status') return { following: true, followerCount: 1, followingCount: 1 };
    if (path === '/api/users/user-2/friendship-status') return { status: 'FRIENDS', friendshipId: 'friendship-2' };
    return previous(path, options);
  });
  await h.render().refreshData(); await tick();
  let current = h.render();
  assert.deepEqual(Array.from(current.blocked), ['user-2']);
  assert.equal(current.friends.includes('user-2'), false, 'a blocked id never enters friends');
  assert.equal(current.following.includes('user-2'), false, 'a blocked id never re-enters following');
  assert.ok(!h.calls.some(([path]) => path === '/api/users/user-2/follow-status'), 'a blocked id is not polled for follow state');
  assert.deepEqual({ ...current.friendshipStatuses['user-2'] }, { status: 'NONE', friendshipId: null }, 'a blocked id is reset to NO_RELATION');

  await h.render().loadProfile('user-2'); await tick();
  current = h.render();
  assert.equal(current.following.includes('user-2'), false, 'loadProfile skips follow-status for a blocked id');
  assert.ok(!h.calls.some(([path]) => path === '/api/users/user-2/follow-status'), 'loadProfile never polls follow-status for a blocked id');

  friends = []; blocked = [];
  await h.render().refreshData(); await tick();
  current = h.render();
  assert.equal(current.friendshipStatuses['user-3'], undefined, 'an unknown id gets no invented entry');
  assert.equal(current.friendshipStatuses['user-2']?.status, 'NONE', 'a FRIENDS entry the Backend no longer lists never survives as FRIENDS');
  assert.deepEqual(Array.from(current.friends), []);
});

test('PR #64 review: blockUser best-effort unfollows so unblock does not snap back to following', async () => {
  const h = harness();
  let blocked = [], following = true, failUnfollow = false;
  h.setRequest((path, options, previous) => {
    if (path.startsWith('/api/users/me/blocked')) return authorPage(blocked.map(id => ({ id, fullName: 'Bạn Kiểm Thử' })));
    if (path.startsWith('/api/users/me/friends')) return authorPage([]);
    const stub = collectionStub(path); if (stub !== undefined) return stub;
    if (path.startsWith('/api/feed/me')) return [];
    if (path.startsWith('/api/posts/author/user-2')) return authorPage([]);
    if (path === '/api/users/user-2') return { id: 'user-2', fullName: 'Bạn Kiểm Thử' };
    if (path === '/api/users/user-2/friendship-status') return { status: 'NONE', friendshipId: null };
    if (path === '/api/users/user-2/follow-status') return { following, followerCount: following ? 1 : 0, followingCount: 0 };
    if (path === '/api/users/user-2/follow' && options?.method === 'DELETE') {
      if (failUnfollow) return Promise.reject(new ApiError('Transient error', 503));
      following = false;
      return null;
    }
    if (path === '/api/users/user-2/block' && options?.method === 'POST') { blocked = ['user-2']; return null; }
    if (path === '/api/users/user-2/block' && options?.method === 'DELETE') { blocked = []; return null; }
    return previous(path, options);
  });

  await h.render().blockUser('user-2'); await tick();
  const blockIdx = h.calls.findIndex(([path, options]) => path === '/api/users/user-2/block' && options?.method === 'POST');
  const unfollowIdx = h.calls.findIndex(([path, options]) => path === '/api/users/user-2/follow' && options?.method === 'DELETE');
  assert.ok(blockIdx >= 0 && unfollowIdx > blockIdx, 'POST /block is followed by DELETE /follow');
  assert.equal(following, false);

  await h.render().unblockUser('user-2'); await tick();
  await h.render().refreshData(); await tick();
  assert.equal(h.render().following.includes('user-2'), false, 'unblocking does not snap back to following');

  // Best-effort: transient DELETE /follow failure must not fail blockUser itself.
  following = true;
  failUnfollow = true;
  await h.render().blockUser('user-2'); await tick();
  assert.deepEqual(Array.from(h.render().blocked), ['user-2'], 'blockUser completes even when DELETE /follow fails transiently');
  assert.equal(h.render().following.includes('user-2'), false);
});

test('AC2: loadProfile clears stale profilePostIds synchronously, stays absent on 500, and drops out-of-order responses', async () => {
  const h = harness();
  let mode = 'friends';
  let holdFirstAuthor;
  let holdSecondAuthor;
  h.setRequest((path, options, previous) => {
    const stub = collectionStub(path); if (stub !== undefined) return stub;
    if (path === '/api/users/user-2') return { id: 'user-2', fullName: 'Bạn Kiểm Thử' };
    if (path.startsWith('/api/posts/author/user-2')) {
      if (mode === 'friends') return authorPage([privacyPost('p-fr', 'user-2', 'FRIENDS'), privacyPost('p-pub', 'user-2')]);
      if (mode === 'fail') return Promise.reject(new ApiError('Backend error', 500));
      if (mode === 'slow-first') return new Promise(resolve => { holdFirstAuthor = resolve; });
      if (mode === 'slow-second') return new Promise(resolve => { holdSecondAuthor = resolve; });
    }
    if (path === '/api/users/user-2/follow-status') return { following: false, followerCount: 0, followingCount: 0 };
    if (path === '/api/users/user-2/friendship-status') return { status: mode === 'friends' ? 'FRIENDS' : 'NONE', friendshipId: mode === 'friends' ? 'friendship-2' : null };
    return previous(path, options);
  });

  // 1. Initial load populates profilePostIds['user-2'] with the FRIENDS post and syncs friends state.
  await h.render().loadProfile('user-2'); await tick();
  assert.deepEqual(Array.from(h.render().profilePostIds['user-2']), ['p-fr', 'p-pub']);
  assert.equal(h.render().friends.includes('user-2'), true, 'loadProfile syncs FRIENDS into friends');
  assert.deepEqual({ ...h.render().friendshipStatuses['user-2'] }, { status: 'FRIENDS', friendshipId: 'friendship-2' });

  // 2. Revisit with slow-first: profilePostIds['user-2'] must clear synchronously BEFORE fetch resolves.
  mode = 'slow-first';
  const slowLoad = h.render().loadProfile('user-2');
  assert.equal(h.render().profilePostIds['user-2'], undefined, 'stale profilePostIds cleared synchronously before await');
  await tick();

  // 3. A newer revisit (slow-second) starts while slow-first is still in flight; older response must be discarded.
  mode = 'slow-second';
  const newerLoad = h.render().loadProfile('user-2');
  await tick();
  holdSecondAuthor(authorPage([privacyPost('p-pub', 'user-2')]));
  await newerLoad;
  assert.deepEqual(Array.from(h.render().profilePostIds['user-2']), ['p-pub']);
  assert.equal(h.render().friends.includes('user-2'), false, 'loadProfile drops user-2 from friends when status is NONE');
  assert.equal(h.render().friendshipStatuses['user-2'].status, 'NONE');

  // Now the stale first response (containing the revoked FRIENDS post) settles late and must NOT overwrite.
  holdFirstAuthor(authorPage([privacyPost('p-fr', 'user-2', 'FRIENDS'), privacyPost('p-pub', 'user-2')]));
  await slowLoad;
  assert.deepEqual(Array.from(h.render().profilePostIds['user-2']), ['p-pub'], 'out-of-order stale response is discarded');

  // 4. Revisit failing with 500 clears cached profilePostIds and leaves it absent.
  mode = 'fail';
  await assert.rejects(() => h.render().loadProfile('user-2'), err => err instanceof ApiError && err.status === 500);
  assert.equal(h.render().profilePostIds['user-2'], undefined, 'failed loadProfile leaves profilePostIds absent');

  // 5. clearProfilePosts evicts another user's cached ids and invalidates an in-flight load, while leaving self untouched.
  mode = 'slow-first';
  const inFlight = h.render().loadProfile('user-2');
  await tick();
  h.render().clearProfilePosts('user-2');
  holdFirstAuthor(authorPage([privacyPost('p-fr', 'user-2', 'FRIENDS')]));
  await inFlight;
  assert.equal(h.render().profilePostIds['user-2'], undefined, 'clearProfilePosts discards settled in-flight response');
});

// --- SE214-73 (#50) AC1: full profile fields, avatar and cover -------------------------------

const profileDto = extra => ({ id: 'self', fullName: 'Thiên Sơn', bio: 'Hồ sơ từ backend', location: 'TP. Hồ Chí Minh', ...extra });

test('AC1: toPerson hydrates dob, gender, workplace and readReceiptsEnabled', () => {
  const person = adapters.toPerson(profileDto({ dob: '2002-05-14', gender: 'FEMALE', workplace: 'UIT', readReceiptsEnabled: false }));
  assert.equal(person.dob, '2002-05-14');
  assert.equal(person.gender, 'FEMALE');
  assert.equal(person.workplace, 'UIT');
  assert.equal(person.readReceiptsEnabled, false);
  const bare = adapters.toPerson({ id: 'u', fullName: 'U' });
  assert.equal(bare.dob, undefined);
  assert.equal(bare.gender, undefined);
  assert.equal(bare.workplace, undefined);
  assert.equal(bare.readReceiptsEnabled, undefined, 'a missing flag is unknown, never assumed');
});

test('AC1: refreshData hydrates the full profile onto self', async () => {
  const h = harness();
  h.setRequest((path, options, previous) => {
    if (path === '/api/users/me') return profileDto({ dob: '2000-01-01', gender: 'OTHER', workplace: 'UIT', readReceiptsEnabled: true });
    if (path.startsWith('/api/users/me/blocked')) return emptyPage;
    if (path.startsWith('/api/feed/me')) return [];
    const stub = collectionStub(path); if (stub !== undefined) return stub;
    return previous(path, options);
  });
  await h.render().refreshData(); await tick();
  const current = h.render().self;
  assert.equal(current.dob, '2000-01-01');
  assert.equal(current.gender, 'OTHER');
  assert.equal(current.workplace, 'UIT');
  assert.equal(current.readReceiptsEnabled, true);
});

test('AC1 / Review Focus #1: updateProfile sends the full payload and omits blank dob and gender', async () => {
  const seen = [];
  const h = harness();
  h.setRequest((path, options, previous) => {
    if (path === '/api/users/me' && options?.method === 'PUT') { seen.push(options.body); return profileDto({ dob: '2002-05-14', gender: 'MALE', workplace: 'UIT', readReceiptsEnabled: false }); }
    const stub = collectionStub(path); if (stub !== undefined) return stub;
    return previous(path, options);
  });
  const state = h.render();
  await state.updateProfile({ name: 'Thiên Sơn', bio: 'Hồ sơ', location: 'Hà Nội', dob: '2002-05-14', gender: 'MALE', workplace: 'UIT', readReceiptsEnabled: false });
  await tick();
  assert.deepEqual(seen[0], { fullName: 'Thiên Sơn', bio: 'Hồ sơ', location: 'Hà Nội', workplace: 'UIT', dob: '2002-05-14', gender: 'MALE', readReceiptsEnabled: false });

  await h.render().updateProfile({ name: 'Thiên Sơn', bio: 'Hồ sơ', location: 'Hà Nội', dob: '', gender: '' });
  await tick();
  assert.deepEqual(seen[1], { fullName: 'Thiên Sơn', bio: 'Hồ sơ', location: 'Hà Nội' });
  assert.ok(!('dob' in seen[1]) && !('gender' in seen[1]), 'an empty string would be an HTTP 400 from LocalDate/Gender');
  assert.equal(h.render().self.gender, 'MALE', 'the saved profile reflects the Backend answer');
});

test('AC1 / Review Focus #1: updateProfile rejects a malformed dob before it reaches the Backend', async () => {
  const h = harness();
  const state = h.render();
  await assert.rejects(() => state.updateProfile({ name: 'Thiên Sơn', bio: '', location: '', dob: '2026-99-99' }), /YYYY-MM-DD/);
  assert.ok(!h.calls.some(([path, options]) => path === '/api/users/me' && options?.method === 'PUT'), 'no request is sent for an invalid date');
});

test('AC1 / Review Focus #2: updateAvatar and updateCover upload then persist the media URL', async () => {
  const uploaded = [], persisted = [];
  const h = harness();
  let url = 'http://fixture/media/AVATAR/self/a-avatar.png';
  h.setRequest((path, options, previous) => {
    if (path === '/api/media/upload') {
      const purpose = options.body.get('purpose');
      uploaded.push({ purpose, size: options.body.get('file').size });
      url = `http://fixture/media/${purpose}/self/a-${purpose.toLowerCase()}.png`;
      return { id: `media-${purpose}`, url };
    }
    if (path === '/api/users/me/avatar' && options.method === 'PUT') { persisted.push(['avatar', options.body.mediaUrl]); return profileDto({ avatarUrl: options.body.mediaUrl }); }
    if (path === '/api/users/me/cover' && options.method === 'PUT') { persisted.push(['cover', options.body.mediaUrl]); return profileDto({ coverUrl: options.body.mediaUrl }); }
    const stub = collectionStub(path); if (stub !== undefined) return stub;
    return previous(path, options);
  });
  const png = new File([new Uint8Array(1024)], 'avatar.png', { type: 'image/png' });
  await h.render().updateAvatar(png);
  await tick();
  assert.deepEqual(uploaded[0], { purpose: 'AVATAR', size: 1024 });
  assert.deepEqual(persisted[0], ['avatar', 'http://fixture/media/AVATAR/self/a-avatar.png']);
  assert.equal(h.render().self.avatar, 'http://fixture/media/AVATAR/self/a-avatar.png');

  const cover = new File([new Uint8Array(2048)], 'cover.webp', { type: 'image/webp' });
  await h.render().updateCover(cover);
  await tick();
  assert.deepEqual(uploaded[1], { purpose: 'COVER', size: 2048 });
  assert.deepEqual(persisted[1], ['cover', 'http://fixture/media/COVER/self/a-cover.png']);
  assert.equal(h.render().self.cover, 'http://fixture/media/COVER/self/a-cover.png');
});

test('AC1 / Review Focus #2: avatar and cover reject non-images and >10 MB before uploading', async () => {
  const h = harness();
  const state = h.render();
  const video = { type: 'video/mp4', size: 2048, name: 'clip.mp4' };
  const huge = { type: 'image/png', size: 10 * 1024 * 1024 + 1, name: 'huge.png' };
  const svg = { type: 'image/svg+xml', size: 512, name: 'icon.svg' };
  await assert.rejects(() => state.updateAvatar(video), /JPG, PNG, GIF/);
  await assert.rejects(() => state.updateCover(video), /JPG, PNG, GIF/);
  await assert.rejects(() => state.updateAvatar(huge), /10 MB/);
  await assert.rejects(() => state.updateCover(huge), /10 MB/);
  await assert.rejects(() => state.updateCover(svg), /JPG, PNG, GIF/);
  assert.ok(!h.calls.some(([path]) => path === '/api/media/upload'), 'nothing is uploaded after a client-side rejection');
});

test('AC3: loadPost 404 and 403 reject without flashing a raw English toast', async () => {
  const h = harness();
  for (const [status, message, code] of [[404, 'Post not found', 'RESOURCE_NOT_FOUND'], [403, 'Forbidden', 'FORBIDDEN']]) {
    h.setRequest((path, options, previous) => {
      if (path === '/api/posts/denied-post') return Promise.reject(new ApiError(message, status, code));
      return previous(path, options);
    });
    await assert.rejects(() => h.render().loadPost('denied-post'), error => error.status === status);
    await tick();
    assert.equal(h.render().toast, '', `HTTP ${status} must not emit a raw English toast`);
  }
  h.setRequest((path, options, previous) => {
    if (path === '/api/posts/error-post') return Promise.reject(new ApiError('Bad gateway', 502));
    return previous(path, options);
  });
  await assert.rejects(() => h.render().loadPost('error-post'), error => error.status === 502);
  await tick();
  assert.ok(h.render().toast.length > 0, 'transient 5xx errors still surface a toast');
});

// --- SE214-51: Sprint 2 typed edit, community rating, and place summary refresh -------------

test('SE214-51: loadPost returns hydrated Post with editCount, version, and reviewAttributes', async () => {
  const h = harness();
  h.setRequest((path, options, previous) => {
    if (path === '/api/posts/post-1') {
      return {
        postId: 'post-1',
        postType: 'REVIEW',
        visibility: 'PUBLIC',
        placeId: 'place-1',
        publishStatus: 'PUBLISHED',
        version: 3,
        editCount: 1,
        accessMode: 'FULL',
        author: { id: 'self', displayName: 'Self' },
        content: 'Cà phê đậm',
        review: { authorScore: 5, attributes: [{ attributeId: 'drink-quality', score: 5 }] },
      };
    }
    if (path.startsWith('/api/reactions/me')) return undefined;
    return previous(path, options);
  });
  const loaded = await h.render().loadPost('post-1');
  assert.equal(loaded?.id, 'post-1');
  assert.equal(loaded?.version, 3);
  assert.equal(loaded?.editCount, 1);
  assert.deepEqual(loaded?.reviewAttributes, [{ attributeId: 'drink-quality', score: 5 }]);
});

test('SE214-51: refreshPlaceSummary fetches detail + rating and updates placesById', async () => {
  const h = harness();
  h.setRequest((path, options, previous) => {
    if (path === '/api/places/place-1') {
      return reviewPlace({ businessStatus: 'TEMPORARILY_CLOSED' });
    }
    if (path === '/api/places/place-1/rating') {
      return { placeId: 'place-1', rating: 4.25, nReview: 3, summaryVersion: 4 };
    }
    return previous(path, options);
  });
  const summary = await h.render().refreshPlaceSummary('place-1');
  assert.equal(summary?.businessStatus, 'TEMPORARILY_CLOSED');
  assert.equal(summary?.rating, 4.25);
  assert.equal(summary?.reviewCount, 3);
  const stored = h.render().placesById['place-1'];
  assert.equal(stored?.rating, 4.25);
  assert.equal(stored?.businessStatus, 'TEMPORARILY_CLOSED');
});

test('SE214-51: editSharePost updates post, syncs loadPost on 409 conflict/limit, and refreshes place on PLACE_CLOSED', async () => {
  const h = harness();
  let mode = 'ok';
  h.setRequest((path, options, previous) => {
    if (path === '/api/posts/share-1') {
      return {
        postId: 'share-1',
        postType: 'SHARE',
        visibility: 'PUBLIC',
        placeId: 'place-1',
        publishStatus: 'PUBLISHED',
        version: mode === 'ok' ? 1 : 4,
        editCount: mode === 'limit' ? 2 : 1,
        accessMode: 'FULL',
        author: { id: 'self', displayName: 'Self' },
        content: mode === 'ok' ? 'Initial' : 'Remote text',
        mediaUrls: ['/api/media/m1/content/a.png'],
      };
    }
    if (path === '/api/shares/share-1' && options?.method === 'PATCH') {
      if (mode === 'ok') {
        return {
          postId: 'share-1',
          postType: 'SHARE',
          editCount: 1,
          remainingEdits: 1,
          version: 2,
          content: 'Edited share',
          mediaUrls: ['/api/media/m2/content/b.png'],
        };
      }
      if (mode === 'conflict') {
        return Promise.reject(new ApiError('Version conflict', 409, 'CONCURRENT_MODIFICATION', { currentVersion: 4, editCount: 1 }));
      }
      if (mode === 'limit') {
        return Promise.reject(new ApiError('Edit limit reached', 409, 'SHARE_EDIT_LIMIT_REACHED', { currentVersion: 4, editCount: 2 }));
      }
      if (mode === 'closed') {
        return Promise.reject(new ApiError('Place is closed', 409, 'PLACE_CLOSED', { businessStatus: 'PERMANENTLY_CLOSED' }));
      }
    }
    if (path === '/api/places/place-1') return reviewPlace({ businessStatus: 'PERMANENTLY_CLOSED' });
    if (path === '/api/places/place-1/rating') return { placeId: 'place-1', rating: 4.0, nReview: 1, summaryVersion: 2 };
    if (path.startsWith('/api/reactions/me')) return undefined;
    return previous(path, options);
  });

  await h.render().loadPost('share-1');
  const res = await h.render().editSharePost('share-1', { expectedVersion: 1, content: 'Edited share', mediaIds: ['m2'] }, 'idem-share-1');
  assert.equal(res.version, 2);
  assert.equal(res.editCount, 1);
  const patchedCall = h.calls.find(([path, opts]) => path === '/api/shares/share-1' && opts?.method === 'PATCH');
  assert.equal(patchedCall[1].headers['Idempotency-Key'], 'idem-share-1');
  const updated = h.render().posts.find(p => p.id === 'share-1');
  assert.equal(updated.text, 'Edited share');
  assert.equal(updated.editCount, 1);
  assert.equal(updated.version, 2);
  assert.equal(updated.media[0].url, '/api/media/m2/content/b.png');

  // 409 CONCURRENT_MODIFICATION awaits loadPost without emitting raw English toast
  mode = 'conflict';
  await assert.rejects(
    () => h.render().editSharePost('share-1', { expectedVersion: 2, content: 'Stale' }, 'idem-share-2'),
    err => err instanceof ApiError && err.code === 'CONCURRENT_MODIFICATION',
  );
  assert.equal(h.render().posts.find(p => p.id === 'share-1')?.version, 4);
  assert.equal(h.render().toast, '');

  // 409 SHARE_EDIT_LIMIT_REACHED awaits loadPost
  mode = 'limit';
  await assert.rejects(
    () => h.render().editSharePost('share-1', { expectedVersion: 4, content: 'Third' }, 'idem-share-3'),
    err => err instanceof ApiError && err.code === 'SHARE_EDIT_LIMIT_REACHED',
  );
  assert.equal(h.render().posts.find(p => p.id === 'share-1')?.editCount, 2);

  // 409 PLACE_CLOSED refreshes place summary
  mode = 'closed';
  await assert.rejects(
    () => h.render().editSharePost('share-1', { expectedVersion: 4, content: 'Closed' }, 'idem-share-4'),
    err => err instanceof ApiError && err.code === 'PLACE_CLOSED',
  );
  assert.equal(h.render().placesById['place-1']?.businessStatus, 'PERMANENTLY_CLOSED');
});

test('SE214-51: editReviewPost updates score/attributes, bumps reviewRatingRevisions, refreshes place, and syncs on 409', async () => {
  const h = harness();
  let conflict = false;
  h.setRequest((path, options, previous) => {
    if (path === '/api/posts/rev-1') {
      return {
        postId: 'rev-1',
        postType: 'REVIEW',
        visibility: 'PUBLIC',
        placeId: 'place-1',
        publishStatus: 'PUBLISHED',
        version: conflict ? 5 : 1,
        editCount: conflict ? 2 : 0,
        accessMode: 'FULL',
        author: { id: 'self', displayName: 'Self' },
        content: 'Initial review',
        review: { authorScore: 3, attributes: [{ attributeId: 'drink-quality', score: 3 }] },
      };
    }
    if (path === '/api/reviews/rev-1' && options?.method === 'PATCH') {
      if (conflict) {
        return Promise.reject(new ApiError('Limit', 409, 'REVIEW_EDIT_LIMIT_REACHED', { currentVersion: 5, editCount: 2 }));
      }
      return { reviewId: 'rev-1', postId: 'rev-1', editCount: 1, remainingEdits: 1, version: 2, ratingRecalculation: 'NOT_NEEDED' };
    }
    if (path === '/api/places/place-1') return reviewPlace();
    if (path === '/api/places/place-1/rating') return { placeId: 'place-1', rating: 4.8, nReview: 2, summaryVersion: 5 };
    if (path.startsWith('/api/reactions/me')) return undefined;
    return previous(path, options);
  });

  await h.render().loadPost('rev-1');
  const res = await h.render().editReviewPost(
    'rev-1',
    { expectedVersion: 1, content: 'Updated review', authorScore: 5, attributes: [{ attributeId: 'drink-quality', score: 5 }] },
    'idem-rev-1',
  );
  assert.equal(res.version, 2);
  const state = h.render();
  const updated = state.posts.find(p => p.id === 'rev-1');
  assert.equal(updated.text, 'Updated review');
  assert.equal(updated.authorScore, 5);
  assert.deepEqual(Array.from(updated.reviewAttributes, item => ({ ...item })), [{ attributeId: 'drink-quality', score: 5 }]);
  assert.equal(updated.editCount, 1);
  assert.equal(state.reviewRatingRevisions['rev-1'], 1);
  assert.equal(state.placesById['place-1']?.rating, 4.8);

  conflict = true;
  await assert.rejects(
    () => h.render().editReviewPost('rev-1', { expectedVersion: 2, content: 'Fail' }, 'idem-rev-2'),
    err => err instanceof ApiError && err.code === 'REVIEW_EDIT_LIMIT_REACHED',
  );
  assert.equal(h.render().posts.find(p => p.id === 'rev-1')?.editCount, 2);
});

test('SE214-51: submitCommunityRating sends PUT, parses summary, refreshes place rating, and account reset clears reviewRatingRevisions', async () => {
  const h = harness();
  h.setRequest((path, options, previous) => {
    if (path === '/api/reviews/rev-9/community-rating' && options?.method === 'PUT') {
      assert.deepEqual({ ...options.body }, { score: 4 });
      assert.equal(options.headers['Idempotency-Key'], 'idem-rate-1');
      return {
        reviewId: 'rev-9',
        authorScore: 5,
        communityCount: 1,
        communityAverage: 4,
        reviewScore: 4.5,
        weight: 2,
        myScore: 4,
        summaryVersion: 2,
      };
    }
    if (path === '/api/places/place-9') return reviewPlace({ id: 'place-9' });
    if (path === '/api/places/place-9/rating') return { placeId: 'place-9', rating: 4.5, nReview: 1, summaryVersion: 2 };
    if (path === '/api/reviews/rev-9' && options?.method === 'PATCH') {
      return { reviewId: 'rev-9', postId: 'rev-9', editCount: 1, remainingEdits: 1, version: 2, ratingRecalculation: 'NOT_NEEDED' };
    }
    return previous(path, options);
  });

  const summary = await h.render().submitCommunityRating('rev-9', 4, 'idem-rate-1', 'place-9');
  assert.equal(summary.reviewScore, 4.5);
  assert.equal(summary.myScore, 4);
  assert.equal(h.render().placesById['place-9']?.rating, 4.5);

  await h.render().editReviewPost('rev-9', { expectedVersion: 1, authorScore: 4 }, 'idem-rev-9');
  assert.equal(h.render().reviewRatingRevisions['rev-9'], 1);

  h.render().__test.setReady(true);
  h.render();
  h.setRequest(() => Promise.reject(new Error('signed out')));
  const reset = h.effects.find(effect => effect.toString().includes('profileCache.current.clear'));
  assert.ok(reset);
  reset();
  await tick();
  assert.deepEqual(Object.keys(h.render().reviewRatingRevisions), []);
});

test('SE214-34: placeRevisions increments on published createTypedPost, attributes-only editReviewPost, and deletePost, and clears on reset', async () => {
  const h = harness();
  let placeRating = 4.0;
  h.setRequest((path, options, previous) => {
    if (path === '/api/posts' && options?.method === 'POST') {
      return {
        postId: 'rev-new-1',
        postType: 'REVIEW',
        visibility: 'PUBLIC',
        placeId: 'place-1',
        publishStatus: 'PUBLISHED',
        editCount: 0,
        version: 1,
      };
    }
    if (path === '/api/posts/rev-new-1' && !options?.method) {
      return {
        postId: 'rev-new-1',
        postType: 'REVIEW',
        visibility: 'PUBLIC',
        placeId: 'place-1',
        publishStatus: 'PUBLISHED',
        version: 1,
        editCount: 0,
        accessMode: 'FULL',
        author: { id: 'self', displayName: 'Self' },
        content: 'Great coffee',
        review: { authorScore: 5, attributes: [{ attributeId: 'drink-quality', score: 5 }] },
      };
    }
    if (path === '/api/reviews/rev-new-1' && options?.method === 'PATCH') {
      return {
        reviewId: 'rev-new-1',
        postId: 'rev-new-1',
        editCount: 1,
        remainingEdits: 1,
        version: 2,
        ratingRecalculation: 'NOT_NEEDED',
      };
    }
    if (path === '/api/posts/rev-new-1' && options?.method === 'DELETE') {
      placeRating = 3.5;
      return null;
    }
    if (path === '/api/places/place-1') return reviewPlace({ id: 'place-1' });
    if (path === '/api/places/place-1/rating') return { placeId: 'place-1', rating: placeRating, nReview: 1, summaryVersion: 2 };
    if (path.startsWith('/api/reactions/me')) return undefined;
    return previous(path, options);
  });

  await h.render().createTypedPost(
    {
      postType: 'REVIEW',
      visibility: 'PUBLIC',
      placeId: 'place-1',
      content: 'Great coffee',
      review: { authorScore: 5, attributes: [{ attributeId: 'drink-quality', score: 5 }] },
    },
    'idem-attr-create-1',
  );
  await tick();
  assert.equal(h.render().placeRevisions['place-1'], 1);

  // Edit ONLY attributes (no authorScore) -> still bumps placeRevisions['place-1']
  await h.render().editReviewPost(
    'rev-new-1',
    { expectedVersion: 1, attributes: [{ attributeId: 'drink-quality', score: 2 }] },
    'idem-attr-edit-1',
  );
  await tick();
  assert.equal(h.render().placeRevisions['place-1'], 2);

  // Delete REVIEW -> bumps placeRevisions['place-1'] and refreshes placesById['place-1']
  await h.render().deletePost('rev-new-1');
  await tick();
  const afterDelete = h.render();
  assert.equal(afterDelete.placeRevisions['place-1'], 3);
  assert.equal(afterDelete.placesById['place-1']?.rating, 3.5);

  // Account reset clears placeRevisions
  afterDelete.__test.setReady(true);
  h.render();
  h.setRequest(() => Promise.reject(new Error('signed out')));
  const reset = h.effects.find(effect => effect.toString().includes('profileCache.current.clear'));
  assert.ok(reset);
  reset();
  await tick();
  assert.deepEqual(Object.keys(h.render().placeRevisions), []);
});

// --- SE214-76 Saved posts synchronization, concurrency & revocation -----------

test('SE214-76: refreshSaved reconciles saved IDs against /api/posts/batch in server recency order with stable identity', async () => {
  const h = harness();
  let savedRows = [
    { id: 's-3', targetType: 'POST', targetId: 'post-3', createdAt: '2026-11-26T03:00:00Z' },
    { id: 's-ghost', targetType: 'POST', targetId: 'post-revoked', createdAt: '2026-11-26T02:00:00Z' },
    { id: 's-reel', targetType: 'REEL', targetId: 'reel-1', createdAt: '2026-11-26T01:30:00Z' },
    { id: 's-1', targetType: 'POST', targetId: 'post-1', createdAt: '2026-11-26T01:00:00Z' },
  ];
  h.setRequest((path, options, previous) => {
    if (path.startsWith('/api/saved/mine')) return authorPage(savedRows);
    if (path.startsWith('/api/posts/batch')) {
      return [
        privacyPost('post-1', 'user-2', 'PUBLIC'),
        privacyPost('post-3', 'user-3', 'PUBLIC'),
      ];
    }
    if (path.startsWith('/api/reactions/me')) return undefined;
    return previous(path, options);
  });

  const s0 = h.render();
  assert.equal(s0.savedSynced, false);
  assert.equal(typeof s0.refreshSaved, 'function');
  const firstRef = s0.refreshSaved;

  const syncedIds = await s0.refreshSaved();
  await tick();
  const s1 = h.render();
  assert.deepEqual(Array.from(syncedIds), ['post-3', 'post-1']);
  assert.deepEqual(Array.from(s1.saved), ['post-3', 'post-1'], 'ghost/revoked and non-POST rows are excluded while preserving recency order');
  assert.equal(s1.savedSynced, true);
  assert.equal(s1.refreshSaved, firstRef, 'refreshSaved keeps a stable useCallback identity across saved state changes');
});

test('SE214-76: concurrent toggleSave shares in-flight promise, returns { saved }, and hydrates unhydrated saved post', async () => {
  const h = harness();
  let releasePut;
  let putCount = 0;
  let isSavedServer = false;
  h.setRequest((path, options, previous) => {
    if (path.startsWith('/api/saved/me?')) {
      return isSavedServer ? { id: 'saved-row-1', targetType: 'POST', targetId: 'post-unhydrated' } : undefined;
    }
    if (path === '/api/saved' && options?.method === 'PUT') {
      putCount++;
      return new Promise(resolve => {
        releasePut = () => {
          isSavedServer = true;
          resolve({ id: 'saved-row-1', targetType: 'POST', targetId: 'post-unhydrated' });
        };
      });
    }
    if (path.startsWith('/api/saved?') && options?.method === 'DELETE') {
      isSavedServer = false;
      return null;
    }
    if (path === '/api/posts/post-unhydrated') {
      return privacyPost('post-unhydrated', 'user-2', 'PUBLIC');
    }
    if (path.startsWith('/api/reactions/me')) return undefined;
    return previous(path, options);
  });

  const state = h.render();
  const p1 = state.toggleSave('post-unhydrated');
  const p2 = state.toggleSave('post-unhydrated');
  await tick();
  assert.equal(putCount, 1, 'concurrent double-click sends only 1 PUT /api/saved');
  releasePut();
  const [r1, r2] = await Promise.all([p1, p2]);
  await tick();
  assert.deepEqual({ ...r1 }, { saved: true });
  assert.deepEqual({ ...r2 }, { saved: true });
  assert.deepEqual(Array.from(h.render().saved), ['post-unhydrated']);
  assert.ok(h.render().posts.some(p => p.id === 'post-unhydrated'), 'saving an unhydrated post loads it into posts cache');

  const unsaveRes = await h.render().toggleSave('post-unhydrated');
  await tick();
  assert.deepEqual({ ...unsaveRes }, { saved: false });
  assert.deepEqual(Array.from(h.render().saved), []);
});

test('SE214-76 / B-08: toggleSave uses optimistic mutation without pre-GET, cleans up revoked unsave, rolls back 404, and refreshes closed place on 409', async () => {
  const h = harness();
  let savedMine = [{ id: 's-revoked', targetType: 'POST', targetId: 'post-revoked' }];
  let batchPosts = [privacyPost('post-revoked', 'user-2', 'FRIENDS')];
  let deleteCalled = false;
  let preGetCalled = false;
  h.setRequest((path, options, previous) => {
    if (path.startsWith('/api/saved/mine')) return authorPage(savedMine);
    if (path.startsWith('/api/posts/batch')) return batchPosts;
    if (path === '/api/posts/post-closed') {
      return {
        postId: 'post-closed',
        postType: 'SHARE',
        visibility: 'PUBLIC',
        placeId: 'place-closed',
        publishStatus: 'PUBLISHED',
        publishedAt: '2026-11-26T01:00:00Z',
        accessMode: 'FULL',
        author: { id: 'user-2' },
        content: 'Archive post',
      };
    }
    if (path === '/api/places/place-closed') return reviewPlace({ id: 'place-closed', businessStatus: 'PERMANENTLY_CLOSED' });
    if (path === '/api/places/place-closed/rating') return { placeId: 'place-closed', rating: 4.0, nReview: 1, summaryVersion: 1 };
    if (path.startsWith('/api/saved/me?')) {
      preGetCalled = true;
      return undefined;
    }
    if (path.startsWith('/api/saved?') && options?.method === 'DELETE') {
      deleteCalled = true;
      return null;
    }
    if (path === '/api/saved' && options?.method === 'PUT') {
      const targetId = options?.body?.targetId;
      if (targetId === 'post-missing') {
        return Promise.reject(new ApiError('Post not found', 404));
      }
      return Promise.reject(new ApiError('Place closed', 409, 'PLACE_CLOSED'));
    }
    if (path.startsWith('/api/reactions/me')) return undefined;
    return previous(path, options);
  });

  await h.render().refreshSaved();
  await h.render().loadPost('post-closed');
  await tick();
  assert.deepEqual(Array.from(h.render().saved), ['post-revoked']);

  // Case A: wasSaved === true -> direct DELETE /api/saved without pre-GET and resolve { saved: false }
  const revokedRes = await h.render().toggleSave('post-revoked');
  await tick();
  assert.equal(deleteCalled, true, 'already-saved toggle triggers DELETE /api/saved');
  assert.equal(preGetCalled, false, 'B-08: toggleSave must not issue serial pre-GET /api/saved/me');
  assert.deepEqual({ ...revokedRes }, { saved: false });
  assert.deepEqual(Array.from(h.render().saved), []);

  // Case B: wasSaved === false and PUT /api/saved throws 404 -> rollback optimistic state & rethrow 404
  await assert.rejects(
    () => h.render().toggleSave('post-missing'),
    err => err instanceof ApiError && err.status === 404,
  );
  assert.deepEqual(Array.from(h.render().saved), []);

  // Case C: 409 PLACE_CLOSED refreshes place summary, rolls back optimistic state, and rethrows
  await assert.rejects(
    () => h.render().toggleSave('post-closed'),
    err => err instanceof ApiError && err.code === 'PLACE_CLOSED',
  );
  assert.deepEqual(Array.from(h.render().saved), []);
  assert.equal(h.render().placesById['place-closed']?.businessStatus, 'PERMANENTLY_CLOSED');
  assert.equal(preGetCalled, false, 'B-08: zero pre-GET /api/saved/me calls across all save flows');
});

test('SE214-76: removeFriend, blockUser, and session reset purge saved posts cleanly', async () => {
  const h = harness();
  let feed = [
    privacyPost('p-friend-only', 'user-2', 'FRIENDS'),
    privacyPost('p-friend-pub', 'user-2', 'PUBLIC'),
    privacyPost('p-other-pub', 'user-3', 'PUBLIC'),
  ];
  let savedMine = [
    { id: 's1', targetType: 'POST', targetId: 'p-friend-only' },
    { id: 's2', targetType: 'POST', targetId: 'p-friend-pub' },
    { id: 's3', targetType: 'POST', targetId: 'p-other-pub' },
  ];
  h.setRequest((path, options, previous) => {
    if (path.startsWith('/api/saved/mine')) return authorPage(savedMine);
    if (path.startsWith('/api/posts/batch')) return feed;
    if (path.startsWith('/api/feed/me')) return feed;
    const stub = collectionStub(path);
    if (stub !== undefined) return stub;
    if (path === '/api/users/friends/user-2' && options?.method === 'DELETE') {
      feed = feed.filter(p => p.id !== 'p-friend-only');
      savedMine = savedMine.filter(s => s.targetId !== 'p-friend-only');
      return null;
    }
    if (path === '/api/users/user-2/block' && options?.method === 'POST') {
      feed = feed.filter(p => p.authorId !== 'user-2');
      savedMine = savedMine.filter(s => s.targetId !== 'p-friend-pub');
      return null;
    }
    if (path === '/api/users/user-2/follow' && options?.method === 'DELETE') return null;
    if (path.startsWith('/api/reactions/me')) return undefined;
    return previous(path, options);
  });

  await h.render().refreshData();
  await tick();
  assert.deepEqual(Array.from(h.render().saved), ['p-friend-only', 'p-friend-pub', 'p-other-pub']);
  assert.equal(h.render().savedSynced, true);

  await h.render().removeFriend('user-2');
  await tick();
  assert.deepEqual(Array.from(h.render().saved), ['p-friend-pub', 'p-other-pub'], 'unfriend drops revoked FRIENDS post from saved');

  await h.render().blockUser('user-2');
  await tick();
  assert.deepEqual(Array.from(h.render().saved), ['p-other-pub'], 'block drops all posts by blocked author from saved');

  h.render().__test.setReady(true);
  h.render();
  h.setRequest(() => Promise.reject(new Error('signed out')));
  const reset = h.effects.find(effect => effect.toString().includes('profileCache.current.clear'));
  assert.ok(reset);
  reset();
  await tick();
  assert.deepEqual(Array.from(h.render().saved), []);
  assert.equal(h.render().savedSynced, false);
});

test('SE214-76: legacy /api/posts/batch hydration in refreshSaved preserves cached typed post metadata while fresh typed loadPost updates it', async () => {
  const h = harness();
  let typedVersion = 2;
  let typedScore = 5;
  h.setRequest((path, options, previous) => {
    if (path === '/api/posts/rev-saved-1') {
      return {
        postId: 'rev-saved-1',
        postType: 'REVIEW',
        visibility: 'PUBLIC',
        placeId: 'place-coffee-1',
        publishStatus: 'PUBLISHED',
        version: typedVersion,
        editCount: 1,
        accessMode: 'FULL',
        permissions: { canViewAuthor: true, canReact: true, canComment: true, canRate: true },
        author: { id: 'user-2', displayName: 'Reviewer' },
        content: 'Cà phê rất ngon',
        review: { authorScore: typedScore, attributes: [{ attributeId: 'drink-quality', score: typedScore }] },
      };
    }
    if (path.startsWith('/api/saved/mine')) {
      return authorPage([{ id: 's-typed-1', targetType: 'POST', targetId: 'rev-saved-1', createdAt: '2026-11-26T04:00:00Z' }]);
    }
    if (path.startsWith('/api/posts/batch')) {
      // Real post-service GET /api/posts/batch returns legacy Post entities without postType/placeId/review.
      return [{
        id: 'rev-saved-1',
        authorId: 'user-2',
        content: 'Cà phê rất ngon (synced)',
        privacy: 'PUBLIC',
        reactionCount: 7,
        commentCount: 2,
        createdAt: '2026-11-26T01:00:00Z',
      }];
    }
    if (path.startsWith('/api/reactions/me')) return undefined;
    return previous(path, options);
  });

  await h.render().loadPost('rev-saved-1');
  await tick();
  await h.render().refreshSaved();
  await tick();

  const afterBatch = h.render().posts.find(p => p.id === 'rev-saved-1');
  assert.equal(afterBatch?.postType, 'REVIEW');
  assert.equal(afterBatch?.placeId, 'place-coffee-1');
  assert.equal(afterBatch?.authorScore, 5);
  assert.equal(afterBatch?.version, 2);
  assert.equal(afterBatch?.editCount, 1);
  assert.deepEqual(Array.from(afterBatch?.reviewAttributes || [], item => ({ ...item })), [{ attributeId: 'drink-quality', score: 5 }]);
  assert.equal(afterBatch?.permissions?.canRate, true);
  assert.equal(afterBatch?.text, 'Cà phê rất ngon (synced)');
  assert.equal(afterBatch?.likes, 7);

  // Fresh typed read must still overwrite cached typed fields.
  typedVersion = 3;
  typedScore = 4;
  await h.render().loadPost('rev-saved-1');
  await tick();
  const afterTypedReload = h.render().posts.find(p => p.id === 'rev-saved-1');
  assert.equal(afterTypedReload?.version, 3);
  assert.equal(afterTypedReload?.authorScore, 4);
});

// --- SE214-43 Task 2 & 3: fanpageReplies hydration ---

test('SE214-43 Task 2: adapters.toPost maps valid fanpageReplies and canFanpageReply on REVIEW and safely omits malformed or SHARE entries', () => {
  const validReply = {
    id: 'rep-1',
    reviewId: 'rev-10',
    placeId: 'place-1',
    fanpageId: 'fp-1',
    fanpageName: 'Roastery',
    official: true,
    content: 'Cảm ơn bạn đã review!',
    createdAt: '2026-11-26T10:00:00Z',
    updatedAt: '2026-11-26T10:00:00Z',
  };
  const reviewPost = adapters.toPost(
    {
      id: 'rev-10',
      postId: 'rev-10',
      authorId: 'u-2',
      postType: 'REVIEW',
      placeId: 'place-1',
      visibility: 'PUBLIC',
      publishStatus: 'PUBLISHED',
      accessMode: 'FULL',
      content: 'Quán rất chill',
      review: { authorScore: 5 },
      permissions: { canViewAuthor: true, canReact: true, canComment: true, canRate: true, canFanpageReply: false },
      fanpageReplies: [validReply],
    },
    [{ id: 'u-2', name: 'Bạn Kiểm Thử', avatar: 'a.png', bio: '', location: '' }],
    'self',
  );
  assert.ok(reviewPost);
  assert.equal(reviewPost.permissions?.canFanpageReply, false);
  assert.deepEqual(reviewPost.fanpageReplies, [validReply]);

  // Malformed fanpageReplies must omit fanpageReplies without breaking feed hydration
  const malformedPost = adapters.toPost(
    {
      id: 'rev-11',
      postId: 'rev-11',
      authorId: 'u-2',
      postType: 'REVIEW',
      placeId: 'place-1',
      visibility: 'PUBLIC',
      publishStatus: 'PUBLISHED',
      accessMode: 'FULL',
      content: 'Cà phê ổn',
      review: { authorScore: 4 },
      permissions: { canViewAuthor: true, canReact: true, canComment: true, canRate: true },
      fanpageReplies: [{ ...validReply, reviewId: 'rev-11', responderUserId: 'leak-1' }],
    },
    [],
    'self',
  );
  assert.ok(malformedPost);
  assert.equal('fanpageReplies' in malformedPost, false);

  // SHARE post must omit fanpageReplies
  const sharePost = adapters.toPost(
    {
      id: 'shr-12',
      postId: 'shr-12',
      authorId: 'u-2',
      postType: 'SHARE',
      placeId: 'place-1',
      visibility: 'PUBLIC',
      publishStatus: 'PUBLISHED',
      accessMode: 'FULL',
      content: 'Check in',
      permissions: { canViewAuthor: true, canReact: true, canComment: true, canRate: false },
      fanpageReplies: [{ ...validReply, reviewId: 'shr-12' }],
    },
    [],
    'self',
  );
  assert.ok(sharePost);
  assert.equal('fanpageReplies' in sharePost, false);
});

test('SE214-43 Task 3: mergeHydratedPost preserves cached fanpageReplies across legacy /api/posts/batch refreshes', async () => {
  const h = harness();
  const reply = {
    id: 'rep-preserve-1',
    reviewId: 'rev-1',
    placeId: 'place-coffee-1',
    fanpageId: 'fp-1',
    fanpageName: 'Roastery',
    official: true,
    content: 'Cảm ơn bạn đã ghé quán!',
    createdAt: '2026-11-26T10:00:00Z',
    updatedAt: '2026-11-26T10:00:00Z',
  };
  h.setRequest((path, options, previous) => {
    if (path === '/api/posts/rev-1') {
      return {
        postId: 'rev-1',
        postType: 'REVIEW',
        visibility: 'PUBLIC',
        placeId: 'place-coffee-1',
        publishStatus: 'PUBLISHED',
        version: 1,
        editCount: 0,
        accessMode: 'FULL',
        permissions: { canViewAuthor: true, canReact: true, canComment: true, canRate: true, canFanpageReply: false },
        author: { id: 'user-2', displayName: 'Reviewer' },
        content: 'Cà phê rất ngon',
        review: { authorScore: 5 },
        fanpageReplies: [reply],
      };
    }
    if (path.startsWith('/api/saved/mine')) {
      return authorPage([{ id: 's-1', targetType: 'POST', targetId: 'rev-1', createdAt: '2026-11-26T10:00:00Z' }]);
    }
    if (path.startsWith('/api/posts/batch')) {
      return [{
        id: 'rev-1',
        authorId: 'user-2',
        content: 'Cà phê rất ngon (synced)',
        privacy: 'PUBLIC',
        reactionCount: 3,
        commentCount: 1,
        createdAt: '2026-11-26T09:00:00Z',
      }];
    }
    if (path.startsWith('/api/reactions/me')) return undefined;
    return previous(path, options);
  });

  await h.render().loadPost('rev-1');
  await tick();
  assert.deepEqual(
    Array.from(h.render().posts.find(p => p.id === 'rev-1')?.fanpageReplies || [], r => ({ ...r })),
    [reply],
  );

  await h.render().refreshSaved();
  await tick();
  const afterBatch = h.render().posts.find(p => p.id === 'rev-1');
  assert.deepEqual(
    Array.from(afterBatch?.fanpageReplies || [], r => ({ ...r })),
    [reply],
    'legacy /api/posts/batch refresh must preserve cached fanpageReplies',
  );
});

// --- SE214-45 (#85) Chat requests, multi-queue STOMP & Official Fanpage inbox ---

const makeChatReq = (id, overrides = {}) => ({
  id,
  senderId: 'u-4',
  fanpageId: null,
  recipientId: 'self',
  note: 'Xin chào',
  status: 'PENDING',
  conversationId: null,
  createdAt: '2026-11-28T02:00:00Z',
  respondedAt: null,
  ...overrides,
});

test('SE214-45: chatSocket subscribes to all 3 user queues and /user/queue/errors rejects matching clientMessageId without mutating history', async () => {
  const h = harness();
  h.render().__test.setReady(true);
  const state = h.render();
  const socketEffect = h.effects.find(effect => effect.toString().includes('new realtime_1.StompConnection'));
  assert.ok(socketEffect);
  socketEffect();
  await tick();

  const subs = h.sockets[0].options.subscriptions;
  assert.deepEqual(
    Array.from(subs, s => s.destination),
    ['/user/queue/messages', '/user/queue/errors', '/user/queue/chat-requests', '/user/queue/read-receipts'],
  );

  const sentFrames = [];
  state.__test.chatSocket.current = {
    connect: async () => {},
    send: (dest, body) => { sentFrames.push([dest, body]); },
    reconnect: async () => {},
  };
  await state.__test.loadConversations();
  await tick();

  let caught;
  const sending = state.sendMessage('friend', 'Blocked msg').catch(e => { caught = e; });
  await tick();

  const sentPayload = sentFrames[0][1];
  assert.ok(typeof sentPayload.clientMessageId === 'string' && sentPayload.clientMessageId.length > 0);

  state.__test.receiveChatError({
    conversationId: 'chat',
    clientMessageId: sentPayload.clientMessageId,
    status: 403,
    code: 'CHAT_REQUEST_REQUIRED',
    message: 'Chat request required',
  });
  await sending;
  await tick();

  assert.equal(caught instanceof ApiError, true);
  assert.equal(caught.status, 403);
  assert.equal(caught.code, 'CHAT_REQUEST_REQUIRED');
  assert.equal(h.render().threadLocks.friend, 'CHAT_REQUEST_REQUIRED');
  assert.deepEqual(Array.from(h.render().conversations.friend.messages), []);

  // Review Focus #2: 403 code=null on dm-page: locks as FANPAGE_CHAT_NOT_ALLOWED
  state.__test.receiveChatError({
    conversationId: 'dm-page:fp-1:u-4',
    clientMessageId: null,
    status: 403,
    code: null,
    message: 'Not a participant of this conversation',
  });
  await tick();
  assert.equal(h.render().threadLocks['dm-page:fp-1:u-4'], 'FANPAGE_CHAT_NOT_ALLOWED');
});

test('SE214-45: /user/queue/chat-requests hydrates incoming Fanpage without /api/users/{fanpageId} and unlocks on ACCEPTED', async () => {
  const h = harness();
  h.setRequest((path, options, previous) => {
    if (path === '/api/pages/fp-1') return { id: 'fp-1', name: 'Saigon Roastery', verified: true, officialPlaceId: 'pl-1', ownerId: 'u-9', followerCount: 5, category: 'Cafe', description: null, avatarUrl: null, coverUrl: null, verifiedAt: null, createdAt: null };
    return previous(path, options);
  });
  const state = h.render();

  state.__test.receiveChatRequest(makeChatReq('cr-fp', { senderId: null, fanpageId: 'fp-1', recipientId: 'self' }));
  await tick();

  const afterIn = h.render();
  assert.equal(afterIn.incomingChatRequests.length, 1);
  assert.equal(afterIn.fanpageProfiles['fp-1']?.name, 'Saigon Roastery');
  assert.equal(h.calls.some(([path]) => path === '/api/users/fp-1'), false, 'never fetch /api/users/{fanpageId}');

  // Accepting / STOMP ACCEPTED clears lock & reloads conversations
  state.__test.receiveChatRequest(makeChatReq('cr-out', {
    id: 'cr-fp',
    senderId: null,
    fanpageId: 'fp-1',
    recipientId: 'self',
    status: 'ACCEPTED',
    conversationId: 'dm-page:fp-1:self',
  }));
  await tick();
  assert.equal(h.render().incomingChatRequests.length, 0);
  assert.ok(h.calls.some(([path]) => path === '/api/chat/conversations'));
});

test('SE214-45: imperative sendChatRequest, acceptChatRequest, rejectChatRequest update state immediately without STOMP push', async () => {
  const h = harness();
  h.setRequest((path, options, previous) => {
    if (path === '/api/chat/requests' && options?.method === 'POST') {
      return makeChatReq('cr-new', { senderId: 'self', fanpageId: options.body.fanpageId ?? null, recipientId: options.body.recipientId });
    }
    if (path === '/api/chat/requests/cr-in/accept' && options?.method === 'POST') {
      return makeChatReq('cr-in', { senderId: 'u-4', recipientId: 'self', status: 'ACCEPTED', conversationId: 'dm:self:u-4' });
    }
    if (path === '/api/chat/requests/cr-rej/reject' && options?.method === 'POST') {
      return makeChatReq('cr-rej', { senderId: 'u-5', recipientId: 'self', status: 'REJECTED' });
    }
    if (path === '/api/chat/conversations' && !options?.method) {
      return [{ id: 'dm:self:u-4', type: 'PRIVATE', participantIds: ['self', 'u-4'] }];
    }
    return previous(path, options);
  });

  const state = h.render();
  state.__test.receiveChatRequest(makeChatReq('cr-in', { senderId: 'u-4', recipientId: 'self' }));
  state.__test.receiveChatRequest(makeChatReq('cr-rej', { senderId: 'u-5', recipientId: 'self' }));
  await tick();

  // Personal + Fanpage outgoing send
  await h.render().sendChatRequest({ recipientId: 'u-4', note: 'Hi' });
  await h.render().sendChatRequest({ recipientId: 'u-6', fanpageId: 'fp-1', note: 'Page hello' });
  await tick();
  assert.equal(h.render().outgoingChatRequests.length, 1);
  assert.equal(h.render().fanpageOutgoingChatRequests['fp-1'].length, 1);

  // Accept incoming -> clears incoming + reverse outgoing to u-4 + loads conversations
  await h.render().acceptChatRequest('cr-in');
  await tick();
  const afterAccept = h.render();
  assert.equal(afterAccept.incomingChatRequests.some(r => r.id === 'cr-in'), false);
  assert.equal(afterAccept.outgoingChatRequests.some(r => r.recipientId === 'u-4'), false, 'reverse outgoing settled');
  assert.ok(afterAccept.conversations['u-4'], 'accepted conversation hydrated');

  // Reject incoming -> removes cr-rej
  await h.render().rejectChatRequest('cr-rej');
  await tick();
  assert.equal(h.render().incomingChatRequests.some(r => r.id === 'cr-rej'), false);
});

test('SE214-45: loadFanpageInbox uses fanpageId for readBy/own, skips POST /conversations, and correlates manager echo', async () => {
  const h = harness();
  h.setRequest((path, options, previous) => {
    if (path === '/api/chat/conversations?fanpageId=fp-1') {
      return [{ id: 'dm-page:fp-1:u-4', type: 'PRIVATE', participantIds: ['fp-1', 'u-4'], fanpageId: 'fp-1' }];
    }
    if (path === '/api/chat/requests?box=outgoing&fanpageId=fp-1') return [];
    if (path.startsWith('/api/chat/conversations/dm-page%3Afp-1%3Au-4/messages')) {
      return {
        content: [
          { id: 'm-1', conversationId: 'dm-page:fp-1:u-4', senderId: 'u-4', content: 'Customer hi', sentAt: '2026-11-28T01:00:00Z', readBy: ['u-4'] },
          { id: 'm-2', conversationId: 'dm-page:fp-1:u-4', senderId: 'fp-1', content: 'Page reply', sentAt: '2026-11-28T01:01:00Z', readBy: ['fp-1'] },
        ],
        last: true,
      };
    }
    return previous(path, options);
  });

  const state = h.render();
  await state.loadFanpageInbox('fp-1');
  await tick();

  const fpConv = h.render().fanpageConversations['fp-1']['dm-page:fp-1:u-4'];
  assert.equal(fpConv.unread, 1, 'readBy checks fanpageId, so m-1 is unread for fp-1');
  assert.equal(fpConv.messages[0].own, false);
  assert.equal(fpConv.messages[1].own, true, 'own uses fanpageId for manager');

  // Send as Fanpage manager -> does NOT call POST /api/chat/conversations or GET /api/users/dm-page...
  const sentFrames = [];
  h.render().__test.chatSocket.current = {
    connect: async () => {},
    send: (dest, body) => { sentFrames.push([dest, body]); },
    reconnect: async () => {},
  };
  let confirmed = false;
  const sending = h.render().sendMessage('dm-page:fp-1:u-4', 'Xin chào quý khách').then(() => { confirmed = true; });
  await tick();
  assert.equal(h.calls.some(([path, opts]) => path === '/api/chat/conversations' && opts?.method === 'POST'), false);
  assert.equal(h.calls.some(([path]) => path.includes('/api/users/dm-page')), false);
  assert.equal(sentFrames[0][1].conversationId, 'dm-page:fp-1:u-4');

  // Manager echo arrives with senderId === 'fp-1'
  await h.render().__test.receiveMessage({
    id: 'm-3',
    conversationId: 'dm-page:fp-1:u-4',
    senderId: 'fp-1',
    content: 'Xin chào quý khách',
    sentAt: '2026-11-28T01:02:00Z',
  });
  await sending;
  assert.equal(confirmed, true);
});

test('SE214-45: renderNotifications skips /api/users/{fanpageId} and routes customer vs manager links', async () => {
  const h = harness();
  h.setRequest((path, options, previous) => {
    if (path === '/api/pages/fp-1') return { id: 'fp-1', name: 'Cà Phê Official', verified: true, officialPlaceId: 'pl-1', ownerId: 'u-9', followerCount: 5, category: null, description: null, avatarUrl: null, coverUrl: null, verifiedAt: null, createdAt: null };
    return previous(path, options);
  });
  const state = h.render();
  await state.__test.renderNotifications([
    { id: 'n-cust', type: 'MESSAGE', actorId: 'fp-1', targetType: 'CONVERSATION', targetId: 'dm-page:fp-1:self', message: 'Tin nhắn từ Fanpage', read: false, createdAt: '2026-11-28T01:00:00Z' },
    { id: 'n-mgr', type: 'MESSAGE', actorId: 'u-4', targetType: 'CONVERSATION', targetId: 'dm-page:fp-1:u-4', message: 'Tin nhắn từ khách', read: false, createdAt: '2026-11-28T01:01:00Z' },
  ]);
  await tick();

  assert.equal(h.calls.some(([path]) => path === '/api/users/fp-1'), false);
  const notifs = h.render().notifications;
  assert.equal(notifs[0].name, 'Cà Phê Official');
  assert.equal(notifs[0].href, '/messages/dm-page%3Afp-1%3Aself');
  assert.equal(notifs[1].href, '/messages/dm-page%3Afp-1%3Au-4?fanpage=fp-1');
});

test('SE214-45: unblockUser and acceptFriend clear threadLocks and account reset clears all SE214-45 state', async () => {
  const h = harness();
  h.setRequest((path, options, previous) => {
    if (path === '/api/users/u-2/block' && options?.method === 'DELETE') return null;
    if (path === '/api/users/u-3/friendship-status') return { status: 'PENDING_RECEIVED', friendshipId: 'fr-3' };
    if (path === '/api/users/friend-requests/fr-3/accept' && options?.method === 'PUT') return null;
    const stub = collectionStub(path); if (stub !== undefined) return stub;
    return previous(path, options);
  });
  const state = h.render();
  state.__test.receiveChatError({ conversationId: 'u-2', clientMessageId: null, status: 403, code: 'BLOCKED', message: 'Blocked' });
  state.__test.receiveChatError({ conversationId: 'u-3', clientMessageId: null, status: 403, code: 'CHAT_REQUEST_REQUIRED', message: 'Required' });
  state.__test.receiveChatRequest(makeChatReq('cr-1'));
  await tick();
  assert.equal(h.render().threadLocks['u-2'], 'BLOCKED');
  assert.equal(h.render().threadLocks['u-3'], 'CHAT_REQUEST_REQUIRED');

  await h.render().unblockUser('u-2');
  await h.render().acceptFriend('u-3');
  await tick();
  assert.equal(h.render().threadLocks['u-2'], undefined);
  assert.equal(h.render().threadLocks['u-3'], undefined);

  // Account reset clears incoming/outgoing/fanpage/locks
  h.render().__test.setReady(true);
  h.render();
  h.setRequest(() => Promise.reject(new Error('signed out')));
  const reset = h.effects.find(effect => effect.toString().includes('profileCache.current.clear'));
  assert.ok(reset);
  reset();
  await tick();
  const cleared = h.render();
  assert.deepEqual(Array.from(cleared.incomingChatRequests), []);
  assert.deepEqual(Array.from(cleared.outgoingChatRequests), []);
  assert.deepEqual(Object.keys(cleared.fanpageOutgoingChatRequests), []);
  assert.deepEqual(Object.keys(cleared.threadLocks), []);
  assert.deepEqual(Object.keys(cleared.fanpageProfiles), []);
  assert.deepEqual(Object.keys(cleared.fanpageConversations), []);
});

test('F6: loadConversations skips /messages pagination for non-active threads and lazy-loads on openConversation', async () => {
  const h = harness({ pathname: '/pages' });
  h.setRequest((path, options, previous) => {
    if (path === '/api/chat/conversations' && !options?.method) {
      return [
        { id: 'c-1', type: 'PRIVATE', participantIds: ['self', 'u-1'], unreadCount: 2 },
        { id: 'c-2', type: 'PRIVATE', participantIds: ['self', 'u-2'], unreadCount: 0 },
      ];
    }
    if (path === '/api/chat/conversations' && options?.method === 'POST') {
      return { id: 'c-1', type: 'PRIVATE', participantIds: ['self', 'u-1'] };
    }
    if (path.startsWith('/api/chat/conversations/c-1/messages')) {
      return { content: [{ id: 'm-1', conversationId: 'c-1', senderId: 'u-1', content: 'Hello lazy', sentAt: '2026-12-17T00:00:00Z' }], last: true };
    }
    if (path.endsWith('/read')) return null;
    return previous(path, options);
  });

  const state = h.render();
  await state.__test.loadConversations();
  await tick();

  assert.equal(h.calls.some(([path]) => path.includes('/messages')), false, 'boot on /pages fires zero /messages requests');
  assert.equal(h.render().conversations['u-1'].unread, 2);
  assert.deepEqual(Array.from(h.render().conversations['u-1'].messages), []);

  await h.render().openConversation('u-1');
  await tick();
  assert.equal(h.calls.filter(([path]) => path.includes('/c-1/messages')).length, 1, 'opening thread lazy-loads its messages');
  assert.equal(h.calls.some(([path]) => path.includes('/c-2/messages')), false, 'unopened threads stay unloaded');
  assert.deepEqual(Array.from(h.render().conversations['u-1'].messages).map(m => m.text), ['Hello lazy']);
});

test('F6: 15s polling skips refreshNotifications when notificationSocket is connected and polls when disconnected', async () => {
  const h = harness({ pathname: '/' });
  h.setRequest((path, options, previous) => {
    if (path.startsWith('/api/notifications/me')) return { content: [], last: true };
    if (path === '/api/auth/me') return { id: 'self', roles: ['USER'] };
    return previous(path, options);
  });
  h.render().__test.setReady(true);
  h.render();
  const socketEffect = h.effects.find(effect => effect.toString().includes('new realtime_1.StompConnection'));
  assert.ok(socketEffect);
  socketEffect();
  await tick();

  assert.equal(h.intervals.length, 1);
  const poll = h.intervals[0].fn;
  const notifCallsBefore = h.calls.filter(([path]) => path.startsWith('/api/notifications/me')).length;

  // Both sockets report connected -> poll must skip notifications
  poll();
  await tick();
  assert.equal(
    h.calls.filter(([path]) => path.startsWith('/api/notifications/me')).length,
    notifCallsBefore,
    'skips notification polling while notificationSocket is connected',
  );

  // Disconnect notificationSocket -> poll refreshes notifications
  h.sockets[1].isConnected = () => false;
  poll();
  await tick();
  assert.equal(
    h.calls.filter(([path]) => path.startsWith('/api/notifications/me')).length,
    notifCallsBefore + 1,
    'polls notifications when notificationSocket is disconnected',
  );
});

test('B-08 / C-04 / C-08 / C-10: sendMessage caches conversationId, loadConversations preserves preview, deleteComment decrements count, markFeedSeen posts', async () => {
  const h = harness({ pathname: '/' });
  let createConvPosts = 0;
  let feedSeenBodies = [];
  h.setRequest((path, options, previous) => {
    if (path === '/api/chat/conversations' && !options?.method) {
      return [
        {
          id: 'chat-cached',
          type: 'PRIVATE',
          participantIds: ['self', 'friend'],
          unreadCount: 3,
          lastMessagePreview: 'Last saved preview',
          lastMessageAt: '2026-12-18T05:00:00Z',
        },
      ];
    }
    if (path === '/api/chat/conversations' && options?.method === 'POST') {
      createConvPosts++;
      return { id: 'chat-cached', type: 'PRIVATE', participantIds: ['self', 'friend'] };
    }
    if (path === '/api/feed/seen' && options?.method === 'POST') {
      feedSeenBodies.push(options.body);
      return null;
    }
    if (path === '/api/posts/p-cnt') {
      return {
        id: 'p-cnt',
        authorId: 'self',
        content: 'Count post',
        privacy: 'PUBLIC',
        createdAt: '2026-12-18T01:00:00Z',
        commentCount: 2,
      };
    }
    if (path === '/api/comments/c-1' && options?.method === 'DELETE') return null;
    return previous(path, options);
  });

  // C-04: loadConversations preserves unreadCount, lastMessagePreview, lastMessageAt
  h.render().__test.setReady(true);
  h.render();
  const socketEffect = h.effects.find(effect => effect.toString().includes('new realtime_1.StompConnection'));
  assert.ok(socketEffect);
  socketEffect();
  await tick();

  await h.render().__test.loadConversations();
  await tick();
  const conv = h.render().conversations.friend;
  assert.equal(conv.unread, 3);
  assert.equal(conv.lastMessagePreview, 'Last saved preview');
  assert.equal(conv.lastMessageAt, '2026-12-18T05:00:00Z');

  // B-08: sending two messages reuses cached conversationId without calling POST /api/chat/conversations
  const send1 = h.render().sendMessage('friend', 'First msg');
  await tick();
  const pendingMsg = h.render().conversations.friend.messages.find(m => m.text === 'First msg');
  assert.equal(pendingMsg?.pending, true, 'renders optimistic pending message bubble');
  h.render().__test.receiveMessage({
    id: 'srv-1',
    conversationId: 'chat-cached',
    senderId: 'self',
    content: 'First msg',
    sentAt: '2026-12-18T05:01:00Z',
  });
  await send1;

  const send2 = h.render().sendMessage('friend', 'Second msg');
  await tick();
  h.render().__test.receiveMessage({
    id: 'srv-2',
    conversationId: 'chat-cached',
    senderId: 'self',
    content: 'Second msg',
    sentAt: '2026-12-18T05:02:00Z',
  });
  await send2;
  assert.equal(createConvPosts, 0, 'B-08: zero redundant POST /api/chat/conversations when conversationId is cached');

  // C-08: deleteComment decrements commentCount
  await h.render().loadPost('p-cnt');
  await tick();
  assert.equal(h.render().posts.find(p => p.id === 'p-cnt')?.commentCount, 2);
  await h.render().deleteComment('p-cnt', 'c-1');
  await tick();
  assert.equal(h.render().posts.find(p => p.id === 'p-cnt')?.commentCount, 1);

  // C-10: markFeedSeen batches seen postIds to POST /api/feed/seen
  h.render().markFeedSeen(['p-seen-1', 'p-seen-2']);
  await new Promise(resolve => setTimeout(resolve, 950));
  assert.equal(feedSeenBodies.length, 1);
  assert.deepEqual(Array.from(feedSeenBodies[0]?.postIds ?? []), ['p-seen-1', 'p-seen-2']);
});

test('PR #248 Blocker #5: addComment and deleteComment track top-level commentCount only (never counting replies)', async () => {
  const h = harness();
  let commentSeq = 0;
  const serverComments = [
    { id: 'top-1', authorId: 'self', content: 'Top 1', createdAt: '2026-12-18T01:00:00Z' },
    { id: 'top-2', authorId: 'friend', content: 'Top 2', createdAt: '2026-12-18T01:01:00Z' },
    { id: 'rep-1', authorId: 'friend', content: 'Reply 1', parentCommentId: 'top-1', createdAt: '2026-12-18T01:02:00Z' },
    { id: 'rep-2', authorId: 'self', content: 'Reply 2', parentCommentId: 'top-1', createdAt: '2026-12-18T01:03:00Z' },
  ];
  h.setRequest((path, options, previous) => {
    if (path === '/api/posts/post-top') {
      return {
        id: 'post-top',
        authorId: 'self',
        content: 'Post with nested replies',
        privacy: 'PUBLIC',
        commentCount: 2,
        reactionCount: 0,
        createdAt: '2026-12-18T00:00:00Z',
      };
    }
    if (path.startsWith('/api/reactions/me')) return undefined;
    if (path.startsWith('/api/comments?')) {
      return { content: serverComments.filter(c => !c.parentCommentId), last: true };
    }
    const replyMatch = path.match(/^\/api\/comments\/([^/]+)\/replies/);
    if (replyMatch) {
      const parentId = decodeURIComponent(replyMatch[1]);
      return { content: serverComments.filter(c => c.parentCommentId === parentId), last: true };
    }
    if (path === '/api/comments' && options?.method === 'POST') {
      const created = {
        id: `new-c-${++commentSeq}`,
        authorId: 'self',
        content: options.body.content,
        ...(options.body.parentCommentId ? { parentCommentId: options.body.parentCommentId } : {}),
        createdAt: '2026-12-18T02:00:00Z',
      };
      serverComments.push(created);
      return created;
    }
    if (path.startsWith('/api/comments/') && options?.method === 'DELETE') {
      return null;
    }
    return previous(path, options);
  });

  await h.render().loadPost('post-top');
  await tick();
  await h.render().loadComments('post-top');
  await tick();
  assert.equal(h.render().posts.find(p => p.id === 'post-top')?.commentCount, 2);

  // Adding a reply must NOT increment commentCount
  await h.render().addComment('post-top', 'Reply 3', 'top-1');
  await tick();
  assert.equal(h.render().posts.find(p => p.id === 'post-top')?.commentCount, 2, 'reply does not increment commentCount');

  // Adding a top-level comment increments commentCount by 1
  await h.render().addComment('post-top', 'Top 3');
  await tick();
  assert.equal(h.render().posts.find(p => p.id === 'post-top')?.commentCount, 3, 'top-level comment increments commentCount by 1');

  // Replies load on demand (#269); the reply must be loaded before the user can delete it
  await h.render().loadComments('post-top', { parentId: 'top-1' });
  await tick();
  // Deleting a reply must NOT decrement commentCount
  await h.render().deleteComment('post-top', 'rep-2');
  await tick();
  assert.equal(h.render().posts.find(p => p.id === 'post-top')?.commentCount, 3, 'deleting a reply does not decrement commentCount');

  // Deleting a top-level comment cascades its replies out of post.comments but decrements commentCount by ONLY 1
  await h.render().deleteComment('post-top', 'top-1');
  await tick();
  const afterCascade = h.render().posts.find(p => p.id === 'post-top');
  assert.equal(afterCascade?.commentCount, 2, 'deleting parent with cascaded replies decrements commentCount by exactly 1');
  assert.equal(afterCascade?.comments.some(c => c.id === 'top-1' || c.parentId === 'top-1'), false, 'parent and cascaded replies removed');
});

test('PR #248 Suggestion #9: toggleSave rollback uses functional updater and preserves concurrent toggles', async () => {
  const h = harness();
  let rejectPostA;
  h.setRequest((path, options, previous) => {
    if (path === '/api/saved' && options?.method === 'PUT' && options?.body?.targetId === 'post-a') {
      return new Promise((_, reject) => { rejectPostA = reject; });
    }
    if (path === '/api/saved' && options?.method === 'PUT' && options?.body?.targetId === 'post-b') {
      return Promise.resolve({ saved: true });
    }
    if (path.startsWith('/api/posts/post-b')) {
      return { id: 'post-b', authorId: 'friend', content: 'B', privacy: 'PUBLIC', createdAt: '2026-12-18T00:00:00Z' };
    }
    if (path.startsWith('/api/reactions/me')) return undefined;
    return previous(path, options);
  });

  const saveA = h.render().toggleSave('post-a').catch(() => 'failed');
  await tick();
  await h.render().toggleSave('post-b');
  await tick();
  assert.ok(h.render().saved.includes('post-a'));
  assert.ok(h.render().saved.includes('post-b'));

  // Now post-a fails -> rolls back ONLY post-a while keeping post-b saved!
  rejectPostA(new ApiError('Server error', 500));
  assert.equal(await saveA, 'failed');
  await tick();
  assert.equal(h.render().saved.includes('post-a'), false, 'failed post-a save rolled back');
  assert.equal(h.render().saved.includes('post-b'), true, 'concurrent post-b save preserved on post-a rollback');
});

test('C-12 / C-13 / C-15: receiveReadReceipt ignores id-less messages, updateProfile preserves Fanpage author (BR-17), and boot loads following + sent requests', async () => {
  const h = harness();
  h.setRequest((path, options, previous) => {
    if (path.startsWith('/api/users/me/following')) {
      return { content: [{ id: 'followed-user', fullName: 'Followed Person' }], totalElements: 1, totalPages: 1, last: true };
    }
    if (path.startsWith('/api/users/me/friend-requests/sent')) {
      return { content: [{ id: 'req-1', requesterId: 'self', addresseeId: 'pending-user', status: 'PENDING' }], totalElements: 1, totalPages: 1, last: true };
    }
    if (path === '/api/users/me' && options?.method === 'PUT') {
      return { id: 'self', fullName: 'Renamed Self' };
    }
    if (path.startsWith('/api/posts/post-fp-1')) {
      return { id: 'post-fp-1', authorId: 'self', pageId: 'page-1', content: 'Fanpage update', privacy: 'PUBLIC', createdAt: '2026-12-18T00:00:00Z' };
    }
    if (path.startsWith('/api/posts/post-own-1')) {
      return { id: 'post-own-1', authorId: 'self', content: 'Personal update', privacy: 'PUBLIC', createdAt: '2026-12-18T00:00:00Z' };
    }
    if (path.startsWith('/api/reactions/me')) return undefined;
    if (path.startsWith('/api/feed') || path.startsWith('/api/users/me/suggestions')) {
      return [];
    }
    if (path.startsWith('/api/posts') || path.startsWith('/api/users/me/friends') || path.startsWith('/api/users/me/friend-requests') || path.startsWith('/api/users/me/blocked') || path.startsWith('/api/notifications') || path.startsWith('/api/saved') || path.startsWith('/api/pages')) {
      return { content: [], last: true };
    }
    return previous(path, options);
  });

  // Boot refreshData populates following and PENDING_SENT from official endpoints
  await h.render().__test.refreshData();
  await tick();
  const booted = h.render();
  assert.ok(booted.following.includes('followed-user'), 'boot loads /api/users/me/following');
  assert.equal(booted.friendshipStatuses['pending-user']?.status, 'PENDING_SENT', 'boot loads /api/users/me/friend-requests/sent');

  // receiveReadReceipt marks matching messageIds and ignores messages without id
  await booted.__test.loadConversations();
  await h.render().__test.receiveMessage(message('msg-1', { readBy: [] }));
  await h.render().__test.receiveMessage({ conversationId: 'chat', senderId: 'self', content: 'optimistic no-id', sentAt: '2026-10-25T01:01:00Z' });
  h.render().__test.receiveReadReceipt({ conversationId: 'chat', readerId: 'friend', messageIds: ['msg-1'] });
  const msgs = h.render().conversations.friend.messages;
  assert.deepEqual(Array.from(msgs.find(m => m.id === 'msg-1')?.readBy ?? []), ['friend']);
  assert.equal(msgs.find(m => !m.id)?.readBy?.includes('friend') ?? false, false, 'id-less message is not falsely marked read');

  // updateProfile updates personal post author while keeping Fanpage post author as "Fanpage" (BR-17)
  await h.render().loadPost('post-fp-1');
  await h.render().loadPost('post-own-1');
  await h.render().updateProfile({ name: 'Renamed Self', bio: 'hi', location: 'TP.HCM', dob: '', gender: '' });
  const postsAfter = h.render().posts;
  assert.equal(postsAfter.find(p => p.id === 'post-fp-1')?.author, 'Fanpage', 'BR-17: Fanpage post keeps Fanpage author after manager rename');
  assert.equal(postsAfter.find(p => p.id === 'post-own-1')?.author, 'Renamed Self', 'personal post reflects renamed author');
});

test('#269 loadComments loads one page, merges by id, keeps the server commentCount and survives a failed branch', async () => {
  const h = harness();
  const requests = [];
  let failReplies = false;
  const top = n => ({ id: `t-${n}`, authorId: 'self', content: `Top ${n}`, createdAt: `2026-12-18T01:0${n}:00Z` });
  h.setRequest((path, options, previous) => {
    if (path === '/api/posts/post-pg') return { id: 'post-pg', authorId: 'self', content: 'x', privacy: 'PUBLIC', commentCount: 30, reactionCount: 0, createdAt: '2026-12-18T00:00:00Z' };
    if (path.startsWith('/api/reactions/me')) return undefined;
    if (path.startsWith('/api/comments')) {
      requests.push(path);
      if (path.includes('/replies')) {
        if (failReplies) throw new Error('replies down');
        return { content: [{ id: 'r-1', authorId: 'self', content: 'R', parentCommentId: 't-1', createdAt: '2026-12-18T02:00:00Z' }], last: true };
      }
      return path.includes('page=0') ? { content: [top(1), top(2)], last: false } : { content: [top(2), top(3)], last: true };
    }
    return previous(path, options);
  });
  await h.render().loadPost('post-pg');
  await tick();
  const first = await h.render().loadComments('post-pg');
  await tick();
  assert.equal(first.last, false);
  assert.equal(requests.length, 1, 'one request per page, no reply fan-out');
  assert.equal(h.render().posts.find(p => p.id === 'post-pg').commentCount, 30, 'partial list does not overwrite the server count');
  await h.render().loadComments('post-pg', { page: 1 });
  await tick();
  assert.equal(h.render().posts.find(p => p.id === 'post-pg').comments.map(c => c.id).join(), 't-1,t-2,t-3', 'deduplicated by id');
  failReplies = true;
  await assert.rejects(h.render().loadComments('post-pg', { parentId: 't-1' }));
  assert.equal(h.render().posts.find(p => p.id === 'post-pg').comments.length, 3, 'failed branch keeps loaded comments');
  failReplies = false;
  await h.render().loadComments('post-pg', { parentId: 't-1' });
  await tick();
  assert.equal(h.render().posts.find(p => p.id === 'post-pg').comments.length, 4);
  assert.equal(h.render().posts.find(p => p.id === 'post-pg').commentCount, 30);
});

test('#269 top-level pages correct a stale commentCount from totalElements; add + refresh is not double counted; reply pages leave it alone', async () => {
  const h = harness();
  const stored = [{ id: 'c-1', authorId: 'self', content: 'One', createdAt: '2026-12-18T01:00:00Z' }];
  h.setRequest((path, options, previous) => {
    if (path === '/api/posts/post-cnt') return { id: 'post-cnt', authorId: 'self', content: 'x', privacy: 'PUBLIC', commentCount: 1, reactionCount: 0, createdAt: '2026-12-18T00:00:00Z' };
    if (path.startsWith('/api/reactions/me')) return undefined;
    if (path === '/api/comments' && options?.method === 'POST') {
      const created = { id: `c-${stored.length + 1}`, authorId: 'self', content: options.body.content, createdAt: '2026-12-18T02:00:00Z' };
      stored.push(created);
      return created;
    }
    if (path.includes('/replies')) return { content: [], last: true, totalElements: 99 };
    if (path.startsWith('/api/comments?')) {
      // Page size 1 here: a partial page whose total is larger than what is loaded.
      return { content: stored.slice(0, 1), totalElements: stored.length + 5, last: false };
    }
    return previous(path, options);
  });
  await h.render().loadPost('post-cnt');
  await tick();
  const count = () => h.render().posts.find(p => p.id === 'post-cnt').commentCount;
  assert.equal(count(), 1);
  await h.render().loadComments('post-cnt');
  await tick();
  assert.equal(count(), 6, 'stale count corrected by the server total even though only 1 comment is loaded');
  await h.render().loadComments('post-cnt', { parentId: 'c-1' });
  await tick();
  assert.equal(count(), 6, 'reply pages do not change the count');
  await h.render().addComment('post-cnt', 'Two');
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(count(), 7, 'optimistic +1 followed by the refresh ends at the server total');
});

test('#269 & #51 reloading a comment page or reply branch removes deleted comments (including empty page) while preserving other branches and keeping data on failure', async () => {
  const h = harness();
  let topLevel = [
    { id: 'c-1', authorId: 'other', content: 'First', createdAt: '2026-12-18T01:00:00Z' },
    { id: 'c-2', authorId: 'other', content: 'Second', createdAt: '2026-12-18T02:00:00Z' },
  ];
  let repliesByParent = {
    'c-1': [{ id: 'r-1', authorId: 'other', content: 'Reply 1', parentCommentId: 'c-1', createdAt: '2026-12-18T03:00:00Z' }],
    'c-2': [{ id: 'r-2', authorId: 'other', content: 'Reply 2', parentCommentId: 'c-2', createdAt: '2026-12-18T03:05:00Z' }],
  };
  let failTop = false;
  let failReply = false;

  h.setRequest((path, options, previous) => {
    if (path === '/api/posts/post-del') {
      return { id: 'post-del', authorId: 'other', content: 'x', privacy: 'PUBLIC', commentCount: 2, reactionCount: 0, createdAt: '2026-12-18T00:00:00Z' };
    }
    if (path.startsWith('/api/reactions/me')) return undefined;
    if (path.includes('/replies')) {
      if (failReply) throw new Error('replies unavailable');
      const match = path.match(/\/api\/comments\/([^/]+)\/replies/);
      const pid = match ? decodeURIComponent(match[1]) : '';
      const list = repliesByParent[pid] ?? [];
      return { content: list, totalElements: list.length, totalPages: list.length ? 1 : 0, last: true };
    }
    if (path.startsWith('/api/comments?')) {
      if (failTop) throw new Error('top unavailable');
      return { content: topLevel, totalElements: topLevel.length, totalPages: topLevel.length ? 1 : 0, last: true };
    }
    return previous(path, options);
  });

  await h.render().loadPost('post-del');
  await tick();
  await h.render().loadComments('post-del');
  await h.render().loadComments('post-del', { parentId: 'c-1' });
  await h.render().loadComments('post-del', { parentId: 'c-2' });
  await tick();
  const ids = () => Array.from(h.render().posts.find(p => p.id === 'post-del').comments, c => c.id).sort();
  assert.deepEqual(ids(), ['c-1', 'c-2', 'r-1', 'r-2']);

  // B deletes c-1: reloading top-level page removes c-1 and its reply r-1, while preserving c-2 and r-2
  topLevel = [topLevel[1]];
  await h.render().loadComments('post-del');
  await tick();
  assert.deepEqual(ids(), ['c-2', 'r-2'], 'deleted top-level comment and its replies are pruned while surviving branch stays');
  assert.equal(h.render().posts.find(p => p.id === 'post-del').commentCount, 1);

  // Failed reply reload keeps existing loaded reply r-2 intact
  failReply = true;
  await assert.rejects(h.render().loadComments('post-del', { parentId: 'c-2' }));
  assert.deepEqual(ids(), ['c-2', 'r-2'], 'failed branch request preserves loaded replies');

  // B deletes r-2: successful empty reply reload removes r-2 without touching c-2
  failReply = false;
  repliesByParent['c-2'] = [];
  await h.render().loadComments('post-del', { parentId: 'c-2' });
  await tick();
  assert.deepEqual(ids(), ['c-2'], 'empty reply branch reconciles deleted reply while keeping top-level comment');

  // Failed top-level reload keeps c-2 intact
  failTop = true;
  await assert.rejects(h.render().loadComments('post-del'));
  assert.deepEqual(ids(), ['c-2'], 'failed top-level request preserves loaded comment');

  // B deletes the last comment c-2: successful empty top-level page (totalElements=0) clears state completely
  failTop = false;
  topLevel = [];
  await h.render().loadComments('post-del');
  await tick();
  const finalPost = h.render().posts.find(p => p.id === 'post-del');
  assert.deepEqual(Array.from(finalPost.comments, c => c.id), [], 'empty top-level response removes the last deleted comment');
  assert.equal(finalPost.commentCount, 0);
});

test('#274 reactToPost syncs both server reaction total and counts from /api/reactions/summary', async () => {
  const h = harness();
  h.setRequest((path, options, previous) => {
    if (path === '/api/posts/post-rx') {
      return { id: 'post-rx', authorId: 'other', content: 'hi', privacy: 'PUBLIC', commentCount: 0, reactionCount: 1, createdAt: '2026-12-18T00:00:00Z' };
    }
    if (path.startsWith('/api/reactions/me')) return undefined;
    if (path === '/api/reactions' && options?.method === 'PUT') return { ok: true };
    if (path.startsWith('/api/reactions/summary')) return { total: 3, counts: { LIKE: 1, LOVE: 1, HAHA: 1 } };
    return previous(path, options);
  });
  await h.render().loadPost('post-rx');
  await tick();
  await h.render().reactToPost('post-rx', 'HAHA');
  await tick();
  const updated = h.render().posts.find(p => p.id === 'post-rx');
  assert.equal(updated.likes, 3, 'provider updates post.likes to server total 3');
  assert.equal(updated.reaction, 'haha');
  assert.deepEqual({ ...updated.reactionSummary?.counts }, { LIKE: 1, LOVE: 1, HAHA: 1 }, 'provider preserves server reaction breakdown');
  assert.equal(updated.reactionSummary?.total, 3);
  assert.equal(updated.reactionSummary?.reaction, 'HAHA');
});

test('#269 posting reply #21 keeps the confirmed reply when ASC page-0 refresh returns last=false, and top-level refresh keeps loaded page-1 items', async () => {
  const h = harness();
  const replies = Array.from({ length: 20 }, (_, i) => ({
    id: `r-${i + 1}`,
    authorId: 'other',
    content: `Reply ${i + 1}`,
    parentCommentId: 't-1',
    createdAt: new Date(Date.UTC(2026, 11, 18, 1, i, 0)).toISOString(),
  }));
  // 25 top-level comments ordered newest-first (t-25 newest -> t-1 oldest)
  const topAll = Array.from({ length: 25 }, (_, i) => ({
    id: `t-${25 - i}`,
    authorId: 'other',
    content: `Top ${25 - i}`,
    createdAt: new Date(Date.UTC(2026, 11, 18, 0, 25 - i, 0)).toISOString(),
  }));

  h.setRequest((path, options, previous) => {
    if (path === '/api/posts/post-21') {
      return { id: 'post-21', authorId: 'other', content: 'x', privacy: 'PUBLIC', commentCount: topAll.length, reactionCount: 0, createdAt: '2026-12-18T00:00:00Z' };
    }
    if (path.startsWith('/api/reactions/me')) return undefined;
    if (path === '/api/comments' && options?.method === 'POST') {
      if (options.body.parentCommentId === 't-1') {
        const created = {
          id: 'r-21',
          authorId: 'self',
          content: options.body.content,
          parentCommentId: 't-1',
          createdAt: new Date(Date.UTC(2026, 11, 18, 1, 20, 0)).toISOString(),
        };
        replies.push(created);
        return created;
      }
      const created = {
        id: 't-26',
        authorId: 'self',
        content: options.body.content,
        createdAt: new Date(Date.UTC(2026, 11, 18, 0, 26, 0)).toISOString(),
      };
      topAll.unshift(created);
      return created;
    }
    if (path.startsWith('/api/comments/t-1/replies?')) {
      const page = Number(new URLSearchParams(path.split('?')[1]).get('page') ?? 0);
      const slice = replies.slice(page * 20, (page + 1) * 20);
      return { content: slice, totalElements: replies.length, totalPages: Math.ceil(replies.length / 20), last: (page + 1) * 20 >= replies.length };
    }
    if (path.startsWith('/api/comments?')) {
      const page = Number(new URLSearchParams(path.split('?')[1]).get('page') ?? 0);
      const slice = topAll.slice(page * 20, (page + 1) * 20);
      return { content: slice, totalElements: topAll.length, totalPages: Math.ceil(topAll.length / 20), last: (page + 1) * 20 >= topAll.length };
    }
    return previous(path, options);
  });

  await h.render().loadPost('post-21');
  await tick();
  // Load top-level page 0 (t-25..t-6) and page 1 via Load More (t-5..t-1), plus 20 replies on t-1
  await h.render().loadComments('post-21', { page: 0 });
  await h.render().loadComments('post-21', { page: 1 });
  await h.render().loadComments('post-21', { parentId: 't-1', page: 0 });
  await tick();

  // Post reply #21: server ASC page 0 returns r-1..r-20 with last=false; r-21 MUST survive
  await h.render().addComment('post-21', 'Reply 21', 't-1');
  await new Promise(resolve => setTimeout(resolve, 20));
  const afterReply = h.render().posts.find(p => p.id === 'post-21');
  const replyIds = Array.from(afterReply.comments.filter(c => c.parentId === 't-1'), c => c.id);
  assert.equal(replyIds.length, 21, 'all 20 page-0 replies plus confirmed reply #21 remain');
  assert.ok(replyIds.includes('r-21'), 'confirmed reply #21 survives ASC page-0 refresh when last=false');

  // Post top-level comment t-26: page 0 returns t-26..t-7 (last=false); previously loaded page-1 t-6..t-1 MUST survive
  await h.render().addComment('post-21', 'Top 26');
  await new Promise(resolve => setTimeout(resolve, 20));
  const afterTop = h.render().posts.find(p => p.id === 'post-21');
  const topIds = Array.from(afterTop.comments.filter(c => !c.parentId), c => c.id);
  assert.ok(topIds.includes('t-26'), 'new top-level comment present');
  assert.ok(topIds.includes('t-1') && topIds.includes('t-5'), 'previously loaded page-1 top-level comments remain visible');
  assert.equal(afterTop.commentCount, 26);

  // Page 0 cannot decide what disappeared on page 1.
  topAll.pop();
  await h.render().loadComments("post-21", { page: 0 });
  const current = () => h.render().posts.find(p => p.id === "post-21");
  assert.ok(current().comments.some(c => c.id === "t-1"));
  await h.render().loadComments("post-21", { page: 1 });
  assert.equal(current().commentCount, 25);
  assert.equal(current().comments.filter(c => !c.parentId).length, 25);
  assert.ok(!current().comments.some(c => c.id === "t-1" || c.parentId === "t-1"));
  assert.ok(current().comments.some(c => c.id === "t-2"));
});

test('#274 a delayed preview cannot roll back a confirmed comment and its refreshed count', async () => {
  const h = harness();
  const original = { id: 'old', authorId: 'other', content: 'Original', createdAt: '2026-12-18T01:00:00Z' };
  const added = { id: 'new', authorId: 'self', content: 'New', createdAt: '2026-12-18T02:00:00Z' };
  let release;
  let refreshed = false;
  h.setRequest((path, options, previous) => {
    if (path === '/api/posts/preview') return {
      id: 'preview', authorId: 'other', content: 'x', privacy: 'PUBLIC',
      commentCount: 1, reactionCount: 0, createdAt: original.createdAt,
    };
    if (path.startsWith('/api/reactions/me')) return undefined;
    if (path === '/api/comments' && options?.method === 'POST') return added;
    if (path.startsWith('/api/comments?')) {
      if (new URLSearchParams(path.split('?')[1]).get('size') === '2') {
        return new Promise(resolve => { release = resolve; });
      }
      refreshed = true;
      return { content: [added, original], totalElements: 2, last: true };
    }
    return previous(path, options);
  });
  await h.render().loadPost('preview');
  const preview = h.render().loadComments('preview', { size: 2, silent: true });
  await tick();
  await h.render().addComment('preview', 'New');
  await tick();
  const post = () => h.render().posts.find(p => p.id === 'preview');
  assert.ok(refreshed);
  assert.equal(post().comments.length, 2);
  release({ content: [original], totalElements: 1, last: true });
  await preview;
  assert.equal(post().commentCount, 2);
  assert.deepEqual(Array.from(post().comments, c => c.id).sort(), ['new', 'old']);
});

test('#270: loadConversations keeps conversations ready when active thread history GET fails 500', async () => {
  const h = harness({ pathname: '/messages/friend' });
  h.setRequest((path, options, previous) => {
    if (path === '/api/chat/conversations') {
      return [{ id: 'chat', type: 'PRIVATE', participantIds: ['self', 'friend'], lastMessagePreview: 'Chào bạn' }];
    }
    if (path.includes('/chat/messages')) {
      throw new ApiError('history down', 500);
    }
    return previous(path, options);
  });
  await h.render().__test.loadConversations();
  await tick();
  const state = h.render();
  assert.equal(state.regionStatus('conversations'), 'ready', 'conversation list stays ready when GET /conversations returned 200');
  assert.equal(state.regionStatus('chat:friend'), 'error', 'active thread history is marked failed independently');
  assert.ok(state.conversations.friend, 'conversation metadata is still populated in the list');
});

test('#270: retryRegion("requests") reloads only friend requests and never touches friends load state or endpoint', async () => {
  const h = harness();
  let failFriends = false;
  let failRequests = true;
  const calledPaths = [];
  h.setRequest((path, options, previous) => {
    calledPaths.push(path);
    if (path.startsWith('/api/users/me/friends')) {
      if (failFriends) throw new ApiError('friends down', 500);
      return { content: [{ id: 'friend-1', fullName: 'Bạn Một' }], totalElements: 1, totalPages: 1, last: true };
    }
    if (path.startsWith('/api/users/me/friend-requests')) {
      if (failRequests) throw new ApiError('requests down', 500);
      return { content: [], totalElements: 0, totalPages: 0, last: true };
    }
    const stub = collectionStub(path);
    if (stub !== undefined) return stub;
    if (path.startsWith('/api/feed/me')) return [];
    if (path.startsWith('/api/notifications/me')) return { content: [], totalElements: 0, totalPages: 0, last: true };
    return previous(path, options);
  });

  await h.render().__test.refreshData();
  await tick();
  assert.equal(h.render().regionStatus('friends'), 'ready');
  assert.equal(h.render().regionStatus('requests'), 'error');

  // Now friends endpoint starts failing while requests recovers; retrying requests must NOT call /friends or flip friends to error
  failFriends = true;
  failRequests = false;
  calledPaths.length = 0;
  await h.render().retryRegion('requests');
  await tick();
  const after = h.render();
  assert.equal(calledPaths.some(p => p.startsWith('/api/users/me/friends')), false, 'retrying requests must not call friends API');
  assert.equal(calledPaths.some(p => p.startsWith('/api/users/me/friend-requests')), true, 'retrying requests calls friend-requests API');
  assert.equal(after.regionStatus('requests'), 'ready', 'requests recovers cleanly to empty ready state');
  assert.equal(after.regionStatus('friends'), 'ready', 'friends stays ready and untouched');
});

test('#270: background loadConversations does not clear a failed openConversation history error before Retry', async () => {
  const h = harness({ pathname: '/messages/friend' });
  let failOpen = true;
  h.setRequest((path, options, previous) => {
    if (path === '/api/chat/conversations' && options?.method === 'POST') {
      if (failOpen) throw new ApiError('open failed', 500);
      return { id: 'chat', type: 'PRIVATE', participantIds: ['self', 'friend'] };
    }
    if (path === '/api/chat/conversations') {
      return [{ id: 'chat', type: 'PRIVATE', participantIds: ['self', 'friend'], lastMessagePreview: 'Hi' }];
    }
    if (path.includes('/chat/messages')) {
      return { content: [message('m-1', { content: 'Hi' })], last: true };
    }
    if (path.endsWith('/read')) return null;
    return previous(path, options);
  });

  await assert.rejects(h.render().openConversation('friend'));
  await tick();
  assert.equal(h.render().regionStatus('chat:friend'), 'error');

  // Background conversation-list refresh succeeds, but openConversation's error remains retryable until Retry runs
  await h.render().__test.loadConversations();
  await tick();
  assert.equal(h.render().regionStatus('conversations'), 'ready');
  assert.equal(h.render().regionStatus('chat:friend'), 'error');

  failOpen = false;
  await h.render().openConversation('friend');
  await tick();
  assert.equal(h.render().regionStatus('chat:friend'), 'ready');
});

test('#270: retrying conversations reconciles an empty server list while preserving threads updated in-flight, and POST /read failure preserves unread count', async () => {
  const h = harness({ pathname: '/messages/friend' });
  let mode = 'loaded';
  let failRead = true;
  h.setRequest((path, options, previous) => {
    if (path === '/api/chat/conversations') {
      if (mode === 'fail') throw new ApiError('conversations down', 500);
      if (mode === 'empty') return [];
      return [{ id: 'chat', type: 'PRIVATE', participantIds: ['self', 'friend'], unreadCount: 2, lastMessagePreview: 'Hi' }];
    }
    if (path.includes('/chat/messages')) {
      return { content: [message('m-1', { senderId: 'friend', content: 'Hi' })], last: true };
    }
    if (path.endsWith('/read')) {
      if (failRead) throw new ApiError('read ack failed', 500);
      return null;
    }
    return previous(path, options);
  });

  // 1. Initial load: GET /messages succeeds while POST /read fails -> history renders and unread stays 2
  await h.render().__test.loadConversations();
  await tick();
  assert.equal(h.render().regionStatus('conversations'), 'ready');
  assert.equal(h.render().conversations.friend.messages.length, 1);
  assert.equal(h.render().conversations.friend.unread, 2, 'unread stays 2 when POST /read fails');

  // 2. Next refresh fails 500 -> keeps previously loaded conversation
  mode = 'fail';
  await assert.rejects(h.render().__test.loadConversations());
  await tick();
  assert.equal(h.render().regionStatus('conversations'), 'error');
  assert.ok(h.render().conversations.friend, 'failed refresh preserves prior conversation');

  // 3. Retry succeeds with empty list [] -> ready AND old conversation is cleared
  mode = 'empty';
  await h.render().retryRegion('conversations');
  await tick();
  assert.equal(h.render().regionStatus('conversations'), 'ready');
  assert.deepEqual(Object.keys(h.render().conversations), [], 'empty recovery clears stale conversations');

  // 4. When POST /read succeeds, unread becomes 0
  mode = 'loaded';
  failRead = false;
  await h.render().retryRegion('conversations');
  await tick();
  assert.equal(h.render().conversations.friend.unread, 0, 'confirmed POST /read clears unread');
});

test('#270: stale conversation list response cannot wipe or fail a newer retry result', async () => {
  const h = harness({ pathname: '/messages' });
  let releaseFirst;
  let callIndex = 0;
  h.setRequest((path, options, previous) => {
    if (path === '/api/chat/conversations' && !options?.method) {
      callIndex += 1;
      if (callIndex === 1) {
        return new Promise(resolve => { releaseFirst = resolve; });
      }
      return [{ id: 'chat', type: 'PRIVATE', participantIds: ['self', 'friend'], lastMessagePreview: 'Recovered' }];
    }
    return previous(path, options);
  });

  const staleLoad = h.render().__test.loadConversations();
  await tick();
  await h.render().retryRegion('conversations');
  await tick();
  assert.ok(h.render().conversations.friend, 'newer retry populated the conversation');
  assert.equal(h.render().regionStatus('conversations'), 'ready');

  // Stale request A resolves late with [] -> must be ignored
  releaseFirst([]);
  await staleLoad;
  await tick();
  assert.ok(h.render().conversations.friend, 'stale empty response must not wipe newer recovered conversation');
  assert.equal(h.render().regionStatus('conversations'), 'ready');
});

test('#270: background history GET recovery (500 -> 200) clears background chat error while keeping openConversation errors separate', async () => {
  const h = harness({ pathname: '/messages/friend' });
  let failHistory = true;
  h.setRequest((path, options, previous) => {
    if (path === '/api/chat/conversations' && !options?.method) {
      return [{ id: 'chat', type: 'PRIVATE', participantIds: ['self', 'friend'], lastMessagePreview: 'Hi' }];
    }
    if (path.includes('/conversations/chat/messages')) {
      if (failHistory) throw new ApiError('history down', 500);
      return { content: [message('m-1', { senderId: 'friend', content: 'Recovered msg' })], last: true };
    }
    if (path.endsWith('/read')) return null;
    return previous(path, options);
  });

  await h.render().__test.loadConversations();
  await tick();
  assert.equal(h.render().regionStatus('conversations'), 'ready');
  assert.equal(h.render().regionStatus('chat:friend'), 'error');

  failHistory = false;
  await h.render().__test.loadConversations();
  await tick();
  assert.equal(h.render().regionStatus('conversations'), 'ready');
  assert.equal(h.render().regionStatus('chat:friend'), 'ready', 'background GET 200 clears prior background GET 500 error');
  assert.equal(h.render().conversations.friend.messages.length, 1);
  assert.equal(h.render().conversations.friend.messages[0].text, 'Recovered msg');
});

test('#270: loadFanpageInbox isolates single-thread history 500 without failing the whole Fanpage list', async () => {
  const h = harness({ pathname: '/messages?fanpage=fp-1' });
  const convOk = 'dm-page:fp-1:cust-1';
  const convBad = 'dm-page:fp-1:cust-2';
  let failBadHistory = true;
  h.setRequest((path, options, previous) => {
    if (path === '/api/chat/requests?box=outgoing&fanpageId=fp-1') return [];
    if (path === '/api/chat/conversations?fanpageId=fp-1') {
      return [
        { id: convOk, type: 'PRIVATE', fanpageId: 'fp-1', participantIds: ['fp-1', 'cust-1'], lastMessagePreview: 'OK preview' },
        { id: convBad, type: 'PRIVATE', fanpageId: 'fp-1', participantIds: ['fp-1', 'cust-2'], lastMessagePreview: 'Bad preview' },
      ];
    }
    if (path.includes(encodeURIComponent(convOk)) && path.includes('/messages')) {
      return { content: [message('m-ok', { conversationId: convOk, senderId: 'cust-1', content: 'Hello from cust 1' })], last: true };
    }
    if (path.includes(encodeURIComponent(convBad)) && path.includes('/messages')) {
      if (failBadHistory) throw new ApiError('thread history down', 500);
      return { content: [message('m-bad', { conversationId: convBad, senderId: 'cust-2', content: 'Recovered from cust 2' })], last: true };
    }
    if (path.endsWith('/read')) return null;
    return previous(path, options);
  });

  await h.render().loadFanpageInbox('fp-1');
  await tick();
  const state = h.render();
  assert.equal(state.regionStatus('fanpage-inbox:fp-1'), 'ready', 'Fanpage list stays ready when only one thread history fails');
  assert.equal(state.regionStatus(`chat:${convBad}`), 'error', 'failed thread is marked errored independently');
  assert.equal(state.regionStatus(`chat:${convOk}`), 'ready', 'healthy thread is unaffected');
  assert.equal(state.fanpageConversations['fp-1'][convOk].messages.length, 1);
  assert.ok(state.fanpageConversations['fp-1'][convBad], 'failed thread metadata is preserved in the list');

  failBadHistory = false;
  await h.render().loadFanpageInbox('fp-1');
  await tick();
  const recovered = h.render();
  assert.equal(recovered.regionStatus('fanpage-inbox:fp-1'), 'ready');
  assert.equal(recovered.regionStatus(`chat:${convBad}`), 'ready', 'recovered thread clears its error');
  assert.equal(recovered.fanpageConversations['fp-1'][convBad].messages.length, 1);
});
