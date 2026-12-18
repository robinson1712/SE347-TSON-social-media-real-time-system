import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';
import * as adapters from '../src/lib/adapters.ts';
import * as relationships from '../src/lib/relationships.ts';
import * as savedPosts from '../src/lib/saved-posts.ts';
import * as uiError from '../src/lib/ui-error.ts';
import { ApiError, SessionChangedError } from '../src/lib/api-client.ts';

// Execute the actual hook with controlled HTTP/socket scheduling. Only expose
// private callbacks in memory; no copy of the synchronization algorithm.
function harness() {
  const session = { accountId: 'self', accessToken: 'test' }, slots = [], effects = [], sockets = [], calls = [];
  let cursor = 0, request = async (path, options) => {
    if (path === '/api/users/me') return { id: 'self', fullName: 'Person' };
    if (path.startsWith('/api/users/')) return { id: path.split('/').at(-1), fullName: 'Person' };
    if (path === '/api/chat/conversations') { const chat = { id: 'chat', type: 'PRIVATE', participantIds: ['self', 'friend'] }; return options?.method === 'POST' ? chat : [chat]; }
    if (path.includes('/messages')) return { content: [], last: true };
  };
  const api = { getSession: () => session, getVersion: () => 0, subscribe: () => () => {}, ensureFreshAccessToken: async () => {}, request: (...args) => { calls.push(args); return Promise.resolve(request(...args)); } };
  const hooks = {
    createContext: () => ({}), useContext: () => null,
    useState: initial => { const i = cursor++; if (!(i in slots)) slots[i] = initial; return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }]; },
    useRef: initial => { const i = cursor++; return slots[i] ||= { current: initial }; },
    useCallback: callback => callback, useMemo: callback => callback(),
    useEffect: callback => effects.push(callback), useSyncExternalStore: () => session,
  };
  class Socket {
    constructor(options) { this.options = options; sockets.push(this); }
    connect() { return Promise.resolve(); }
    send() {}
    isConnected() { return true; }
    disconnect() {}
  }
  const source = readFileSync(new URL('../src/components/social-provider.tsx', import.meta.url), 'utf8')
    .replace('    session, ready, loading:', '    __test: { receiveMessage, loadConversations, renderNotifications, chatSocket }, session, ready, loading:')
    + '\nexport { useSocialState };';
  const exports = {};
  runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText, {
    exports, require: name => name === 'react' ? hooks : name.includes('api-client') ? { api, ApiError, SessionChangedError } : name.includes('adapters') ? adapters : name.includes('relationships') ? relationships : name.includes('saved-posts') ? savedPosts : name.includes('ui-error') ? uiError : name.includes('skeleton') ? { AppShellSkeleton: () => null } : name.includes('realtime') ? { StompConnection: Socket } : {},
    window: { location: { pathname: '/messages/friend', origin: 'http://localhost' } }, process: { env: {} }, URL, URLSearchParams,
    setTimeout: (...args) => { const timer = setTimeout(...args); timer.unref(); return timer; }, clearTimeout,
    setInterval: () => 1, clearInterval,
  });
  const render = () => { cursor = 0; effects.length = 0; return exports.useSocialState(session); };
  return { render, effects, sockets, calls, setRequest: fn => { const previous = request; request = (path, options) => fn(path, options, previous); } };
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
  const h = harness(); h.render();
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

test('PB-28: requestFriend tracks PENDING_SENT without granting Friend status and cancelFriendRequest resets to NONE', async () => {
  const h = harness();
  h.setRequest((path, options, previous) => {
    if (path === '/api/users/user-b/friend-request' && options?.method === 'POST') {
      return { id: 'fr-1', requesterId: 'self', addresseeId: 'user-b', status: 'PENDING' };
    }
    if (path === '/api/users/friend-requests/fr-1/decline' && options?.method === 'PUT') {
      return { id: 'fr-1', requesterId: 'self', addresseeId: 'user-b', status: 'DECLINED' };
    }
    return previous(path, options);
  });

  await h.render().requestFriend('user-b');
  let state = h.render();
  assert.deepEqual(Array.from(state.friends), []);
  assert.equal(state.relationships['user-b']?.status, 'PENDING_SENT');
  assert.equal(state.relationships['user-b']?.friendshipId, 'fr-1');

  await state.cancelFriendRequest('user-b');
  state = h.render();
  assert.deepEqual(Array.from(state.friends), []);
  assert.equal(state.relationships['user-b']?.status, 'NONE');
});

