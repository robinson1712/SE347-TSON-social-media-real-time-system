import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CHAT_ID_MAX_LENGTH,
  CHAT_REQUEST_NOTE_MAX_LENGTH,
  CHAT_REQUEST_STATUSES,
  filterPersonalOutgoingRequests,
  isFanpageConversationId,
  isFanpageRevokedError,
  isOfficialFanpage,
  mapChatRequestError,
  parseChatRequest,
  parseChatRequestList,
  parseChatSendError,
  parseFanpageConversationId,
  resolveFanpageThreadState,
  resolvePersonalThreadState,
  validateChatRequestNote,
} from '../src/lib/chat-request-contract.ts';

test('constants match backend SE214-44 contract', () => {
  assert.deepEqual(CHAT_REQUEST_STATUSES, ['PENDING', 'ACCEPTED', 'REJECTED']);
  assert.equal(CHAT_REQUEST_NOTE_MAX_LENGTH, 500);
  assert.equal(CHAT_ID_MAX_LENGTH, 128);
});

test('parseChatRequest parses personal and redacted Fanpage views and rejects malformed payloads', () => {
  const personal = parseChatRequest({
    id: 'cr-1',
    senderId: 'u-1',
    fanpageId: null,
    recipientId: 'u-2',
    note: 'Xin chào',
    status: 'PENDING',
    conversationId: null,
    createdAt: '2026-11-28T01:00:00Z',
    respondedAt: null,
  });
  assert.deepEqual(personal, {
    id: 'cr-1',
    senderId: 'u-1',
    fanpageId: null,
    recipientId: 'u-2',
    note: 'Xin chào',
    status: 'PENDING',
    conversationId: null,
    createdAt: '2026-11-28T01:00:00Z',
    respondedAt: null,
  });

  const fanpage = parseChatRequest({
    id: 'cr-2',
    senderId: null,
    fanpageId: 'fp-1',
    recipientId: 'u-4',
    note: null,
    status: 'ACCEPTED',
    conversationId: 'dm-page:fp-1:u-4',
    createdAt: '2026-11-28T01:00:00Z',
    respondedAt: '2026-11-28T01:05:00Z',
  });
  assert.equal(fanpage?.senderId, null);
  assert.equal(fanpage?.fanpageId, 'fp-1');
  assert.equal(fanpage?.conversationId, 'dm-page:fp-1:u-4');

  assert.equal(parseChatRequest(null), null);
  assert.equal(parseChatRequest([]), null);
  assert.equal(parseChatRequest({ id: '', recipientId: 'u-2', status: 'PENDING', createdAt: 'x' }), null);
  assert.equal(parseChatRequest({ id: 'cr-3', recipientId: '', status: 'PENDING', createdAt: 'x' }), null);
  assert.equal(parseChatRequest({ id: 'cr-4', recipientId: 'u-2', status: 'UNKNOWN', createdAt: 'x' }), null);

  const list = parseChatRequestList([personal, { bad: true }, fanpage]);
  assert.equal(list.length, 2);
  assert.deepEqual(parseChatRequestList('not-array'), []);
});

test('parseChatSendError parses ChatSendError DTO with nullable code and clientMessageId', () => {
  assert.deepEqual(
    parseChatSendError({
      conversationId: 'dm:u-1:u-2',
      clientMessageId: 'cm-1',
      status: 403,
      code: 'CHAT_REQUEST_REQUIRED',
      message: 'Raw backend message',
    }),
    {
      conversationId: 'dm:u-1:u-2',
      clientMessageId: 'cm-1',
      status: 403,
      code: 'CHAT_REQUEST_REQUIRED',
      message: 'Raw backend message',
    },
  );

  assert.deepEqual(
    parseChatSendError({
      conversationId: 'dm-page:fp-1:u-4',
      clientMessageId: null,
      status: 403,
      code: null,
      message: 'Not a participant of this conversation',
    }),
    {
      conversationId: 'dm-page:fp-1:u-4',
      clientMessageId: null,
      status: 403,
      code: null,
      message: 'Not a participant of this conversation',
    },
  );

  assert.equal(parseChatSendError(null), null);
  assert.equal(parseChatSendError({ status: '403', message: 'bad' }), null);
  assert.equal(parseChatSendError({ status: 403 }), null);
});

