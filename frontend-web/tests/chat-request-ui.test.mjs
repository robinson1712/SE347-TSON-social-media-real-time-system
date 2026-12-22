import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';
import * as chatRequestContract from '../src/lib/chat-request-contract.ts';
import * as fanpageContract from '../src/lib/fanpage-contract.ts';
import * as relationshipContract from '../src/lib/social-relationship-contract.ts';
import * as i18n from '../src/lib/i18n.ts';
import * as adapters from '../src/lib/adapters.ts';
import * as routeLib from '../src/lib/route.ts';
import { ApiError } from '../src/lib/api-client.ts';

function shim() {
  const slots = [];
  const effects = [];
  const prevDeps = [];
  let cursor = 0;
  let effectCursor = 0;
  const hooks = {
    useRef: initial => { const i = cursor++; return slots[i] ??= { current: initial }; },
    useState: initial => {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }];
    },
    useCallback: callback => callback,
    useMemo: callback => callback(),
    useEffect: (cb, deps) => {
      const i = effectCursor++;
      const prev = prevDeps[i];
      const changed = !prev || !deps || prev.length !== deps.length || deps.some((d, idx) => !Object.is(d, prev[idx]));
      if (changed) {
        prevDeps[i] = deps ? [...deps] : undefined;
        effects.push(cb);
      }
    },
  };
  return {
    hooks,
    reset: () => { cursor = 0; effectCursor = 0; },
    flushEffects: () => {
      while (effects.length) {
        const fn = effects.shift();
        fn?.();
      }
    },
  };
}

const flatten = tree =>
  Array.isArray(tree)
    ? tree.flatMap(flatten)
    : tree && typeof tree === 'object'
      ? typeof tree.type === 'function'
        ? flatten(tree.type(tree.props))
        : [tree, ...flatten(tree.props?.children)]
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

const jsx = (type, props, key) => ({ type, props, key });
const iconsStub = new Proxy({}, { get: (_t, icon) => `icon:${String(icon)}` });

