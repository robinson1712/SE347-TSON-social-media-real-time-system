import assert from 'node:assert/strict';
import { test } from 'node:test';

const {
  applyChatRequest,
  chatAccessFromError,
  chatRequestErrorMessage,
  chatRequestSender,
  emptyChatRequestBoxes,
  pendingRequestFrom,
  pendingRequestTo,
} = await import('../src/lib/chat-requests.ts');

const view = (id, extra = {}) => ({ id, senderId: 'stranger', fanpageId: null, recipientId: 'me', status: 'PENDING', conversationId: null, createdAt: '2026-11-27T08:00:00Z', ...extra });

test('AC1: a PENDING request addressed to me goes to incoming, one I sent goes to outgoing', () => {
  let boxes = applyChatRequest(emptyChatRequestBoxes, view('r1'), 'me');
  boxes = applyChatRequest(boxes, view('r2', { senderId: 'me', recipientId: 'other' }), 'me');
  assert.deepEqual(boxes.incoming.map(item => item.id), ['r1']);
  assert.deepEqual(boxes.outgoing.map(item => item.id), ['r2']);
});

test('AC1: incoming requests are newest first and a repeated push does not duplicate', () => {
  let boxes = applyChatRequest(emptyChatRequestBoxes, view('old', { createdAt: '2026-11-27T07:00:00Z' }), 'me');
  boxes = applyChatRequest(boxes, view('new', { createdAt: '2026-11-27T09:00:00Z' }), 'me');
  boxes = applyChatRequest(boxes, view('new', { createdAt: '2026-11-27T09:00:00Z' }), 'me');
  assert.deepEqual(boxes.incoming.map(item => item.id), ['new', 'old']);
});

test('AC1/AC3: ACCEPTED or REJECTED requests leave the boxes, so they never mix with conversations', () => {
  let boxes = applyChatRequest(emptyChatRequestBoxes, view('r1'), 'me');
  boxes = applyChatRequest(boxes, view('r2', { senderId: 'me', recipientId: 'other' }), 'me');
  boxes = applyChatRequest(boxes, view('r1', { status: 'ACCEPTED', conversationId: 'dm:me:stranger' }), 'me');
  boxes = applyChatRequest(boxes, view('r2', { senderId: 'me', recipientId: 'other', status: 'REJECTED' }), 'me');
  assert.deepEqual(boxes, { incoming: [], outgoing: [] });
});

test('AC1: a Fanpage request is shown as the Fanpage, never as the manager who sent it', () => {
  assert.deepEqual(chatRequestSender(view('r1', { senderId: null, fanpageId: 'page-1' })), { kind: 'fanpage', id: 'page-1' });
  assert.deepEqual(chatRequestSender(view('r2')), { kind: 'user', id: 'stranger' });
  assert.equal(chatRequestSender(view('r3', { senderId: null })), null);
});

test('pending lookups ignore Fanpage requests and other people', () => {
  const boxes = [view('in'), view('page', { senderId: null, fanpageId: 'page-1' }), view('out', { senderId: 'me', recipientId: 'friend' })]
    .reduce((current, item) => applyChatRequest(current, item, 'me'), emptyChatRequestBoxes);
  assert.equal(pendingRequestFrom(boxes, 'stranger')?.id, 'in');
  assert.equal(pendingRequestTo(boxes, 'friend')?.id, 'out');
  assert.equal(pendingRequestTo(boxes, 'stranger'), undefined);
  assert.equal(pendingRequestFrom(boxes, 'page-1'), undefined);
});

test('AC2/AC4: refusal codes from REST and from /user/queue/errors map to the access state', () => {
  assert.equal(chatAccessFromError({ code: 'CHAT_REQUEST_REQUIRED', status: 403 }), 'request');
  assert.equal(chatAccessFromError({ code: 'BLOCKED', status: 403 }), 'blocked');
  assert.equal(chatAccessFromError({ code: 'NOT_FOUND', status: 404 }), undefined);
  assert.equal(chatAccessFromError(new Error('network')), undefined);
});

test('AC4: refusals are explained and say the message was not sent', () => {
  assert.match(chatRequestErrorMessage({ code: 'CHAT_REQUEST_REQUIRED' }), /chưa chấp nhận.*chưa được gửi/);
  assert.match(chatRequestErrorMessage({ code: 'BLOCKED' }), /chặn.*chưa được gửi/);
  assert.match(chatRequestErrorMessage({ code: 'CHAT_REQUEST_REJECTED' }), /từ chối/);
  assert.match(chatRequestErrorMessage({ status: 404, message: 'Chat request not found' }), /không còn tồn tại/);
  assert.equal(chatRequestErrorMessage({ message: 'Gateway timeout' }), 'Gateway timeout');
  assert.equal(chatRequestErrorMessage(null), 'Thao tác thất bại.');
});