test('Fanpage conversation ID helpers and Official Fanpage check', () => {
  assert.equal(isFanpageConversationId('dm-page:fp-1:u-4'), true);
  assert.equal(isFanpageConversationId('dm:u-1:u-2'), false);
  assert.equal(isFanpageConversationId(null), false);

  assert.deepEqual(parseFanpageConversationId('dm-page:fp-1:u-4'), {
    fanpageId: 'fp-1',
    recipientId: 'u-4',
  });
  assert.equal(parseFanpageConversationId('dm:u-1:u-2'), null);
  assert.equal(parseFanpageConversationId('dm-page::u-4'), null);
  assert.equal(parseFanpageConversationId('dm-page:fp-1'), null);
  assert.equal(parseFanpageConversationId('dm-page:fp-1:'), null);
  assert.equal(parseFanpageConversationId('dm-page:fp-1:u-4:extra'), null);

  assert.equal(isOfficialFanpage({ verified: true, officialPlaceId: 'place-1' }), true);
  assert.equal(isOfficialFanpage({ verified: false, officialPlaceId: 'place-1' }), false);
  assert.equal(isOfficialFanpage({ verified: true, officialPlaceId: null }), false);
  assert.equal(isOfficialFanpage({ verified: true, officialPlaceId: '   ' }), false);
  assert.equal(isOfficialFanpage(null), false);
});

test('validateChatRequestNote trims and enforces 500-char limit in VI and EN', () => {
  assert.equal(validateChatRequestNote(''), null);
  assert.equal(validateChatRequestNote('   \n\t  '), null);
  assert.equal(validateChatRequestNote('a'.repeat(500), 'vi'), null);
  assert.equal(validateChatRequestNote(`  ${'a'.repeat(500)}  `, 'en'), null);

  const viErr = validateChatRequestNote('a'.repeat(501), 'vi');
  const enErr = validateChatRequestNote('a'.repeat(501), 'en');
  assert.ok(viErr && /500/.test(viErr));
  assert.ok(enErr && /500/.test(enErr));
});

test('filterPersonalOutgoingRequests and resolvePersonalThreadState strictly ignore fanpageId != null', () => {
  const personalOut = {
    id: 'cr-p',
    senderId: 'u-1',
    fanpageId: null,
    recipientId: 'u-4',
    note: 'Hi',
    status: 'PENDING',
    conversationId: null,
    createdAt: '2026-11-28T01:00:00Z',
    respondedAt: null,
  };
  const fanpageOut = {
    id: 'cr-fp',
    senderId: 'u-1',
    fanpageId: 'page-1',
    recipientId: 'u-4',
    note: 'Official page',
    status: 'PENDING',
    conversationId: null,
    createdAt: '2026-11-28T01:01:00Z',
    respondedAt: null,
  };
  const fanpageIn = {
    id: 'cr-fp-in',
    senderId: null,
    fanpageId: 'page-1',
    recipientId: 'u-1',
    note: null,
    status: 'PENDING',
    conversationId: null,
    createdAt: '2026-11-28T01:02:00Z',
    respondedAt: null,
  };

  assert.deepEqual(filterPersonalOutgoingRequests([personalOut, fanpageOut]), [personalOut]);

  assert.deepEqual(
    resolvePersonalThreadState({
      hasConversation: false,
      isFriend: false,
      isBlockedBySelf: false,
      incomingRequest: fanpageIn,
      outgoingRequest: fanpageOut,
    }),
    { kind: 'request_required', lastRejected: null, hasHistory: false },
  );
});

