import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';
import * as i18n from '../src/lib/i18n.ts';
import * as contract from '../src/lib/social-relationship-contract.ts';

/**
 * Renders the real component through a minimal hooks/jsx shim so every control,
 * aria attribute and confirmation dialog is asserted on the actual output tree.
 */
function relationshipHarness({ friendshipStatuses = {}, friends = [], following = [], blocked = [], fail = null } = {}) {
  const slots = [], effects = [];
  let cursor = 0, nodes = [];
  const calls = [], refreshes = [];
  const hooks = {
    useRef: initial => { const i = cursor++; return slots[i] ??= { current: initial }; },
    useState: initial => { const i = cursor++; if (!(i in slots)) slots[i] = initial; return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }]; },
    useCallback: callback => callback,
    useEffect: (callback, deps) => {
      const i = cursor++, previous = slots[i];
      if (!previous || deps.some((value, index) => !Object.is(value, previous.deps[index]))) {
        slots[i] = { deps, cleanup: previous?.cleanup };
        effects.push(() => { slots[i].cleanup?.(); slots[i].cleanup = callback(); });
      }
    },
  };
  const record = name => async id => {
    calls.push([name, id]);
    if (fail?.action === name) throw Object.assign(new Error(fail.message || 'Cannot block this user'), { status: fail.status || 409 });
  };
  const social = {
    friends, following, blocked, friendshipStatuses,
    requestFriend: record('requestFriend'), cancelFriendRequest: record('cancelFriendRequest'),
    acceptFriend: record('acceptFriend'), declineFriend: record('declineFriend'),
    removeFriend: record('removeFriend'), toggleFollow: record('toggleFollow'),
    blockUser: record('blockUser'), unblockUser: record('unblockUser'),
    self: { id: 'user-1', name: 'Thiên Sơn' },
    loadProfile: async id => { refreshes.push(id); },
  };
  const exports = {}, jsx = (type, props) => ({ type, props });
  runInNewContext(ts.transpileModule(readFileSync(new URL('../src/components/relationship-actions.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX }, fileName: 'relationship-actions.tsx',
  }).outputText, {
    exports,
    require: name => name === 'react' ? hooks
      : name === 'react/jsx-runtime' ? { jsx, jsxs: jsx, Fragment: 'fragment' }
      : name.includes('social-relationship-contract') ? contract
      : name.includes('lib/i18n') ? i18n
      : name.includes('api-client') ? { SessionChangedError: class SessionChangedError extends Error {} }
      : name.includes('social-provider') ? { useSocial: () => social }
      : name.includes('ui/button') ? { Button: 'button' }
      : name.includes('ui/dialog') ? { Dialog: 'dialog', DialogContent: 'dialog-content', DialogHeader: 'dialog-header', DialogTitle: 'dialog-title', DialogDescription: 'dialog-description' }
      : name.includes('next/link') ? { default: 'link' }
      : name.includes('lucide-react') ? new Proxy({}, { get: (_target, icon) => `icon:${String(icon)}` })
      : {},
  });
  const flatten = tree => Array.isArray(tree) ? tree.flatMap(flatten) : tree && typeof tree === 'object' ? [tree, ...flatten(tree.props?.children)] : [];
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
  const person = { id: 'user-2', name: 'Bạn Kiểm Thử', avatar: 'share_avatar_circle.png', bio: '', location: '' };
  const h = {
    calls, refreshes, exports,
    render() {
      cursor = 0;
      nodes = flatten(exports.RelationshipActions({ person }));
      for (const run of effects.splice(0)) run();
      return nodes;
    },
    get nodes() { return nodes; },
    byAction(action) { return nodes.find(node => node.props?.['data-action'] === action); },
    async activate(action) {
      const node = h.byAction(action);
      assert.ok(node, `control ${action} exists`);
      node.props.onClick?.({ currentTarget: { isConnected: true, focus() {} } });
      h.render();
      // Drain the action promise chain (await action -> catch/finally) before asserting.
      for (let i = 0; i < 12; i++) await Promise.resolve();
      h.render();
    },
    html() { return textOf(nodes); },
    children(node) { return flatten(node.props?.children); },
    text(node) { return textOf(node); },
  };
  return h;
}