test('PB-28: blockUser clears friend/follow state, blocks follow retries, and preserves historical comments on own posts', async () => {
  const h = harness();
  let blocked = false;
  h.setRequest((path, options, previous) => {
    if (path === '/api/users/user-b/block' && options?.method === 'POST') { blocked = true; return null; }
    if (path === '/api/users/user-b/follow-status') return { following: !blocked, followerCount: blocked ? 0 : 1, followingCount: 0 };
    if (path === '/api/users/user-b/friendship-status') return { status: blocked ? 'NONE' : 'FRIENDS', friendshipId: blocked ? null : 'fr-1', blocked };
    if (path.startsWith('/api/posts/author/self')) return { content: [{ id: 'own-post', authorId: 'self', content: 'Mine', privacy: 'PUBLIC', createdAt: '2026-10-25T00:00:00Z' }], last: true };
    if (path.startsWith('/api/posts/author/user-b')) return { content: blocked ? [] : [{ id: 'b-post', authorId: 'user-b', content: 'Theirs', privacy: 'FRIENDS', createdAt: '2026-10-25T00:00:00Z' }], last: true };
    if (path.startsWith('/api/comments?')) return { content: [{ id: 'c-old', authorId: 'user-b', content: 'Old comment', createdAt: '2026-10-25T00:00:00Z' }], last: true };
    if (path.includes('/replies')) return { content: [], last: true };
    if (path.startsWith('/api/reactions/me')) return null;
    if (path === '/api/users/user-b/follow' && options?.method === 'POST') throw new ApiError('Blocked', 409);
    return previous(path, options);
  });

  await h.render().loadProfile('self');
  await h.render().loadComments('own-post');
  await h.render().loadProfile('user-b');
  await h.render().syncRelationship('user-b');
  let state = h.render();
  assert.deepEqual(Array.from(state.friends), ['user-b']);
  assert.deepEqual(Array.from(state.following), ['user-b']);
  assert.ok(state.posts.some(p => p.id === 'b-post'));

  await state.blockUser('user-b');
  state = h.render();
  assert.deepEqual(Array.from(state.blocked), ['user-b']);
  assert.deepEqual(Array.from(state.friends), []);
  assert.deepEqual(Array.from(state.following), []);
  assert.equal(state.relationships['user-b']?.blocked, true);
  assert.equal(state.posts.some(p => p.id === 'b-post'), false);
  // Historical comment from user-b on own-post stays intact (AC3).
  assert.deepEqual(Array.from(state.posts.find(p => p.id === 'own-post')?.comments || [], c => c.id), ['c-old']);

  // Blocked user cannot be followed.
  await assert.rejects(() => state.toggleFollow('user-b'), error => error instanceof ApiError && error.status === 409);
  assert.deepEqual(Array.from(h.render().following), []);
});