test('resolvePersonalThreadState enforces full priority matrix', () => {
  const incoming = {
    id: 'cr-in',
    senderId: 'u-4',
    fanpageId: null,
    recipientId: 'u-1',
    note: 'Hello',
    status: 'PENDING',
    conversationId: null,
    createdAt: '2026-11-28T01:00:00Z',
    respondedAt: null,
  };
  const outgoing = {
    id: 'cr-out',
    senderId: 'u-1',
    fanpageId: null,
    recipientId: 'u-4',
    note: 'Wait',
    status: 'PENDING',
    conversationId: null,
    createdAt: '2026-11-28T01:00:00Z',
    respondedAt: null,
  };
  const rejected = {
    ...outgoing,
    id: 'cr-rej',
    status: 'REJECTED',
    respondedAt: '2026-11-28T01:02:00Z',
  };

  // 1. Blocked self / remote outranks everything
  assert.deepEqual(
    resolvePersonalThreadState({
      hasConversation: true,
      isFriend: true,
      isBlockedBySelf: true,
      incomingRequest: incoming,
    }),
    { kind: 'blocked', bySelf: true },
  );
  assert.deepEqual(
    resolvePersonalThreadState({
      hasConversation: true,
      isFriend: false,
      isBlockedBySelf: false,
      lockedReason: 'BLOCKED',
    }),
    { kind: 'blocked', bySelf: false },
  );

  // 2. Existing unlocked conversation stays active
  assert.deepEqual(
    resolvePersonalThreadState({
      hasConversation: true,
      isFriend: false,
      isBlockedBySelf: false,
    }),
    { kind: 'active' },
  );

  // 2b. Locked conversation falls through to gate with hasHistory: true
  assert.deepEqual(
    resolvePersonalThreadState({
      hasConversation: true,
      isFriend: false,
      isBlockedBySelf: false,
      lockedReason: 'CHAT_REQUEST_REQUIRED',
      recentRejected: rejected,
    }),
    { kind: 'request_required', lastRejected: rejected, hasHistory: true },
  );

  // 3. Friend
  assert.deepEqual(
    resolvePersonalThreadState({
      hasConversation: false,
      isFriend: true,
      isBlockedBySelf: false,
    }),
    { kind: 'active' },
  );

  // 3b. Stale friend list overridden by CHAT_REQUEST_REQUIRED lock after unfriending
  assert.deepEqual(
    resolvePersonalThreadState({
      hasConversation: true,
      isFriend: true,
      isBlockedBySelf: false,
      lockedReason: 'CHAT_REQUEST_REQUIRED',
    }),
    { kind: 'request_required', lastRejected: null, hasHistory: true },
  );
  assert.deepEqual(
    resolvePersonalThreadState({
      hasConversation: false,
      isFriend: true,
      isBlockedBySelf: false,
      lockedReason: 'CHAT_REQUEST_REQUIRED',
    }),
    { kind: 'request_required', lastRejected: null, hasHistory: false },
  );

  // 4. Incoming PENDING outranks outgoing
  assert.deepEqual(
    resolvePersonalThreadState({
      hasConversation: false,
      isFriend: false,
      isBlockedBySelf: false,
      incomingRequest: incoming,
      outgoingRequest: outgoing,
    }),
    { kind: 'incoming_request', request: incoming },
  );

  // 5. Outgoing PENDING
  assert.deepEqual(
    resolvePersonalThreadState({
      hasConversation: false,
      isFriend: false,
      isBlockedBySelf: false,
      outgoingRequest: outgoing,
    }),
    { kind: 'outgoing_request', request: outgoing },
  );

  // 6. Request required
  assert.deepEqual(
    resolvePersonalThreadState({
      hasConversation: false,
      isFriend: false,
      isBlockedBySelf: false,
      recentRejected: rejected,
    }),
    { kind: 'request_required', lastRejected: rejected, hasHistory: false },
  );
});

test('resolveFanpageThreadState distinguishes customer vs loading/revoked manager', () => {
  assert.deepEqual(
    resolveFanpageThreadState({
      hasConversation: true,
      viewerRole: 'customer',
      isBlockedBySelf: true,
      lockedReason: 'FANPAGE_CHAT_NOT_ALLOWED',
    }),
    { kind: 'blocked', bySelf: true },
  );
  assert.deepEqual(
    resolveFanpageThreadState({
      hasConversation: true,
      viewerRole: 'customer',
      lockedReason: 'BLOCKED',
    }),
    { kind: 'blocked', bySelf: false },
  );
  assert.deepEqual(
    resolveFanpageThreadState({
      hasConversation: true,
      viewerRole: 'customer',
      lockedReason: 'FANPAGE_CHAT_NOT_ALLOWED',
    }),
    { kind: 'fanpage_revoked' },
  );
  assert.deepEqual(
    resolveFanpageThreadState({
      hasConversation: true,
      viewerRole: 'manager',
      isOfficialManager: false,
      managerAccessKnown: true,
    }),
    { kind: 'fanpage_revoked' },
  );
  // Customer stays active even when not managing any Fanpage
  assert.deepEqual(
    resolveFanpageThreadState({
      hasConversation: true,
      viewerRole: 'customer',
      isOfficialManager: false,
      managerAccessKnown: true,
    }),
    { kind: 'active' },
  );
  // Manager loading managed pages does not flash revoked
  assert.deepEqual(
    resolveFanpageThreadState({
      hasConversation: true,
      viewerRole: 'manager',
      isOfficialManager: false,
      managerAccessKnown: false,
    }),
    { kind: 'active' },
  );
  assert.deepEqual(
    resolveFanpageThreadState({
      hasConversation: true,
      viewerRole: 'manager',
      isOfficialManager: true,
      managerAccessKnown: true,
    }),
    { kind: 'active' },
  );
});