test('AC1 / Review Focus #4: a Follow-only relation renders the public-only indicator and never a friend badge', () => {
  const h = relationshipHarness({ following: ['user-2'] });
  h.render();
  const badge = h.nodes.find(node => node.props?.['data-tone']);
  assert.equal(badge.props['data-tone'], 'follow');
  assert.equal(badge.props.children, 'Đang theo dõi', 'the badge itself never claims a friendship');
  assert.match(h.html(), /Đang theo dõi/);
  assert.match(h.html(), /Chỉ xem bài Công khai/);
  assert.equal(h.nodes.some(node => node.props?.['data-tone'] === 'friend'), false, 'no friend badge is rendered');
  assert.equal(h.byAction('friend-request').props['data-value'], 'user-2');
  assert.equal(h.byAction('follow').props['aria-pressed'], true);
  assert.ok(h.nodes.some(node => node.props?.href === '/messages/user-2'), 'message link stays available for an unblocked user');
  assert.ok(h.byAction('block'), 'block is reachable from the profile');
});

test('AC1: the four friendship states render their own controls and hooks', async () => {
  const none = relationshipHarness();
  none.render();
  assert.match(none.html(), /Chưa kết nối/);
  await none.activate('friend-request');
  assert.deepEqual(none.calls.at(-1), ['requestFriend', 'user-2']);

  const sent = relationshipHarness({ friendshipStatuses: { 'user-2': { status: 'PENDING_SENT', friendshipId: 'friendship-9' } } });
  sent.render();
  assert.match(sent.html(), /Đã gửi lời mời/);
  await sent.activate('cancel-request');
  assert.deepEqual(sent.calls.at(-1), ['cancelFriendRequest', 'user-2']);

  const received = relationshipHarness({ friendshipStatuses: { 'user-2': { status: 'PENDING_RECEIVED', friendshipId: 'friendship-3' } } });
  received.render();
  assert.match(received.html(), /Đang chờ xác nhận/);
  await received.activate('accept');
  assert.deepEqual(received.calls.at(-1), ['acceptFriend', 'user-2']);
  await received.activate('decline');
  assert.deepEqual(received.calls.at(-1), ['declineFriend', 'user-2']);

  const friends = relationshipHarness({ friendshipStatuses: { 'user-2': { status: 'FRIENDS', friendshipId: 'friendship-2' } } });
  friends.render();
  assert.match(friends.html(), /Bạn bè/);
  assert.equal(friends.byAction('unfriend').props['data-value'], 'user-2');
  assert.equal(friends.byAction('friend-request'), undefined, 'a friend never sees an add-friend control');
});

test('AC3 / AT-37: blocking requires an explicit confirmation that prior history is preserved', async () => {
  const h = relationshipHarness();
  h.render();
  const dialog = h.nodes.find(node => node.type === 'dialog');
  assert.equal(dialog.props.open, false, 'the confirmation is closed until the user asks for it');
  assert.match(h.html(), /Lịch sử trước đó vẫn được giữ lại/i);

  await h.activate('block');
  assert.equal(h.calls.length, 0, 'opening the dialog does not block anyone');
  assert.equal(h.nodes.find(node => node.type === 'dialog').props.open, true);

  await h.activate('confirm-block');
  assert.deepEqual(h.calls, [['blockUser', 'user-2']]);
  assert.deepEqual(h.refreshes, ['user-2'], 'the profile is re-read because the relationship just changed');
  assert.equal(h.nodes.find(node => node.type === 'dialog').props.open, false, 'the dialog closes after the action');
});

test('AC3: unfriending also confirms before it revokes friend access', async () => {
  const h = relationshipHarness({ friendshipStatuses: { 'user-2': { status: 'FRIENDS', friendshipId: 'friendship-2' } } });
  h.render();
  await h.activate('unfriend');
  assert.equal(h.calls.length, 0);
  await h.activate('confirm-unfriend');
  assert.deepEqual(h.calls, [['removeFriend', 'user-2']]);
});

test('AC3: a blocked profile hides friend, follow and message and offers only unblock', async () => {
  const h = relationshipHarness({ blocked: ['user-2'], following: ['user-2'] });
  h.render();
  assert.match(h.html(), /Đã chặn/);
  for (const action of ['friend-request', 'follow', 'block', 'cancel-request', 'accept', 'unfriend']) {
    assert.equal(h.byAction(action), undefined, `${action} is unreachable while blocked`);
  }
  assert.equal(h.nodes.some(node => node.props?.href === '/messages/user-2'), false, 'a blocked user cannot be messaged from the profile');
  await h.activate('unblock');
  assert.deepEqual(h.calls, [['unblockUser', 'user-2']]);
});


