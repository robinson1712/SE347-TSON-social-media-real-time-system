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
  let cursor = 0;
  const hooks = {
    useRef: initial => { const i = cursor++; return slots[i] ??= { current: initial }; },
    useState: initial => { const i = cursor++; if (!(i in slots)) slots[i] = initial; return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }]; },
    useCallback: callback => callback,
    useMemo: callback => callback(),
    useEffect: () => {},
  };
  return { hooks, reset: () => { cursor = 0; } };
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

test('the notification list renders an actorless place recommendation with a place icon and link', () => {
  const event = { type: 'PLACE_RECOMMENDATION', targetType: 'PLACE', targetId: 'quiet cafe' };
  const text = 'Quán mới hợp gu bạn: Cà phê Lặng · được khen yên tĩnh';
  const view = load('screens.tsx', {
    locale: 'vi', people: [], notifications: [{
      id: 'recommendation-1', type: event.type, name: 'Thông báo', text,
      href: notificationHref(event), unread: true, detail: '12:00',
    }],
  });
  view.render(exports => exports.NotificationsScreen());
  const row = view.find(node => node.props?.['data-notification']);
  assert.equal(row.props.href, '/places/quiet%20cafe');
  assert.ok(flatten(row).some(node => node.type === 'icon:MapPin'));
  assert.match(textOf(row), /Quán mới hợp gu bạn: Cà phê Lặng · được khen yên tĩnh/);
  assert.doesNotMatch(textOf(row), /Thông báo/);
});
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
  const { hooks, reset } = shim();
  const exports = {};
  const file = `../src/components/${component}`;
  runInNewContext(ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX }, fileName: component,
  }).outputText, {
    exports,
    FormData: class { constructor(entries) { this.entries = entries; } get(k) { return this.entries.get(k); } },
    require: makeRequire(hooks, social),
  });
  let tree = [];
  return {
    render(element) { reset(); tree = flatten(element(exports)); return tree; },
    get nodes() { return tree; },
    find(predicate) { return tree.find(predicate); },
    list(predicate) { return tree.filter(predicate); },
    alerts() { return tree.filter(node => node.props?.role === 'alert').map(textOf); },
    text() { return tree.map(textOf).join(' '); },
  };
}

const history = [{ id: 'message-1', text: 'Tin nhắn từ backend', own: false }];

function messageScreen({ blocked = [], sendMessage, messages = [], people }) {
  const drafts = {};
  const social = {
    people: people || [person('user-1', 'Thiên Sơn'), person('user-2', 'Bạn Kiểm Thử')],
    self: person('user-1', 'Thiên Sơn'),
    conversations: { 'user-2': { id: 'conversation-1', participantId: 'user-2', unread: 0, messages } },
    blocked, messageDrafts: drafts,
    setMessageDrafts: update => { Object.assign(drafts, typeof update === 'function' ? update(drafts) : update); },
    loadProfile: async () => {},
    openConversation: async () => {}, searchPeople: async () => {}, unblockUser: async () => {},
    sendMessage,
  };
  const view = load('screens.tsx', social);
  return { ...view, open: () => view.render(exports => exports.MessagesScreen({ name: 'user-2' })) };
}

const blockedPost = permissions => ({
  id: 'post-1', authorId: 'user-2', author: 'Bạn Kiểm Thử', text: 'Bài viết từ backend', theme: 'blue',
  time: '', likes: 2,
  comments: [{ id: 'comment-1', authorId: 'user-2', author: 'Bạn Kiểm Thử', text: 'Bình luận cũ', createdAt: '2026-11-23T08:00:00Z' }],
  audience: 'Public', permissions,
});

function postCard({ post, addComment, reactToPost, editPost, deletePost, reportPost, locale = 'vi', refreshPlaceSummary }) {
  const social = {
    people: [person('user-1', 'Thiên Sơn'), person('user-2', 'Bạn Kiểm Thử')], self: person('user-1', 'Thiên Sơn'),
    locale,
    saved: [], friends: ['user-2'], reactToPost, addComment, setPreview: () => {}, toggleSave: async () => {},
    setToast: () => {}, deletePost: deletePost || (async () => {}), sharePost: async () => ({}),
    editPost: editPost || (async () => {}),
    editComment: async () => {}, deleteComment: async () => {},
    reportPost: reportPost || (async () => {}),
    loadComments: async () => {}, upgradePostVisibility: async () => {},
    refreshPlaceSummary: refreshPlaceSummary || (async () => null),
  };
  const view = load('post-card.tsx', social);
  return { ...view, open: () => view.render(exports => exports.PostCard({ post })) };
}