test('isFanpageRevokedError matches FANPAGE_CHAT_NOT_ALLOWED and 403 code=null on dm-page:', () => {
  assert.equal(isFanpageRevokedError({ status: 403, code: 'FANPAGE_CHAT_NOT_ALLOWED' }), true);
  assert.equal(isFanpageRevokedError({ status: 403, code: null }, 'dm-page:fp-1:u-4'), true);
  assert.equal(isFanpageRevokedError({ status: 403, code: undefined }, 'dm-page:fp-1:u-4'), true);
  assert.equal(isFanpageRevokedError({ status: 403, code: null }, 'dm:u-1:u-2'), false);
  assert.equal(isFanpageRevokedError({ status: 403, code: 'BLOCKED' }, 'dm-page:fp-1:u-4'), false);
});

test('mapChatRequestError returns localized VI and EN copy for all codes without leaking raw backend text', () => {
  const codes = [
    'CHAT_REQUEST_REQUIRED',
    'BLOCKED',
    'FANPAGE_CHAT_NOT_ALLOWED',
    'ALREADY_FRIENDS',
    'CHAT_ALREADY_OPEN',
    'REVERSE_REQUEST_PENDING',
    'CHAT_REQUEST_REJECTED',
    'CHAT_REQUEST_ACCEPTED',
  ];
  for (const code of codes) {
    const raw = `RAW_BACKEND_${code}`;
    const viMsg = mapChatRequestError({ status: 409, code, message: raw }, 'send_request', 'vi');
    const enMsg = mapChatRequestError({ status: 409, code, message: raw }, 'send_request', 'en');
    assert.ok(viMsg.length > 0 && !viMsg.includes(raw), `vi leaked raw for ${code}`);
    assert.ok(enMsg.length > 0 && !enMsg.includes(raw), `en leaked raw for ${code}`);
    assert.notEqual(viMsg, enMsg);
  }

  const revokedNullVi = mapChatRequestError(
    { status: 403, code: null, message: 'Not a participant of this conversation' },
    'open_conversation',
    'vi',
    'dm-page:fp-1:u-4',
  );
  const revokedCodeVi = mapChatRequestError(
    { status: 403, code: 'FANPAGE_CHAT_NOT_ALLOWED', message: 'Forbidden' },
    'open_conversation',
    'vi',
    'dm-page:fp-1:u-4',
  );
  assert.equal(revokedNullVi, revokedCodeVi);

  const unavailableVi = mapChatRequestError({ status: 503, message: 'Service Unavailable' }, 'send_request', 'vi');
  const unavailableEn = mapChatRequestError({ status: 503, message: 'Service Unavailable' }, 'send_request', 'en');
  assert.ok(!unavailableVi.includes('Service Unavailable'));
  assert.ok(!unavailableEn.includes('Service Unavailable'));

  const rateVi = mapChatRequestError(new Error('Too many STOMP frames / rate limit exceeded'), 'send_message', 'vi');
  const rateEn = mapChatRequestError(new Error('Too many STOMP frames / rate limit exceeded'), 'send_message', 'en');
  assert.ok(rateVi.length > 0 && rateEn.length > 0 && rateVi !== rateEn);

  const disconnectVi = mapChatRequestError(new Error('Chat chưa kết nối'), 'send_message', 'vi');
  const disconnectEn = mapChatRequestError(new Error('Chat chưa kết nối'), 'send_message', 'en');
  assert.ok(disconnectVi.length > 0 && disconnectEn.length > 0 && disconnectVi !== disconnectEn);
});