test('PB-28: loadProfile reconciles stale cached FRIENDS posts when backend stops returning them', async () => {
  const h = harness();
  let isFriend = true;
  h.setRequest((path, options, previous) => {
    if (path === '/api/users/user-b/follow-status') return { following: true, followerCount: 1, followingCount: 0 };
    if (path === '/api/users/user-b/friendship-status') return { status: isFriend ? 'FRIENDS' : 'NONE', friendshipId: isFriend ? 'fr-1' : null, blocked: false };
    if (path.startsWith('/api/posts/author/user-b')) {
      const content = [{ id: 'b-pub', authorId: 'user-b', content: 'Public', privacy: 'PUBLIC', postType: 'SHARE', createdAt: '2026-10-25T00:00:00Z' }];
      if (isFriend) content.push({ id: 'b-fri', authorId: 'user-b', content: 'Friends', privacy: 'FRIENDS', postType: 'SHARE', createdAt: '2026-10-25T00:00:00Z' });
      return { content, last: true };
    }
    if (path.startsWith('/api/reactions/me')) return null;
    return previous(path, options);
  });

  await h.render().loadProfile('user-b');
  assert.deepEqual(Array.from(h.render().posts, p => p.id), ['b-pub', 'b-fri']);

  isFriend = false;
  await h.render().loadProfile('user-b');
  assert.deepEqual(Array.from(h.render().posts, p => p.id), ['b-pub']);
});

test('PB-66 AC5: toggleSave keeps server truth on failure, reconciles lost responses, and never fabricates saved state', async () => {
  const h = harness();
  let serverSaved = false;
  let failSave = 'http-500';
  h.setRequest((path, options, previous) => {
    if (path === '/api/saved' && options?.method === 'PUT') {
      if (failSave === 'http-500') throw new ApiError('Server error', 500);
      if (failSave === 'drop-after-commit') {
        serverSaved = true;
        throw new ApiError('Connection lost', 0);
      }
      serverSaved = true;
      return { id: 'saved-1', targetType: 'POST', targetId: 'post-1', userId: 'self' };
    }
    if (path.startsWith('/api/saved/me')) {
      return serverSaved ? { id: 'saved-1', targetType: 'POST', targetId: 'post-1', userId: 'self' } : null;
    }
    if (path.startsWith('/api/saved?') && options?.method === 'DELETE') {
      serverSaved = false;
      return null;
    }
    return previous(path, options);
  });

  // HTTP 500: must not mark post-1 saved optimistically.
  await assert.rejects(() => h.render().toggleSave('post-1', true), err => err instanceof ApiError && err.status === 500);
  assert.deepEqual(Array.from(h.render().saved), []);

  // Lost response after server commit (status 0): throws error (no fake success) AND reconciles with GET /api/saved/me.
  failSave = 'drop-after-commit';
  await assert.rejects(() => h.render().toggleSave('post-1', true), err => err instanceof ApiError && err.status === 0);
  assert.deepEqual(Array.from(h.render().saved), ['post-1']);

  // Full offline (both unsave and reconcile fail): keeps previous confirmed state ['post-1'] without faking success.
  let offline = true;
  h.setRequest((path, options, previous) => {
    if (offline && path.startsWith('/api/saved')) throw new ApiError('Offline', 0);
    return previous(path, options);
  });
  await assert.rejects(() => h.render().toggleSave('post-1', false), err => err instanceof ApiError && err.status === 0);
  assert.deepEqual(Array.from(h.render().saved), ['post-1']);
  offline = false;

  // Confirmed unsave clears saved list.
  failSave = '';
  const confirmed = await h.render().toggleSave('post-1', false);
  assert.equal(confirmed, false);
  assert.deepEqual(Array.from(h.render().saved), []);
});