test('AC3 / AT-37: a blocked conversation keeps every prior message and refuses new ones', async () => {
  const sent = [];
  const screen = messageScreen({ blocked: ['user-2'], messages: history, sendMessage: async (id, text) => { sent.push([id, text]); } });
  screen.open();
  assert.match(screen.text(), /Tin nhắn từ backend/, 'prior chat history stays readable');
  const input = screen.find(node => node.props?.name === 'message');
  const submit = screen.find(node => node.type === 'button' && node.props?.type === 'submit');
  assert.equal(input.props.disabled, true, 'the composer is disabled while blocked');
  assert.equal(submit.props.disabled, true, 'the send button is disabled while blocked');
  assert.match(screen.text(), /Bạn đã chặn/);
  assert.ok(screen.find(node => node.props?.['data-action'] === 'unblock'), 'unblock is offered inline');
  screen.find(node => node.props?.['data-form'] === 'message').props.onSubmit({ preventDefault() {} });
  await tick();
  assert.deepEqual(sent, [], 'no message is sent while blocked');
});

test('AC3 / AT-37: a remote-side block surfaces a clear message and never clears history', async () => {
  const screen = messageScreen({
    messages: history,
    sendMessage: async () => { throw Object.assign(new Error('Bạn không thể nhắn tin: đã bị chặn'), { status: 403 }); },
  });
  screen.open();
  screen.find(node => node.props?.name === 'message').props.onChange({ target: { value: 'Xin chào' } });
  screen.open();
  screen.find(node => node.props?.['data-form'] === 'message').props.onSubmit({ preventDefault() {} });
  await tick();
  screen.open();
  assert.ok(screen.alerts().some(text => /chặn/i.test(text)), `expected a block alert, got ${JSON.stringify(screen.alerts())}`);
  assert.match(screen.text(), /Tin nhắn từ backend/, 'existing messages survive the rejected send');
});

test('AC2: PostCard honours backend permissions for reactions and comments', async () => {
  const card = postCard({
    post: blockedPost({ canViewAuthor: true, canReact: false, canComment: false, canRate: false }),
    addComment: async () => {}, reactToPost: async () => {},
  });
  card.open();
  assert.equal(card.find(node => node.props?.['data-testid'] === 'post-react').props.disabled, true, 'reactions are disabled');
  const commentTrigger = card.find(node => node.props?.['data-testid'] === 'post-comment-trigger');
  assert.equal(Boolean(commentTrigger.props.disabled), false, 'comment trigger stays enabled so prior comments remain readable');

  commentTrigger.props.onClick();
  await tick();
  card.open();
  assert.match(card.text(), /Bình luận cũ/, 'prior comments remain visible when canComment is false');
  const notice = card.find(node => node.props?.role === 'status' && String(node.props?.className).includes('relationship-notice'));
  assert.ok(notice, 'read-only status banner is shown when canComment is false');
  assert.match(textOf(notice), /Không thể bình luận mới/);
  assert.equal(card.find(node => node.props?.className === 'comment-input-wrap'), undefined, 'comment form is not rendered when canComment is false');
  assert.equal(card.list(node => node.props?.className === 'comment-reply-btn' && textOf(node).includes('Reply')).length, 0, 'Reply buttons are hidden when canComment is false');
});

test('AC2 / AC3: own historical comment hides Edit while keeping Delete when canComment is false', async () => {
  const postWithOwnComment = {
    ...blockedPost({ canViewAuthor: true, canReact: false, canComment: false, canRate: false }),
    comments: [
      { id: 'comment-own', authorId: 'user-1', author: 'Thiên Sơn', text: 'Bình luận cũ của tôi', createdAt: '2026-11-23T08:00:00Z' },
    ],
  };
  const card = postCard({ post: postWithOwnComment, addComment: async () => {}, reactToPost: async () => {} });
  card.open();
  card.find(node => node.props?.['data-testid'] === 'post-comment-trigger').props.onClick();
  await tick();
  card.open();
  assert.match(card.text(), /Bình luận cũ của tôi/, 'own historical comment stays readable');
  assert.equal(card.find(node => node.props?.['data-action'] === 'edit-comment'), undefined, 'Edit button is hidden when canComment is false');
  assert.ok(card.find(node => node.props?.['data-action'] === 'delete-comment'), 'Delete button remains available for own historical comment');
});

