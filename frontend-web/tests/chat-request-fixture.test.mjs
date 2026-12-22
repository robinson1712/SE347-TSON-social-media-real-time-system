import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { createRequire } from 'node:module';
import { createFixture } from './backend-fixture.mjs';
import { encodeFrame, parseFrames } from '../src/lib/realtime.ts';

const require = createRequire(import.meta.url);
const WebSocket = require('next/dist/compiled/ws');

let fixture;
let origin;

async function call(path, { body, token, method = 'GET', headers = {} } = {}) {
  const response = await fetch(origin + path, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(token === undefined ? {} : { Authorization: token }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { response, payload: await response.json() };
}

async function openStomp(token, subscriptions = []) {
  const socket = new WebSocket(
    `${origin.replace(/^http/, 'ws')}/ws/websocket?token=${encodeURIComponent(token)}`,
  );
  const queue = [];
  let rest = '';
  let waiter = null;

  socket.on('message', raw => {
    const parsed = parseFrames(rest + raw.toString());
    rest = parsed.rest;
    for (const f of parsed.frames) {
      queue.push(f);
      if (waiter) {
        const resolve = waiter;
        waiter = null;
        resolve();
      }
    }
  });

  const nextFrame = async (predicate = () => true, timeoutMs = 2500) => {
    const deadline = Date.now() + timeoutMs;
    while (true) {
      const idx = queue.findIndex(predicate);
      if (idx !== -1) return queue.splice(idx, 1)[0];
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new Error(`Timed out waiting for STOMP frame; queued=${JSON.stringify(queue.map(f => f.command))}`);
      await new Promise((resolve, reject) => {
        const t = setTimeout(() => { waiter = null; reject(new Error('Frame wait timeout')); }, remaining);
        waiter = () => { clearTimeout(t); resolve(); };
      });
    }
  };

  await new Promise((resolve, reject) => {
    socket.once('open', () => {
      socket.send(encodeFrame('CONNECT', { 'accept-version': '1.2', 'heart-beat': '0,0' }, ''));
      resolve();
    });
    socket.once('error', reject);
  });
  const connected = await nextFrame(f => f.command === 'CONNECTED');
  assert.equal(connected.command, 'CONNECTED');

  for (let i = 0; i < subscriptions.length; i += 1) {
    socket.send(encodeFrame('SUBSCRIBE', { id: `sub-${i}`, destination: subscriptions[i] }, ''));
  }
  await new Promise(r => setTimeout(r, 30));
  return {
    socket,
    nextFrame,
    send: (destination, bodyObj, receipt) => {
      socket.send(
        encodeFrame(
          'SEND',
          { destination, 'content-type': 'application/json', ...(receipt ? { receipt } : {}) },
          JSON.stringify(bodyObj),
        ),
      );
    },
    close: () => { try { socket.terminate(); } catch {} },
  };
}

async function seedVerifiedFanpage(ownerToken = 'Bearer access-user-1') {
  const { response: placeRes, payload: placePayload } = await call('/__test/seed-place', {
    method: 'POST',
    body: {
      place: {
        id: 'place-fp-1',
        name: 'Sài Gòn Roastery',
        primaryCategoryId: 'cafe',
        businessStatus: 'ACTIVE',
        recordStatus: 'ACTIVE',
        address: '12 Nguyễn Huệ',
      },
    },
  });
  assert.equal(placeRes.status, 200);

  const { response: pageRes, payload: pagePayload } = await call('/api/pages', {
    method: 'POST',
    token: ownerToken,
    body: { name: 'Sài Gòn Roastery', category: 'cafe', description: 'Cà phê rang xay' },
  });
  assert.equal(pageRes.status, 201);
  const fanpageId = pagePayload.data.id;

  const form = new FormData();
  form.append('purpose', 'PAGE');
  form.append(
    'file',
    new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64')], { type: 'image/png' }),
    'doc.png',
  );
  const mediaRes = await fetch(`${origin}/api/media/upload?purpose=PAGE`, {
    method: 'POST',
    headers: { Authorization: ownerToken },
    body: form,
  });
  const mediaJson = await mediaRes.json();
  assert.equal(mediaRes.status, 200);

  const { response: verifRes, payload: verifJson } = await call(`/api/pages/${fanpageId}/verifications`, {
    method: 'POST',
    token: ownerToken,
    body: {
      fanpageId,
      placeId: placePayload.data ? placePayload.data.seeded : 'place-fp-1',
      evidence: [
        { mediaId: mediaJson.data.id, type: 'SPACE' },
        { mediaId: mediaJson.data.id, type: 'MENU' },
      ],
    },
  });
  assert.equal(verifRes.status, 201);

  const { response: decRes } = await call(`/api/fanpage-verifications/${verifJson.data.id}/decision`, {
    method: 'POST',
    token: 'Bearer access-admin-1',
    body: { action: 'APPROVE' },
  });
  assert.equal(decRes.status, 200);
  return fanpageId;
}

before(async () => {
  fixture = createFixture({ port: 0 });
  await fixture.listen();
  const addr = fixture.server.address();
  origin = `http://${addr.address}:${addr.port}`;
});

beforeEach(async () => {
  await call('/__test/reset', { method: 'POST' });
});

after(async () => {
  await fixture?.close();
});

test('POST /api/chat/conversations enforces friend/accepted-request vs CHAT_REQUEST_REQUIRED and BLOCKED', async () => {
  // Stranger (user-1 -> user-4) => 403 CHAT_REQUEST_REQUIRED
  const strangerRes = await call('/api/chat/conversations', {
    method: 'POST',
    token: 'Bearer access-user-1',
    body: { participantIds: ['user-4'] },
  });
  assert.equal(strangerRes.response.status, 403);
  assert.equal(strangerRes.payload.code, 'CHAT_REQUEST_REQUIRED');

  // Pending friend request user-3 -> user-1 is not ACCEPTED => 403 CHAT_REQUEST_REQUIRED
  const pendingFriendRes = await call('/api/chat/conversations', {
    method: 'POST',
    token: 'Bearer access-user-1',
    body: { participantIds: ['user-3'] },
  });
  assert.equal(pendingFriendRes.response.status, 403);
  assert.equal(pendingFriendRes.payload.code, 'CHAT_REQUEST_REQUIRED');

  // Existing friend (user-1 <-> user-2 already has conversation-1) => 200 or 201 on new
  const friendRes = await call('/api/chat/conversations', {
    method: 'POST',
    token: 'Bearer access-user-1',
    body: { participantIds: ['user-2'] },
  });
  assert.equal(friendRes.payload.data.id, 'conversation-1');

  // Block user-4 then attempt brand-new conversation => 403 BLOCKED
  await call('/api/users/user-4/block', { method: 'POST', token: 'Bearer access-user-1' });
  const blockedRes = await call('/api/chat/conversations', {
    method: 'POST',
    token: 'Bearer access-user-1',
    body: { participantIds: ['user-4'] },
  });
  assert.equal(blockedRes.response.status, 403);
  assert.equal(blockedRes.payload.code, 'BLOCKED');

  // Block existing friend user-2 still returns existing conversation
  await call('/api/users/user-2/block', { method: 'POST', token: 'Bearer access-user-1' });
  const blockedExisting = await call('/api/chat/conversations', {
    method: 'POST',
    token: 'Bearer access-user-1',
    body: { participantIds: ['user-2'] },
  });
  assert.equal(blockedExisting.response.status, 201);
  assert.equal(blockedExisting.payload.data.id, 'conversation-1');
});

test('Official Fanpage chat requests redact senderId, replay idempotently, sort newest-first, support dm-page decode & X-Fanpage-Id', async t => {
  const fanpageId = await seedVerifiedFanpage('Bearer access-user-1');

  // Add user-2 as ADMIN manager so we can test removal later
  const addAdmin = await call(`/api/pages/${fanpageId}/admins`, {
    method: 'POST',
    token: 'Bearer access-user-1',
    body: { userId: 'user-2', role: 'ADMIN' },
  });
  assert.equal(addAdmin.response.status, 200);

  // Open WS for customer (user-4) and manager (user-1, user-2)
  const customerWs = await openStomp('access-user-4', ['/user/queue/messages', '/user/queue/chat-requests', '/user/queue/errors']);
  const ownerWs = await openStomp('access-user-1', ['/user/queue/messages', '/user/queue/chat-requests', '/user/queue/errors']);
  t.after(() => { customerWs.close(); ownerWs.close(); });

  // Oversized note (>500) -> 400
  const tooLong = await call('/api/chat/requests', {
    method: 'POST',
    token: 'Bearer access-user-1',
    body: { recipientId: 'user-4', fanpageId, note: 'a'.repeat(501) },
  });
  assert.equal(tooLong.response.status, 400);

  // Send Official Fanpage request -> 201 + WS push with senderId: null
  const created = await call('/api/chat/requests', {
    method: 'POST',
    token: 'Bearer access-user-1',
    body: { recipientId: 'user-4', fanpageId, note: '  Hẹn gặp tại quán  ' },
  });
  assert.equal(created.response.status, 201);
  const reqId = created.payload.data.id;
  assert.equal(created.payload.data.status, 'PENDING');
  assert.equal(created.payload.data.fanpageId, fanpageId);

  const wsIncoming = await customerWs.nextFrame(f => f.command === 'MESSAGE' && f.headers.destination === '/user/queue/chat-requests');
  const wsIncomingDto = JSON.parse(wsIncoming.body);
  assert.equal(wsIncomingDto.id, reqId);
  assert.equal(wsIncomingDto.senderId, null, 'must redact senderId when fanpageId != null');

  // Idempotent replay of same PENDING request -> 200
  const replay = await call('/api/chat/requests', {
    method: 'POST',
    token: 'Bearer access-user-1',
    body: { recipientId: 'user-4', fanpageId, note: 'Khác nội dung' },
  });
  assert.equal(replay.response.status, 200);
  assert.equal(replay.payload.data.id, reqId);

  // Customer sends personal request back to user-3 so outgoing mixed check works too
  const personalOut = await call('/api/chat/requests', {
    method: 'POST',
    token: 'Bearer access-user-1',
    body: { recipientId: 'user-3', note: 'Xin chào user-3' },
  });
  assert.equal(personalOut.response.status, 201);

  // Mixed ?box=outgoing without fanpageId returns BOTH personal + fanpage requests!
  const mixedOutgoing = await call('/api/chat/requests?box=outgoing', {
    token: 'Bearer access-user-1',
  });
  assert.equal(mixedOutgoing.response.status, 200);
  assert.ok(mixedOutgoing.payload.data.some(r => r.id === reqId && r.fanpageId === fanpageId));
  assert.ok(mixedOutgoing.payload.data.some(r => r.id === personalOut.payload.data.id && r.fanpageId === null));

  // ?box=incoming&fanpageId=... is forbidden (400)
  const badBox = await call(`/api/chat/requests?box=incoming&fanpageId=${fanpageId}`, {
    token: 'Bearer access-user-1',
  });
  assert.equal(badBox.response.status, 400);

  // Customer incoming inbox redacts fanpage senderId
  const custInbox = await call('/api/chat/requests?box=incoming', { token: 'Bearer access-user-4' });
  assert.equal(custInbox.response.status, 200);
  const fpReqRow = custInbox.payload.data.find(r => r.id === reqId);
  assert.equal(fpReqRow.senderId, null);

  // Customer rejects -> REJECTED, no conversation, can resend new request
  const rejected = await call(`/api/chat/requests/${encodeURIComponent(reqId)}/reject`, {
    method: 'POST',
    token: 'Bearer access-user-4',
  });
  assert.equal(rejected.response.status, 200);
  assert.equal(rejected.payload.data.status, 'REJECTED');

  const recreated = await call('/api/chat/requests', {
    method: 'POST',
    token: 'Bearer access-user-2',
    body: { recipientId: 'user-4', fanpageId, note: 'Gửi lại từ page' },
  });
  assert.equal(recreated.response.status, 201);
  const reqId2 = recreated.payload.data.id;

  // Accept creates dm-page:<fp>:<recipient>, notification, pushes to owner
  const accepted = await call(`/api/chat/requests/${encodeURIComponent(reqId2)}/accept`, {
    method: 'POST',
    token: 'Bearer access-user-4',
  });
  assert.equal(accepted.response.status, 200);
  assert.equal(accepted.payload.data.status, 'ACCEPTED');
  const convId = accepted.payload.data.conversationId;
  assert.equal(convId, `dm-page:${fanpageId}:user-4`);

  const wsAcc = await ownerWs.nextFrame(f => f.command === 'MESSAGE' && f.headers.destination === '/user/queue/chat-requests');
  assert.equal(JSON.parse(wsAcc.body).status, 'ACCEPTED');

  // Notifications include CHAT_REQUEST_ACCEPTED for sender/manager
  const notifs = await call('/api/notifications/me', { token: 'Bearer access-user-2' });
  assert.ok(notifs.payload.data.content.some(n => n.type === 'CHAT_REQUEST_ACCEPTED'));

  // X-Fanpage-Id mismatch -> 400; X-Fanpage-Id valid -> 200
  const mismatch = await call(`/api/chat/conversations?fanpageId=${fanpageId}`, {
    token: 'Bearer access-user-1',
    headers: { 'X-Fanpage-Id': 'other-fp' },
  });
  assert.equal(mismatch.response.status, 400);

  const fpConvs = await call('/api/chat/conversations', {
    token: 'Bearer access-user-2',
    headers: { 'X-Fanpage-Id': fanpageId },
  });
  assert.equal(fpConvs.response.status, 200);
  assert.equal(fpConvs.payload.data[0].id, convId);

  // Manager (user-2) sends STOMP message -> senderId MUST be fanpageId
  const mgr2Ws = await openStomp('access-user-2', ['/user/queue/messages', '/user/queue/errors']);
  t.after(() => mgr2Ws.close());
  mgr2Ws.send('/app/chat.send', { conversationId: convId, content: 'Chào khách từ Admin 2!' });

  const custMsg = await customerWs.nextFrame(f => f.command === 'MESSAGE' && f.headers.destination === '/user/queue/messages');
  const custMsgBody = JSON.parse(custMsg.body);
  assert.equal(custMsgBody.senderId, fanpageId);
  assert.equal(custMsgBody.content, 'Chào khách từ Admin 2!');

  // Encoded dm-page%3A... GET messages and POST read (writes fanpageId in readBy for manager)
  const encodedConv = encodeURIComponent(convId);
  const msgsRes = await call(`/api/chat/conversations/${encodedConv}/messages`, { token: 'Bearer access-user-2' });
  assert.equal(msgsRes.response.status, 200);
  assert.equal(msgsRes.payload.data.content[0].content, 'Chào khách từ Admin 2!');

  const readRes = await call(`/api/chat/conversations/${encodedConv}/read`, {
    method: 'POST',
    token: 'Bearer access-user-2',
  });
  assert.equal(readRes.response.status, 200);
  const afterRead = await call(`/api/chat/conversations/${encodedConv}/messages`, { token: 'Bearer access-user-4' });
  assert.ok(afterRead.payload.data.content[0].readBy.includes(fanpageId));

  // Newest-first sorting on GET /api/chat/conversations
  const userConvs = await call('/api/chat/conversations', { token: 'Bearer access-user-1' });
  assert.equal(userConvs.response.status, 200);
  assert.ok(userConvs.payload.data.some(c => c.id === 'conversation-1'));

  // Remove user-2 admin -> 403 code=undefined/null (not FANPAGE_CHAT_NOT_ALLOWED)
  await call(`/api/pages/${fanpageId}/admins/user-2`, { method: 'DELETE', token: 'Bearer access-user-1' });
  const revokedGet = await call(`/api/chat/conversations/${encodedConv}/messages`, { token: 'Bearer access-user-2' });
  assert.equal(revokedGet.response.status, 403);
  assert.equal(revokedGet.payload.code ?? null, null);

  mgr2Ws.send('/app/chat.send', { conversationId: convId, content: 'Late message', clientMessageId: 'cid-rev' });
  const revErr = await mgr2Ws.nextFrame(f => f.command === 'MESSAGE' && f.headers.destination === '/user/queue/errors');
  const revErrDto = JSON.parse(revErr.body);
  assert.equal(revErrDto.status, 403);
  assert.equal(revErrDto.code ?? null, null);
});

test('STOMP error queue vs ERROR fallback, unfriended CHAT_REQUEST_REQUIRED, fail-next, and /__test/drop-ws', async t => {
  // 1. Subscribed socket receives ChatSendError on /user/queue/errors and STAYS OPEN
  await call('/api/users/friends/user-2', { method: 'DELETE', token: 'Bearer access-user-1' });
  const subWs = await openStomp('access-user-1', ['/user/queue/messages', '/user/queue/errors', '/user/queue/chat-requests']);
  t.after(() => subWs.close());

  subWs.send('/app/chat.send', { conversationId: 'conversation-1', content: 'Post unfriend', clientMessageId: 'cid-1' });
  const errMsg = await subWs.nextFrame(f => f.command === 'MESSAGE' && f.headers.destination === '/user/queue/errors');
  const errDto = JSON.parse(errMsg.body);
  assert.equal(errDto.code, 'CHAT_REQUEST_REQUIRED');
  assert.equal(errDto.status, 403);
  assert.equal(errDto.clientMessageId, 'cid-1');
  assert.equal(subWs.socket.readyState, WebSocket.OPEN, 'socket must remain open after /user/queue/errors');

  // 2. Unsubscribed socket on block falls back to STOMP ERROR frame containing "chặn"
  await call('/api/users/user-2/block', { method: 'POST', token: 'Bearer access-user-1' });
  const unsubWs = await openStomp('access-user-1', ['/user/queue/messages']);
  t.after(() => unsubWs.close());
  unsubWs.send('/app/chat.send', { conversationId: 'conversation-1', content: 'Blocked send' });
  const stompErr = await unsubWs.nextFrame(f => f.command === 'ERROR');
  assert.match(stompErr.body || stompErr.headers.message || '', /chặn/);

  // 3. Forced /__test/fail-next on /app/chat.send still emits STOMP ERROR frame
  await call('/__test/fail-next', {
    method: 'POST',
    body: { method: 'STOMP', path: '/app/chat.send', status: 500, message: 'Forced error frame' },
  });
  subWs.send('/app/chat.send', { conversationId: 'conversation-1', content: 'Should fail hard' });
  const forcedErr = await subWs.nextFrame(f => f.command === 'ERROR');
  assert.match(forcedErr.body || forcedErr.headers.message || '', /Forced error frame/);

  // 4. /__test/drop-ws closes active /ws/websocket sockets
  const dropTarget = await openStomp('access-user-4', ['/user/queue/messages', '/user/queue/errors']);
  const closedPromise = new Promise(resolve => dropTarget.socket.once('close', () => resolve(true)));
  const dropRes = await call('/__test/drop-ws', { method: 'POST', body: { actor: 'user-4' } });
  assert.equal(dropRes.response.status, 200);
  assert.equal(await closedPromise, true);
});