test('AT-37: a rejection while the confirmation is open is announced inside the dialog', async () => {
  const h = relationshipHarness({ fail: { action: 'blockUser', status: 409, message: 'Cannot block this user' } });
  h.render();
  await h.activate('block');
  await h.activate('confirm-block');

  const dialog = h.nodes.find(node => node.type === 'dialog-content');
  assert.ok(dialog, 'the confirmation is still mounted after the rejection');
  const inside = h.children(dialog).filter(node => node.props?.className === 'relationship-error');
  assert.equal(inside.length, 1, 'the error is rendered inside the active dialog');
  assert.equal(inside[0].props.role, 'alert', 'the dialog error is announced');
  assert.match(h.text(inside[0]), /chặn/i, 'the copy names the cause instead of the raw Backend text');
  assert.doesNotMatch(h.text(inside[0]), /Cannot block/i);

  const outside = h.nodes.filter(node => node.props?.className === 'relationship-error');
  assert.equal(outside.length, 1, 'the page copy is not duplicated behind the overlay');
  assert.equal(h.nodes.find(node => node.type === 'dialog').props.open, true, 'the dialog stays open so the user can retry');
});

test('AT-37: a closed dialog renders its error on the page instead', async () => {
  const h = relationshipHarness({ fail: { action: 'toggleFollow', status: 409, message: 'Cannot follow; a block exists between these users' } });
  h.render();
  await h.activate('follow');
  const outside = h.nodes.filter(node => node.props?.className === 'relationship-error');
  assert.ok(outside.length, 'a page-level rejection lands on the page');
  assert.ok(outside.every(node => /theo dõi/i.test(h.text(node))), 'the follow context copy is used');
  assert.equal(h.nodes.find(node => node.type === 'dialog').props.open, false, 'no confirmation is open for a follow');
});

test('AC1 / AC2: fetched friendshipStatuses NONE overrides a stale friends entry', () => {
  const h = relationshipHarness({
    friends: ['user-2'],
    friendshipStatuses: { 'user-2': { status: 'NONE', friendshipId: null } },
  });
  h.render();
  const badge = h.nodes.find(node => node.props?.['data-tone']);
  assert.equal(badge.props['data-tone'], 'stranger');
  assert.equal(badge.props.children, 'Chưa kết nối', 'explicit NONE overrides stale cached friends');
  assert.doesNotMatch(h.html(), /Bạn bè/);
  assert.ok(h.byAction('friend-request'), 'add-friend control is rendered');
  assert.equal(h.text(h.byAction('friend-request')), 'Kết bạn');
  assert.equal(h.byAction('unfriend'), undefined, 'unfriend control is gone once status is NONE');
});

test('B-02: closing Unfriend confirmation preserves Unfriend title instead of flashing Block copy', async () => {
  const h = relationshipHarness({ friendshipStatuses: { 'user-2': { status: 'FRIENDS', friendshipId: 'friendship-2' } } });
  h.render();
  await h.activate('unfriend');
  assert.equal(h.nodes.find(node => node.type === 'dialog').props.open, true);
  assert.match(h.html(), /Hủy kết bạn/);

  // Close dialog without confirming
  h.nodes.find(node => node.type === 'dialog').props.onOpenChange(false);
  h.render();
  assert.equal(h.nodes.find(node => node.type === 'dialog').props.open, false);
  const titleNode = h.nodes.find(node => node.type === 'dialog-title');
  assert.match(h.text(titleNode), /Hủy kết bạn/, 'closing Unfriend must not flash Block title');
  assert.doesNotMatch(h.text(titleNode), /Chặn người dùng/);
});

test('SE214-273: list unfriend dialog names the person, locks double click, keeps the friend on failure and allows retry', async () => {
  const h = relationshipHarness({ fail: { action: 'removeFriend', status: 500 } });
  const person = { id: 'user-2', name: 'Bạn Kiểm Thử' };
  let closed = 0;
  const render = () => { h.render(); return h.exports.UnfriendConfirmDialog({ person, open: true, trigger: null, onClose: () => { closed++; } }); };
  const nodes = tree => { const out = []; const walk = n => Array.isArray(n) ? n.forEach(walk) : n && typeof n === 'object' && (out.push(n), walk(n.props?.children)); walk(tree); return out; };
  const confirm = tree => nodes(tree).find(n => n.props?.['data-action'] === 'confirm-unfriend');
  let tree = render();
  assert.match(JSON.stringify(nodes(tree).find(n => n.type === 'dialog-title').props.children), /Bạn Kiểm Thử/);
  const button = confirm(tree);
  button.props.onClick(); button.props.onClick();
  for (let i = 0; i < 12; i++) await Promise.resolve();
  assert.equal(h.calls.length, 1, 'a synchronous double click sends one request');
  tree = render();
  assert.equal(closed, 0, 'failure keeps the dialog open');
  assert.equal(nodes(tree).filter(n => n.props?.role === 'alert').length, 1, 'one error is shown');
  confirm(tree).props.onClick();
  for (let i = 0; i < 12; i++) await Promise.resolve();
  assert.equal(h.calls.length, 2, 'retry is allowed after a failure');
});