test('PB-66 AC4: loadSavedPosts drops revoked posts omitted by backend and loadPost evicts 404/403 from cache', async () => {
  const h = harness();
  let canSeeFriends = true;
  h.setRequest((path, options, previous) => {
    if (path.startsWith('/api/saved/mine')) {
      const content = [{ id: 's-1', targetType: 'POST', targetId: 'pub-1', userId: 'self' }];
      if (canSeeFriends) content.unshift({ id: 's-2', targetType: 'POST', targetId: 'fri-1', userId: 'self' });
      return { content, last: true };
    }
    if (path.startsWith('/api/posts/batch')) {
      const items = [{ id: 'pub-1', authorId: 'user-b', content: 'Public', privacy: 'PUBLIC', createdAt: '2026-10-25T00:00:00Z' }];
      if (canSeeFriends) items.push({ id: 'fri-1', authorId: 'user-b', content: 'Friends', privacy: 'FRIENDS', createdAt: '2026-10-25T00:00:00Z' });
      return items;
    }
    if (path === '/api/posts/fri-1') {
      if (!canSeeFriends) throw new ApiError('Post not found', 404);
      return { id: 'fri-1', authorId: 'user-b', content: 'Friends', privacy: 'FRIENDS', createdAt: '2026-10-25T00:00:00Z' };
    }
    if (path.startsWith('/api/reactions/me')) return null;
    return previous(path, options);
  });

  await h.render().loadSavedPosts();
  assert.deepEqual(Array.from(h.render().saved), ['fri-1', 'pub-1']);

  canSeeFriends = false;
  await h.render().loadSavedPosts();
  assert.deepEqual(Array.from(h.render().saved), ['pub-1']);

  await assert.rejects(() => h.render().loadPost('fri-1'), err => err instanceof ApiError && err.status === 404);
  assert.equal(h.render().posts.some(p => p.id === 'fri-1'), false);
  assert.equal(h.render().saved.includes('fri-1'), false);
});

test('PB-66: saved list paginates via hasMoreSaved and preserves state when GET /api/saved/mine returns 503', async () => {
  const h = harness();
  let fail503 = false;
  h.setRequest((path, options, previous) => {
    if (path.startsWith('/api/saved/mine')) {
      if (fail503) throw new ApiError('Unable to verify saved item visibility right now; please retry', 503);
      const params = new URL(path, 'http://localhost').searchParams;
      const page = Number(params.get('page') || 0);
      if (page === 0) {
        return {
          content: [
            { id: 's-3', targetType: 'POST', targetId: 'post-3', userId: 'self' },
            { id: 's-2', targetType: 'POST', targetId: 'post-2', userId: 'self' },
          ],
          page: 0,
          size: 20,
          totalElements: 3,
          totalPages: 2,
          last: false,
        };
      }
      return {
        content: [{ id: 's-1', targetType: 'POST', targetId: 'post-1', userId: 'self' }],
        page: 1,
        size: 20,
        totalElements: 3,
        totalPages: 2,
        last: true,
      };
    }
    if (path.startsWith('/api/posts/batch')) {
      const ids = (new URL(path, 'http://localhost').searchParams.get('ids') || '').split(',').filter(Boolean);
      return ids.map(id => ({ id, authorId: 'user-b', content: `Post ${id}`, privacy: 'PUBLIC', createdAt: '2026-10-25T00:00:00Z' }));
    }
    if (path.startsWith('/api/reactions/me')) return null;
    return previous(path, options);
  });

  // Page 0 loads without crawling page 1 eagerly.
  await h.render().loadSavedPosts();
  assert.deepEqual(Array.from(h.render().saved), ['post-3', 'post-2']);
  assert.equal(h.render().hasMoreSaved, true);
  assert.equal(h.calls.filter(([path]) => path.startsWith('/api/saved/mine')).length, 1);

  // 503 during loadMoreSavedPosts keeps page 0 intact and allows retrying page 1.
  fail503 = true;
  await assert.rejects(() => h.render().loadMoreSavedPosts(), err => err instanceof ApiError && err.status === 503);
  assert.deepEqual(Array.from(h.render().saved), ['post-3', 'post-2']);
  assert.equal(h.render().hasMoreSaved, true);

  // Retry succeeds and appends page 1, clearing hasMoreSaved when last=true.
  fail503 = false;
  await h.render().loadMoreSavedPosts();
  assert.deepEqual(Array.from(h.render().saved), ['post-3', 'post-2', 'post-1']);
  assert.equal(h.render().hasMoreSaved, false);

  // 503 during full reload does not wipe already-confirmed saved IDs.
  fail503 = true;
  await assert.rejects(() => h.render().loadSavedPosts(), err => err instanceof ApiError && err.status === 503);
  assert.deepEqual(Array.from(h.render().saved), ['post-3', 'post-2', 'post-1']);
});