test('AC3: PUBLIC post at a PERMANENTLY_CLOSED place shows prior comments read-only without input or Reply', async () => {
  const closedPlacePost = {
    ...blockedPost({ canViewAuthor: true, canReact: false, canComment: false, canRate: false }),
    id: 'post-closed-place',
    postType: 'SHARE',
    placeId: 'place-closed-1',
    audience: 'Public',
    comments: [{ id: 'c-old', authorId: 'user-2', author: 'Bạn Kiểm Thử', text: 'Bình luận trước khi đóng cửa', createdAt: '2026-11-23T08:00:00Z' }],
  };
  const card = postCard({ post: closedPlacePost, addComment: async () => {}, reactToPost: async () => {} });
  card.open();
  const trigger = card.find(node => node.props?.['data-testid'] === 'post-comment-trigger');
  assert.equal(Boolean(trigger.props.disabled), false);
  trigger.props.onClick();
  await tick();
  card.open();
  assert.match(card.text(), /Bình luận trước khi đóng cửa/);
  const notice = card.find(node => node.props?.role === 'status' && String(node.props?.className).includes('relationship-notice'));
  assert.ok(notice, 'read-only banner is shown for locked closed-place post');
  assert.equal(card.find(node => node.props?.className === 'comment-input-wrap'), undefined);
  assert.equal(card.list(node => node.props?.className === 'comment-reply-btn' && textOf(node).includes('Reply')).length, 0);
});

test('PostCard scopes interact permission copy away from edit, delete, and report', async () => {
  const ownPost = { ...blockedPost({ canViewAuthor: true, canReact: true, canComment: true, canRate: true }), authorId: 'user-1', author: 'Thiên Sơn', own: true };
  const forbidden = () => Object.assign(new Error('Không có quyền thực hiện thao tác này'), { status: 403 });

  const editCard = postCard({ post: ownPost, addComment: async () => {}, reactToPost: async () => {}, editPost: async () => { throw forbidden(); } });
  editCard.open();
  editCard.list(node => node.type === 'dropdown-item').find(node => node.props?.['data-menu-action'] === 'edit').props.onSelect();
  editCard.open();
  editCard.list(node => node.type === 'form').at(-1).props.onSubmit({ preventDefault() {} });
  await tick();
  editCard.open();
  assert.ok(editCard.alerts().length > 0);
  assert.equal(editCard.alerts().some(text => /bình luận hoặc bày tỏ cảm xúc/i.test(text)), false, 'edit 403 must not emit interact copy');

  const deleteCard = postCard({ post: ownPost, addComment: async () => {}, reactToPost: async () => {}, deletePost: async () => { throw forbidden(); } });
  deleteCard.open();
  deleteCard.list(node => node.type === 'dropdown-item').find(node => node.props?.['data-menu-action'] === 'delete').props.onSelect();
  deleteCard.open();
  deleteCard.find(node => node.props?.['data-testid'] === 'delete-post-confirm').props.onClick();
  await tick();
  deleteCard.open();
  assert.ok(deleteCard.alerts().length > 0);
  assert.equal(deleteCard.alerts().some(text => /bình luận hoặc bày tỏ cảm xúc/i.test(text)), false, 'delete 403 must not emit interact copy');

  // Own posts must not offer a self-report menu item (#229/#231).
  assert.equal(
    editCard.list(node => node.type === 'dropdown-item').find(node => node.props?.['data-menu-action'] === 'report'),
    undefined,
    'own post hides report menu item',
  );

  const otherPost = { ...blockedPost({ canViewAuthor: true, canReact: true, canComment: true, canRate: true }), authorId: 'user-2', author: 'Minh Anh', own: false };
  const reportCard = postCard({ post: otherPost, addComment: async () => {}, reactToPost: async () => {}, reportPost: async () => { throw forbidden(); } });
  reportCard.open();
  reportCard.list(node => node.type === 'dropdown-item').find(node => node.props?.['data-menu-action'] === 'report').props.onSelect();
  reportCard.open();
  reportCard.list(node => node.type === 'form').at(-1).props.onSubmit({
    preventDefault() {},
    currentTarget: new Map([['reason', 'SPAM'], ['details', '']]),
  });
  await tick();
  reportCard.open();
  assert.ok(reportCard.alerts().length > 0);
  assert.equal(reportCard.alerts().some(text => /bình luận hoặc bày tỏ cảm xúc/i.test(text)), false, 'report 403 must not emit interact copy');
});