function loadComponent(relativePath) {
  const { hooks, reset } = shim();
  const exports = {};
  runInNewContext(
    ts.transpileModule(readFileSync(new URL(relativePath, import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText,
    {
      exports,
      process: { env: {} },
      require: name => {
        if (name === 'react') return hooks;
        if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'fragment' };
        if (name.includes('chat-request-contract')) return chatRequestContract;
        if (name.includes('lib/i18n')) return i18n;
        if (name.includes('ui/button')) return { Button: 'button' };
        if (name.includes('ui/textarea')) return { Textarea: 'textarea' };
        if (name.includes('ui/input')) return { Input: 'input' };
        if (name.includes('lucide-react')) return iconsStub;
        return {};
      },
    },
  );
  return {
    render(fn) {
      reset();
      const tree = fn(exports);
      return { tree, nodes: flatten(tree), text: textOf(tree) };
    },
  };
}

const sampleIncoming = {
  id: 'cr-in-1',
  senderId: 'user-4',
  fanpageId: null,
  recipientId: 'user-1',
  note: 'Mình muốn hỏi quán',
  status: 'PENDING',
  conversationId: null,
  createdAt: '2026-11-28T01:00:00Z',
  respondedAt: null,
};

test('ChatRequestGate never renders [data-form="message"] in any non-active state', () => {
  const gate = loadComponent('../src/components/chat-request-gate.tsx');
  const states = [
    { kind: 'request_required', lastRejected: null, hasHistory: false },
    { kind: 'outgoing_request', request: { ...sampleIncoming, id: 'cr-out-1', senderId: 'user-1', recipientId: 'user-4' } },
    { kind: 'incoming_request', request: sampleIncoming },
    { kind: 'fanpage_revoked' },
  ];

  for (const state of states) {
    const view = gate.render(exp =>
      exp.ChatRequestGate({
        state,
        targetName: 'Người lạ',
        locale: 'vi',
        onSendRequest: async () => {},
        onAccept: async () => {},
        onReject: async () => {},
      }),
    );
    assert.equal(view.nodes.some(n => n.props?.['data-form'] === 'message'), false, `no composer for ${state.kind}`);
  }
});

test('ChatRequestGate validates note <= 500 client-side, submits trimmed note, and renders incoming Accept/Reject', async () => {
  const sentNotes = [];
  const acceptedIds = [];
  const rejectedIds = [];
  const gate = loadComponent('../src/components/chat-request-gate.tsx');
  const renderReq = (pending = false) =>
    gate.render(exp =>
      exp.ChatRequestGate({
        state: { kind: 'request_required', lastRejected: null, hasHistory: false },
        targetName: 'Người lạ',
        locale: 'vi',
        pending,
        onSendRequest: async note => { sentNotes.push(note); },
        onAccept: async () => {},
        onReject: async () => {},
      }),
    );

  let view = renderReq();
  const textarea = view.nodes.find(n => n.type === 'textarea' && n.props?.id === 'chat-request-note');
  assert.ok(textarea, 'textarea with explicit id exists');
  assert.ok(view.nodes.some(n => n.type === 'label' && n.props?.htmlFor === 'chat-request-note'), 'explicit label association');

  // > 500 chars fails client-side validation
  textarea.props.onChange({ target: { value: 'x'.repeat(501) } });
  view = renderReq();
  view.nodes.find(n => n.type === 'form').props.onSubmit({ preventDefault() {} });
  view = renderReq();
  assert.deepEqual(sentNotes, [], 'must not invoke onSendRequest when note > 500');
  assert.ok(view.nodes.some(n => n.props?.role === 'alert'), 'renders validation alert');

  // Valid trimmed note submits
  view.nodes.find(n => n.type === 'textarea').props.onChange({ target: { value: '  Xin chào  ' } });
  view = renderReq();
  await view.nodes.find(n => n.type === 'form').props.onSubmit({ preventDefault() {} });
  assert.deepEqual(sentNotes, ['Xin chào']);

  // Incoming request Accept/Reject
  const incomingGate = loadComponent('../src/components/chat-request-gate.tsx');
  const inView = incomingGate.render(exp =>
    exp.ChatRequestGate({
      state: { kind: 'incoming_request', request: sampleIncoming },
      targetName: 'Người lạ',
      locale: 'vi',
      onSendRequest: async () => {},
      onAccept: async r => { acceptedIds.push(r.id); },
      onReject: async r => { rejectedIds.push(r.id); },
    }),
  );
  inView.nodes.find(n => n.props?.['data-action'] === 'accept-chat-request').props.onClick();
  inView.nodes.find(n => n.props?.['data-action'] === 'reject-chat-request').props.onClick();
  assert.deepEqual(acceptedIds, ['cr-in-1']);
  assert.deepEqual(rejectedIds, ['cr-in-1']);
});

test('ChatRequestInbox hides senderId whenever fanpageId != null and displays Fanpage name + Official badge', () => {
  const inbox = loadComponent('../src/components/chat-request-inbox.tsx');
  const fanpageReqWithSecret = {
    id: 'cr-fp-1',
    senderId: 'secret-manager-id',
    fanpageId: 'fp-1',
    recipientId: 'user-4',
    note: 'Chào bạn từ Fanpage',
    status: 'PENDING',
    conversationId: null,
    createdAt: '2026-11-28T01:00:00Z',
    respondedAt: null,
  };
  const fanpageProfiles = {
    'fp-1': {
      id: 'fp-1',
      name: 'Sài Gòn Roastery',
      verified: true,
      officialPlaceId: 'pl-1',
      ownerId: 'secret-manager-id',
      followerCount: 10,
      category: 'cafe',
      description: null,
      avatarUrl: null,
      coverUrl: null,
      verifiedAt: null,
      createdAt: null,
    },
  };
  const view = inbox.render(exp =>
    exp.ChatRequestInbox({
      mode: 'personal',
      incoming: [fanpageReqWithSecret],
      outgoing: [],
      people: [{ id: 'secret-manager-id', name: 'Secret Manager Name', avatar: '', bio: '', location: '' }],
      fanpageProfiles,
      locale: 'vi',
      onAccept: () => {},
      onReject: () => {},
      onOpenConversation: () => {},
    }),
  );
  const serialized = JSON.stringify(view.tree);
  assert.equal(serialized.includes('secret-manager-id'), false, 'must NEVER render senderId when fanpageId != null');
  assert.equal(serialized.includes('Secret Manager Name'), false, 'must NEVER leak manager personal name');
  assert.match(view.text, /Sài Gòn Roastery/);
  assert.match(view.text, /Official Verified/);
});

test('ChatRequestInbox personal mode filters out fanpageId != null from Outgoing, locks pending buttons, and shows terminal statuses', () => {
  const inbox = loadComponent('../src/components/chat-request-inbox.tsx');
  const personalOut = { ...sampleIncoming, id: 'cr-p-out', senderId: 'user-1', recipientId: 'user-4', fanpageId: null };
  const fanpageOut = { ...sampleIncoming, id: 'cr-fp-out', senderId: 'user-1', recipientId: 'user-4', fanpageId: 'fp-1', note: 'FP leaked note' };
  const decidedAccepted = { ...sampleIncoming, id: 'cr-dec-acc', status: 'ACCEPTED', conversationId: 'dm:user-1:user-4' };
  const decidedRejected = { ...sampleIncoming, id: 'cr-dec-rej', senderId: 'user-5', status: 'REJECTED' };

  const renderInbox = (props = {}) =>
    inbox.render(exp =>
      exp.ChatRequestInbox({
        mode: 'personal',
        incoming: [sampleIncoming],
        outgoing: [personalOut, fanpageOut],
        sessionDecided: [decidedAccepted, decidedRejected],
        people: [
          { id: 'user-4', name: 'Khách B', avatar: '', bio: '', location: '' },
          { id: 'user-5', name: 'Khách C', avatar: '', bio: '', location: '' },
        ],
        fanpageProfiles: {},
        locale: 'vi',
        pendingId: 'cr-in-1',
        onAccept: () => {},
        onReject: () => {},
        onOpenConversation: () => {},
        ...props,
      }),
    );

  // Incoming tab: pending button lock + terminal statuses
  let view = renderInbox();
  const acceptBtn = view.nodes.find(n => n.props?.['data-action'] === 'accept-chat-request');
  const rejectBtn = view.nodes.find(n => n.props?.['data-action'] === 'reject-chat-request');
  assert.equal(acceptBtn?.props?.disabled, true);
  assert.equal(rejectBtn?.props?.disabled, true);
  assert.ok(view.nodes.some(n => n.props?.['data-request-status'] === 'ACCEPTED'));
  assert.ok(view.nodes.some(n => n.props?.['data-action'] === 'open-accepted-conversation'));
  assert.ok(view.nodes.some(n => n.props?.['data-request-status'] === 'REJECTED'));

  // Switch to Outgoing tab -> fanpageOut MUST be excluded
  view.nodes.find(n => n.props?.['data-subtab'] === 'outgoing').props.onClick();
  view = renderInbox();
  assert.equal(view.nodes.some(n => n.props?.['data-request-id'] === 'cr-p-out'), true);
  assert.equal(view.nodes.some(n => n.props?.['data-request-id'] === 'cr-fp-out'), false, 'personal outgoing strictly ignores fanpageId != null');
});

function loadMessagesScreen({ social, managedPages = [], resolveManagedImmediately = true, routerPush = () => {} } = {}) {
  const { hooks, reset, flushEffects } = shim();
  let releaseManaged;
  const managedPromise = resolveManagedImmediately
    ? Promise.resolve(managedPages)
    : new Promise(resolve => { releaseManaged = resolve; });

  const makeReq = () => name => {
    if (name === 'react') return hooks;
    if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'fragment' };
    if (name.includes('next/link')) return { default: 'link' };
    if (name.includes('next/navigation')) return { useRouter: () => ({ push: routerPush }) };
    if (name.includes('motion/react')) return { motion: new Proxy({}, { get: () => 'motion' }), AnimatePresence: 'animate-presence', useAnimationControls: () => ({ start: async () => {} }) };
    if (name.includes('ui/button')) return { Button: 'button' };
    if (name.includes('ui/input')) return { Input: 'input' };
    if (name.includes('ui/textarea')) return { Textarea: 'textarea' };
    if (name.includes('ui/dialog')) return { Dialog: 'dialog', DialogContent: 'dialog-content', DialogHeader: 'dialog-header', DialogTitle: 'dialog-title', DialogDescription: 'dialog-description' };
    if (name.includes('ui/popover')) return { Popover: 'popover', PopoverContent: 'popover-content', PopoverTrigger: 'popover-trigger' };
    if (name.includes('ui/dropdown-menu')) return { DropdownMenu: 'dropdown', DropdownMenuTrigger: 'dropdown-trigger', DropdownMenuContent: 'dropdown-content', DropdownMenuItem: 'dropdown-item' };
    if (name.includes('social-provider')) return { useSocial: () => social };
    if (name.includes('social-relationship-contract')) return relationshipContract;
    if (name.includes('chat-request-contract')) return chatRequestContract;
    if (name.includes('chat-request-api')) return { listManagedOfficialFanpages: () => managedPromise };
    if (name.includes('fanpage-contract')) return fanpageContract;
    if (name.includes('lib/adapters')) return adapters;
    if (name.includes('lib/i18n')) return i18n;
    if (name.includes('lib/route')) return routeLib;
    if (name.includes('api-client')) return { ApiError };
    if (name.includes('lucide-react')) return iconsStub;
    if (name.includes('chat-request-inbox') || name.includes('chat-request-gate')) {
      const target = name.includes('chat-request-inbox') ? '../src/components/chat-request-inbox.tsx' : '../src/components/chat-request-gate.tsx';
      const modExports = {};
      runInNewContext(
        ts.transpileModule(readFileSync(new URL(target, import.meta.url), 'utf8'), {
          compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
        }).outputText,
        { exports: modExports, process: { env: {} }, require: makeReq() },
      );
      return modExports;
    }
    return {};
  };

  const exports = {};
  runInNewContext(
    ts.transpileModule(readFileSync(new URL('../src/components/screens.tsx', import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText,
    { exports, process: { env: {} }, require: makeReq() },
  );

  return {
    render(props) {
      reset();
      const tree = exports.MessagesScreen(props);
      return { tree, nodes: flatten(tree), text: textOf(tree) };
    },
    flushEffects,
    resolveManaged: pages => releaseManaged?.(pages),
  };
}

test('messages/[[...name]]/page.tsx reads searchParams and forwards initialTab and initialFanpageId', async () => {
  const exports = {};
  runInNewContext(
    ts.transpileModule(readFileSync(new URL('../src/app/messages/[[...name]]/page.tsx', import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText,
    {
      exports,
      process: { env: {} },
      require: name => {
        if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'fragment' };
        if (name.endsWith('.css')) return {};
        if (name.includes('lib/route')) return routeLib;
        if (name.includes('components/screens')) return { MessagesScreen: 'MessagesScreen' };
        return {};
      },
    },
  );
  const el = await exports.default({
    params: Promise.resolve({ name: ['dm-page%3Afp-1%3Au-4'] }),
    searchParams: Promise.resolve({ tab: 'requests', fanpage: 'fp-1' }),
  });
  assert.equal(el.props.name, 'dm-page:fp-1:u-4');
  assert.equal(el.props.initialTab, 'requests');
  assert.equal(el.props.initialFanpageId, 'fp-1');
});

test('MessagesScreen renders ChatRequestGate with zero [data-form="message"] for stranger and syncs initialTab/initialFanpageId props in-place', async () => {
  const drafts = { 'user-4': 'Draft kept' };
  const loadedFanpages = [];
  const social = {
    people: [
      { id: 'user-1', name: 'Thiên Sơn', avatar: '', bio: '', location: '' },
      { id: 'user-4', name: 'Người Lạ', avatar: '', bio: '', location: '' },
    ],
    self: { id: 'user-1', name: 'Thiên Sơn', avatar: '', bio: '', location: '' },
    friends: [],
    conversations: {},
    blocked: [],
    messageDrafts: drafts,
    setMessageDrafts: u => Object.assign(drafts, typeof u === 'function' ? u(drafts) : u),
    loadProfile: async () => {},
    openConversation: async () => {},
    searchPeople: async () => {},
    unblockUser: async () => {},
    sendMessage: async () => {},
    loadFanpageInbox: async fpId => { loadedFanpages.push(fpId); },
    ensureFanpageProfile: async () => null,
    incomingChatRequests: [],
    outgoingChatRequests: [],
    fanpageOutgoingChatRequests: {},
    threadLocks: {},
    fanpageProfiles: {},
    fanpageConversations: {},
    chatConnectionState: 'connected',
  };

  const screen = loadMessagesScreen({
    social,
    managedPages: [{ id: 'fp-1', name: 'Sài Gòn Roastery', verified: true, officialPlaceId: 'pl-1', ownerId: 'user-1', followerCount: 5 }],
  });

  // 1. Stranger on /messages/user-4 -> ChatRequestGate rendered, zero [data-form="message"]
  const strangerView = screen.render({ name: 'user-4', initialTab: 'chats', initialFanpageId: '' });
  screen.flushEffects();
  assert.ok(strangerView.nodes.some(n => n.props?.['data-testid'] === 'chat-request-gate'));
  assert.equal(strangerView.nodes.some(n => n.props?.['data-form'] === 'message'), false);

  // 2. Re-render in-place with updated initialTab="requests" & initialFanpageId="fp-1" (Review Focus #3)
  let view = screen.render({ name: '', initialTab: 'requests', initialFanpageId: 'fp-1' });
  screen.flushEffects();
  await new Promise(r => setTimeout(r, 10));
  view = screen.render({ name: '', initialTab: 'requests', initialFanpageId: 'fp-1' });
  screen.flushEffects();
  await new Promise(r => setTimeout(r, 10));
  assert.equal(view.nodes.find(n => n.props?.['data-tab'] === 'requests')?.props?.['aria-selected'], true);
  assert.ok(view.nodes.some(n => n.props?.['data-testid'] === 'chat-request-inbox'));
  assert.ok(loadedFanpages.includes('fp-1'));
  assert.equal(drafts['user-4'], 'Draft kept');
});

test('MessagesScreen handles dm-page: customer vs loading/revoked manager without loadProfile(dm-page:...) and without personal leak', async () => {
  const loadProfileCalls = [];
  const drafts = { 'dm-page:fp-1:u-4': 'Tin nhắn chưa gửi' };
  const fpProfile = { id: 'fp-1', name: 'Sài Gòn Roastery', verified: true, officialPlaceId: 'pl-1', ownerId: 'u-mgr', followerCount: 10, category: 'cafe', description: null, avatarUrl: null, coverUrl: null, verifiedAt: null, createdAt: null };
  const customerConv = {
    id: 'dm-page:fp-1:u-4',
    participantId: 'u-4',
    fanpageId: 'fp-1',
    unread: 0,
    messages: [
      { id: 'm1', conversationId: 'dm-page:fp-1:u-4', senderId: 'fp-1', text: 'Chào bạn!', own: false },
      { id: 'm2', conversationId: 'dm-page:fp-1:u-4', senderId: 'u-4', text: 'Chào shop!', own: true },
    ],
  };

  // Case A: Customer view (self.id === 'u-4')
  const customerSocial = {
    people: [
      { id: 'u-4', name: 'Khách Hàng B', avatar: '', bio: '', location: '' },
      { id: 'u-mgr', name: 'Quản Lý Bí Mật', avatar: '', bio: '', location: '' },
    ],
    self: { id: 'u-4', name: 'Khách Hàng B', avatar: '', bio: '', location: '' },
    friends: [],
    conversations: { 'dm-page:fp-1:u-4': customerConv },
    blocked: [],
    messageDrafts: drafts,
    setMessageDrafts: u => Object.assign(drafts, typeof u === 'function' ? u(drafts) : u),
    loadProfile: async id => { loadProfileCalls.push(id); },
    openConversation: async () => {},
    searchPeople: async () => {},
    unblockUser: async () => {},
    sendMessage: async () => {},
    ensureFanpageProfile: async () => fpProfile,
    fanpageProfiles: { 'fp-1': fpProfile },
    fanpageConversations: {},
    threadLocks: {},
    chatConnectionState: 'connected',
  };

  const custScreen = loadMessagesScreen({ social: customerSocial, managedPages: [] });
  const custView = custScreen.render({ name: 'dm-page:fp-1:u-4' });
  custScreen.flushEffects();
  await new Promise(r => setTimeout(r, 10));
  assert.equal(loadProfileCalls.includes('dm-page:fp-1:u-4'), false, 'never call loadProfile on dm-page:');
  assert.ok(custView.nodes.some(n => String(n.props?.className ?? '').includes('messenger') && String(n.props?.className ?? '').includes('chat-open')));
  assert.ok(custView.nodes.some(n => n.props?.['data-form'] === 'message'), 'customer gets active composer');
  assert.match(custView.text, /Sài Gòn Roastery/);
  assert.equal(JSON.stringify(custView.tree).includes('Quản Lý Bí Mật'), false, 'never leak manager name to customer');

  // Case B: Manager loading managed pages does NOT flash fanpage_revoked; locked manager gets revoked gate and keeps draft
  const mgrSocial = {
    ...customerSocial,
    self: { id: 'u-mgr', name: 'Quản Lý Bí Mật', avatar: '', bio: '', location: '' },
    conversations: {},
    fanpageConversations: {
      'fp-1': {
        'dm-page:fp-1:u-4': {
          ...customerConv,
          messages: [{ id: 'm1', conversationId: 'dm-page:fp-1:u-4', senderId: 'fp-1', text: 'Chào bạn!', own: true }],
        },
      },
    },
    threadLocks: {},
  };
  const mgrScreen = loadMessagesScreen({ social: mgrSocial, resolveManagedImmediately: false });
  let mgrView = mgrScreen.render({ name: 'dm-page:fp-1:u-4', initialFanpageId: 'fp-1' });
  assert.ok(mgrView.nodes.some(n => n.props?.['data-form'] === 'message'), 'loading manager pages must not flash revoked');
  assert.ok(mgrView.nodes.some(n => n.props?.className?.includes('chat-back') && n.props?.href === '/messages?fanpage=fp-1'));
  assert.ok(mgrView.nodes.some(n => String(n.props?.className ?? '').includes('conversation') && n.props?.href === '/messages/dm-page%3Afp-1%3Au-4?fanpage=fp-1'));

  // Now lock thread -> renders revoked gate without [data-form="message"] and preserves draft
  mgrSocial.threadLocks['dm-page:fp-1:u-4'] = 'FANPAGE_CHAT_NOT_ALLOWED';
  mgrView = mgrScreen.render({ name: 'dm-page:fp-1:u-4', initialFanpageId: 'fp-1' });
  assert.equal(mgrView.nodes.some(n => n.props?.['data-form'] === 'message'), false);
  assert.equal(mgrView.nodes.find(n => n.props?.['data-testid'] === 'chat-request-gate')?.props?.['data-gate-kind'], 'fanpage_revoked');
  assert.equal(drafts['dm-page:fp-1:u-4'], 'Tin nhắn chưa gửi');
});

test('MessagesScreen shows offline reconnect button and preserves draft + renders alert when sendMessage fails', async () => {
  let reconnected = 0;
  const drafts = { 'user-2': 'Tin chưa gửi' };
  const social = {
    people: [
      { id: 'user-1', name: 'Thiên Sơn', avatar: '', bio: '', location: '' },
      { id: 'user-2', name: 'Bạn B', avatar: '', bio: '', location: '' },
    ],
    self: { id: 'user-1', name: 'Thiên Sơn', avatar: '', bio: '', location: '' },
    friends: ['user-2'],
    conversations: { 'user-2': { id: 'dm:user-1:user-2', participantId: 'user-2', unread: 0, messages: [] } },
    blocked: [],
    messageDrafts: drafts,
    setMessageDrafts: u => Object.assign(drafts, typeof u === 'function' ? u(drafts) : u),
    loadProfile: async () => {},
    openConversation: async () => {},
    searchPeople: async () => {},
    unblockUser: async () => {},
    sendMessage: async () => { throw new ApiError('Chưa kết nối realtime', 0); },
    reconnectChat: async () => { reconnected += 1; },
    chatConnectionState: 'disconnected',
  };

  const screen = loadMessagesScreen({ social });
  let view = screen.render({ name: 'user-2' });
  const statusPill = view.nodes.find(n => n.props?.['data-testid'] === 'chat-connection-status');
  assert.ok(statusPill);
  assert.equal(statusPill.props['data-state'], 'disconnected');
  const reconnectBtn = view.nodes.find(n => n.props?.['data-action'] === 'reconnect-chat');
  assert.ok(reconnectBtn);
  reconnectBtn.props.onClick();
  assert.equal(reconnected, 1);

  view.nodes.find(n => n.props?.['data-form'] === 'message').props.onSubmit({ preventDefault() {} });
  await new Promise(r => setTimeout(r, 15));
  view = screen.render({ name: 'user-2' });
  assert.equal(drafts['user-2'], 'Tin chưa gửi', 'rejected send preserves draft');
  assert.ok(view.nodes.some(n => n.props?.role === 'alert'), 'renders alert feedback');
});

test('MessagesScreen stale-friend 403 CHAT_REQUEST_REQUIRED rejection preserves draft, renders clear alert, and switches to request gate', async () => {
  const drafts = { 'user-2': 'Tin nhắn sau khi vừa hủy kết bạn' };
  const threadLocks = {};
  const expectedMessage = chatRequestContract.mapChatRequestError(
    { status: 403, code: 'CHAT_REQUEST_REQUIRED', message: 'Chat request required' },
    'send_message',
    'vi',
  );
  const social = {
    people: [
      { id: 'user-1', name: 'Thiên Sơn', avatar: '', bio: '', location: '' },
      { id: 'user-2', name: 'Bạn Cũ', avatar: '', bio: '', location: '' },
    ],
    self: { id: 'user-1', name: 'Thiên Sơn', avatar: '', bio: '', location: '' },
    friends: ['user-2'],
    conversations: { 'user-2': { id: 'dm:user-1:user-2', participantId: 'user-2', unread: 0, messages: [] } },
    blocked: [],
    threadLocks,
    messageDrafts: drafts,
    setMessageDrafts: u => Object.assign(drafts, typeof u === 'function' ? u(drafts) : u),
    loadProfile: async () => {},
    openConversation: async () => {},
    searchPeople: async () => {},
    unblockUser: async () => {},
    sendMessage: async () => {
      threadLocks['user-2'] = 'CHAT_REQUEST_REQUIRED';
      throw new ApiError(expectedMessage, 403, 'CHAT_REQUEST_REQUIRED');
    },
    chatConnectionState: 'connected',
  };

  const screen = loadMessagesScreen({ social });
  let view = screen.render({ name: 'user-2' });
  const form = view.nodes.find(n => n.props?.['data-form'] === 'message');
  assert.ok(form, 'stale friend list initially renders active message composer');

  form.props.onSubmit({ preventDefault() {} });
  await new Promise(r => setTimeout(r, 15));
  view = screen.render({ name: 'user-2' });

  assert.equal(drafts['user-2'], 'Tin nhắn sau khi vừa hủy kết bạn', 'draft stays intact after 403 CHAT_REQUEST_REQUIRED');
  const alerts = view.nodes.filter(n => n.props?.role === 'alert');
  assert.ok(alerts.length > 0, 'renders visible role="alert" error');
  assert.ok(
    alerts.some(n => textOf(n).includes(expectedMessage)),
    'alert surfaces clear localized CHAT_REQUEST_REQUIRED explanation',
  );
  assert.equal(view.nodes.some(n => n.props?.['data-form'] === 'message'), false, 'composer closes once backend locks thread');
  assert.equal(
    view.nodes.find(n => n.props?.['data-testid'] === 'chat-request-gate')?.props?.['data-gate-kind'],
    'request_required',
    'stale friend thread transitions to ChatRequestGate request_required',
  );
});
