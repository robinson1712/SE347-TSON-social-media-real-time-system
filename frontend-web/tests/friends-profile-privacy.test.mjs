import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import Module, { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

/**
 * Renders the real screens with the real Radix/PostCard children, stubbing only the
 * social provider so privacy state can be driven directly.
 */
const sourceRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../src');
const require = createRequire(import.meta.url);

const person = (id, name) => ({ id, name, avatar: 'share_avatar_circle.png', bio: 'Hồ sơ', location: 'TP. Hồ Chí Minh' });
const people = [
  person('user-1', 'Thiên Sơn'),
  person('user-2', 'Bạn Kiểm Thử'),
  person('user-3', 'Người gửi lời mời'),
  person('user-4', 'Bị Chặn Rồi'),
  person('user-5', 'Đã Gửi Lời Mời'),
];

function socialState(overrides = {}) {
  const noop = async () => {};
  return {
    people, self: people[0], session: { accountId: 'user-1' },
    friends: ['user-2'], requests: ['user-3'], following: ['user-2', 'user-5'], saved: [], blocked: [],
    friendshipStatuses: {
      'user-2': { status: 'FRIENDS', friendshipId: 'friendship-2' },
      'user-3': { status: 'PENDING_RECEIVED', friendshipId: 'friendship-1' },
      'user-5': { status: 'PENDING_SENT', friendshipId: 'friendship-5' },
    },
    profilePostIds: {}, posts: [], conversations: {}, messageDrafts: {}, preferences: { audience: 'Public', notifications: true },
    theme: 'light', toast: "", storageStatus: "", storageError: "", shareFlight: null, preview: null, composerDraft: { text: '', attachments: [], audience: null },
    notifications: [], loading: false, error: '', ready: true, chatConnected: false, setToast: () => {},
    loadProfile: noop, loadConversations: noop, searchPeople: noop, openConversation: noop, sendMessage: noop,
    requestFriend: noop, cancelFriendRequest: noop, acceptFriend: noop, declineFriend: noop, removeFriend: noop,
    toggleFollow: noop, blockUser: noop, unblockUser: noop, loadComments: noop, reactToPost: noop,
    ...overrides,
  };
}

function loadScreens(state) {
  const modules = new Map();
  function loadSource(path) {
    if (path === resolve(sourceRoot, 'components/social-provider.tsx')) {
      return { useSocial: () => state };
    }
    if (modules.has(path)) return modules.get(path).exports;
    const module = new Module(path);
    module.filename = path;
    modules.set(path, module);
    module.require = specifier => {
      if (specifier.startsWith('@/') || specifier.startsWith('.')) {
        const base = specifier.startsWith('@/') ? resolve(sourceRoot, specifier.slice(2)) : resolve(dirname(path), specifier);
        const target = [base, `${base}.ts`, `${base}.tsx`].find(candidate => existsSync(candidate));
        if (target) return loadSource(target);
      }
      return require(specifier);
    };
    const { outputText } = ts.transpileModule(readFileSync(path, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
      fileName: path,
    });
    module._compile(outputText, path);
    return module.exports;
  }
  return loadSource(resolve(sourceRoot, 'components/screens.tsx'));
}

const post = (id, authorId, audience) => ({
  id, authorId, author: 'Bạn Kiểm Thử', text: `Nội dung ${id}`, theme: 'blue', time: '', likes: 0,
  comments: [], audience, own: false,
});

test('AC3: the friends screen lists blocked users in their own tab and hides them everywhere else', () => {
  const screens = loadScreens(socialState({ blocked: ['user-4'] }));

  const blocked = renderToStaticMarkup(React.createElement(screens.FriendsScreen, { filter: 'blocked' }));
  assert.match(blocked, /href="\/friends\/blocked"/);
  assert.match(blocked, /(?:Đã chặn|Blocked) \(1\)/);
  assert.match(blocked, /Bị Chặn Rồi/);
  assert.match(blocked, /data-action="unblock"[^>]*data-value="user-4"|data-action="unblock"/);
  assert.doesNotMatch(blocked, /data-action="follow"/);

  const all = renderToStaticMarkup(React.createElement(screens.FriendsScreen, { filter: 'all' }));
  assert.match(all, /Bạn Kiểm Thử/);
  assert.doesNotMatch(all, /Bị Chặn Rồi/, 'a blocked user never appears in the friends list');

  const following = renderToStaticMarkup(React.createElement(screens.FriendsScreen, { filter: 'following' }));
  assert.match(following, /Đã Gửi Lời Mời/);
  assert.doesNotMatch(following, /Bị Chặn Rồi/);
});

test('AC1: a pending sent request offers Cancel request instead of a stale Add friend', () => {
  const screens = loadScreens(socialState({ blocked: ['user-4'] }));
  const html = renderToStaticMarkup(React.createElement(screens.FriendsScreen, { filter: 'suggestions' }));
  assert.match(html, /Đã Gửi Lời Mời/);
  assert.match(html, /data-action="cancel-request"[^>]*data-value="user-5"|data-action="cancel-request"/);
  assert.doesNotMatch(html, /Bị Chặn Rồi/, 'blocked users never appear in suggestions');
});

test('AC2 / Review Focus #1: the profile renders only the posts the Backend still authorizes', () => {
  const screens = loadScreens(socialState({
    posts: [post('p-fr', 'user-2', 'Friends'), post('p-pub', 'user-2', 'Public'), post('p-other', 'user-3', 'Friends')],
    profilePostIds: { 'user-2': ['p-pub'] },
  }));
  const html = renderToStaticMarkup(React.createElement(screens.ProfileScreen, { name: 'user-2' }));
  assert.match(html, /id="postp-pub"/);
  assert.doesNotMatch(html, /id="postp-fr"/, 'a cached FRIENDS post that Backend stopped returning is never rendered');
  assert.match(html, /class="profile-heading"/);
  assert.match(html, /href="\/messages\/user-2"/, 'the message link hook stays available for an unblocked profile');
  assert.match(html, /data-action="follow"/);
});

test('AC2: another profile renders zero cached FRIENDS posts when profilePostIds is undefined even if posts caches them', () => {
  const screens = loadScreens(socialState({
    posts: [post('p-fr', 'user-2', 'Friends'), post('p-pub', 'user-2', 'Public')],
    profilePostIds: {},
  }));
  const html = renderToStaticMarkup(React.createElement(screens.ProfileScreen, { name: 'user-2' }));
  assert.doesNotMatch(html, /id="postp-fr"/, 'cached FRIENDS post must not leak when profilePostIds is cleared/undefined');
  assert.doesNotMatch(html, /id="postp-pub"/, 'no cached posts render before the current visit is authorized');
  assert.match(html, /0 (?:bài viết|posts)/);
});

test('AC3 / AT-37: a blocked profile states the block, keeps no posts and offers only unblock', () => {
  const screens = loadScreens(socialState({
    blocked: ['user-4'],
    posts: [post('p-blocked', 'user-4', 'Public')],
    profilePostIds: { 'user-4': [] },
  }));
  const html = renderToStaticMarkup(React.createElement(screens.ProfileScreen, { name: 'user-4' }));
  assert.match(html, /Bị Chặn Rồi/);
  assert.match(html, /Lịch sử trước đó vẫn được giữ lại/i);
  assert.match(html, /Bỏ chặn/);
  assert.doesNotMatch(html, /id="postp-blocked"/);
  assert.doesNotMatch(html, /href="\/messages\/user-4"/, 'a blocked profile offers no message link');
  assert.doesNotMatch(html, /data-action="follow"/);
  assert.doesNotMatch(html, /data-action="friend-request"/);
});