test('AC3 / AT-37: a blocked comment rejection is translated and keeps existing comments', async () => {
  const card = postCard({
    post: blockedPost({ canViewAuthor: true, canReact: true, canComment: true, canRate: true }),
    addComment: async () => { throw Object.assign(new Error('Blocked'), { status: 403 }); },
    reactToPost: async () => {},
  });
  card.open();
  card.find(node => node.props?.['data-testid'] === 'post-comment-trigger').props.onClick();
  await tick(); // the dialog's comment load has to settle before another action may start
  card.open();
  card.find(node => node.props?.className === 'comment-input').props.onChange({ target: { value: 'Bình luận mới' } });
  card.open();
  card.find(node => node.props?.className === 'comment-input-wrap').props.onSubmit({ preventDefault() {} });
  await tick();
  card.open();
  assert.ok(card.alerts().some(text => /chặn/i.test(text)), `expected a block alert, got ${JSON.stringify(card.alerts())}`);
  assert.match(card.text(), /Bình luận cũ/, 'existing comments are preserved');
});


test('AC2: a denied reaction capability cannot be reached through the hover or focus picker', async () => {
  const reactions = [];
  const card = postCard({
    post: blockedPost({ canViewAuthor: true, canReact: false, canComment: true, canRate: false }),
    addComment: async () => {}, reactToPost: async (...args) => { reactions.push(args); },
  });
  card.open();
  const control = card.find(node => node.props?.className?.startsWith('post-reaction-control'));
  control.props.onPointerEnter({ pointerType: 'mouse' });
  card.open();
  assert.equal(card.find(node => String(node.props?.className).includes('post-reaction-picker')), undefined,
    'hovering must not open a picker the Backend denied');
  assert.equal(card.list(node => node.props?.className === 'reaction-option').length, 0, 'no reaction option is rendered');

  card.find(node => node.props?.className?.startsWith('post-reaction-control'))
    .props.onFocus({ currentTarget: { contains: () => false }, relatedTarget: null });
  card.open();
  assert.equal(card.find(node => String(node.props?.className).includes('post-reaction-picker')), undefined,
    'focusing must not open the picker either');

  card.find(node => node.props?.['data-testid'] === 'post-react').props.onClick({ nativeEvent: { pointerType: 'touch' } });
  card.find(node => node.props?.['data-testid'] === 'post-react').props.onClick({ nativeEvent: { pointerType: 'mouse' } });
  await tick();
  card.open();
  assert.deepEqual(reactions, [], 'reactToPost is never called when canReact is false');
});

test('AC2 control: an allowed reaction still opens the picker and reacts', async () => {
  const reactions = [];
  const card = postCard({
    post: blockedPost({ canViewAuthor: true, canReact: true, canComment: true, canRate: true }),
    addComment: async () => {}, reactToPost: async (...args) => { reactions.push(args); },
  });
  card.open();
  card.find(node => node.props?.className?.startsWith('post-reaction-control')).props.onPointerEnter({ pointerType: 'mouse' });
  card.open();
  assert.ok(card.find(node => String(node.props?.className).includes('post-reaction-picker')), 'the picker still opens when allowed');
  card.find(node => node.props?.className === 'reaction-option').props.onClick();
  await tick();
  assert.deepEqual(reactions, [['post-1', 'like']]);
});

test('AT-37: a blocked user is never offered in the New Message picker', () => {
  const people = [person('user-1', 'Thiên Sơn'), person('user-2', 'Bạn Kiểm Thử'), person('user-3', 'Người gửi lời mời')];
  const screen = messageScreen({ blocked: ['user-2'], people, sendMessage: async () => {} });
  screen.open();
  screen.find(node => node.props?.['data-action'] === 'new-chat').props.onClick({ currentTarget: {} });
  screen.open();
  const choices = screen.list(node => node.props?.className === 'person-choice').map(textOf);
  assert.deepEqual(choices, ['Người gửi lời mời'], 'only unblocked people can start a new conversation');
  assert.match(screen.text(), /Bạn Kiểm Thử/, 'the existing conversation with the blocked user stays listed');
});


function friendsScreen(social) {
  const view = load('screens.tsx', {
    people: [person('user-1', 'Thiên Sơn'), person('user-2', 'Bạn Kiểm Thử'), person('user-3', 'Người gửi lời mời')],
    self: person('user-1', 'Thiên Sơn'),
    friends: [], requests: [], following: [], blocked: [], saved: [], friendshipStatuses: {},
    conversations: {}, messageDrafts: {}, notifications: [],
    searchPeople: async () => {}, ...social,
  });
  return { ...view, open: filter => view.render(exports => exports.FriendsScreen({ filter })) };
}

test('AT-37: a blocked friend request on /friends renders Vietnamese copy, never the raw Backend text', async () => {
  const card = friendsScreen({
    requestFriend: async () => { throw Object.assign(new Error('Cannot send a friend request; a block exists between these users'), { status: 409 }); },
    toggleFollow: async () => { throw Object.assign(new Error('Cannot follow; a block exists between these users'), { status: 409 }); },
  });
  card.open('suggestions');
  card.find(node => node.props?.['data-action'] === 'friend-request').props.onClick();
  await tick();
  card.open('suggestions');
  const alerts = card.alerts();
  assert.equal(alerts.length, 1, `expected one alert, got ${JSON.stringify(alerts)}`);
  assert.match(alerts[0], /chặn/i, 'the friend rejection names the block');
  assert.doesNotMatch(alerts[0], /block exists/i, 'raw Backend English never reaches the row');

  card.find(node => node.props?.['data-action'] === 'follow').props.onClick();
  await tick();
  card.open('suggestions');
  assert.match(card.alerts()[0], /theo dõi/i, 'a follow rejection uses the follow context copy');
  assert.doesNotMatch(card.alerts()[0], /block exists/i);
});

test('SE214-51: 409 PLACE_CLOSED on comment renders localized VI/EN copy and keeps historical comments', async () => {
  for (const [locale, pattern] of [['vi', /đóng cửa/i], ['en', /place is closed/i]]) {
    const refreshed = [];
    const card = postCard({
      locale,
      post: { ...blockedPost({ canViewAuthor: true, canReact: true, canComment: true, canRate: true }), placeId: 'place-closed' },
      addComment: async () => { throw new ApiError('Place is closed for interactions', 409, 'PLACE_CLOSED'); },
      reactToPost: async () => {},
      refreshPlaceSummary: async id => { refreshed.push(id); return null; },
    });
    card.open();
    card.find(node => node.props?.['data-testid'] === 'post-comment-trigger').props.onClick();
    await tick();
    card.open();
    card.find(node => node.props?.className === 'comment-input').props.onChange({ target: { value: 'Bình luận mới' } });
    card.open();
    card.find(node => node.props?.className === 'comment-input-wrap').props.onSubmit({ preventDefault() {} });
    await tick();
    card.open();
    assert.ok(card.alerts().some(text => pattern.test(text)), `expected localized ${locale} PLACE_CLOSED alert, got ${JSON.stringify(card.alerts())}`);
    assert.equal(card.alerts().some(text => text === 'Place is closed for interactions'), false, 'raw backend English must not leak');
    assert.match(card.text(), /Bình luận cũ/, 'historical comments stay visible');
    assert.deepEqual(refreshed, ['place-closed']);
  }
});

test('the notification list still renders an old outing notification, without a dead link', () => {
  const event = { type: 'OUTING', targetType: 'OUTING', targetId: 'group 1' };
  const view = load('screens.tsx', {
    locale: 'vi', people: [], notifications: [{
      id: 'outing-1', type: event.type, name: 'Thông báo', text: 'Bạn được mời chọn quán',
      href: notificationHref(event), unread: true, detail: '12:00',
    }],
  });
  view.render(exports => exports.NotificationsScreen());
  const row = view.find(node => node.props?.['data-notification']);
  assert.equal(row.props.href, '/notifications');
  assert.match(textOf(row), /Bạn được mời chọn quán/);
});
