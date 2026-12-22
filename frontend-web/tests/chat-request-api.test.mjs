import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError } from '../src/lib/api-client.ts';
import { createChatRequestApi } from '../src/lib/chat-request-api.ts';

const baseRequest = {
  id: 'cr-1',
  senderId: 'u-1',
  fanpageId: null,
  recipientId: 'u-2',
  note: 'Xin chào',
  status: 'PENDING',
  conversationId: null,
  createdAt: '2026-11-28T01:00:00Z',
  respondedAt: null,
};

function makePage(id, overrides = {}) {
  return {
    id,
    name: `Page ${id}`,
    category: 'Cafe',
    description: null,
    avatarUrl: null,
    coverUrl: null,
    ownerId: 'u-1',
    followerCount: 10,
    verified: true,
    officialPlaceId: `place-${id}`,
    verifiedAt: '2026-11-28T00:00:00Z',
    createdAt: '2026-11-28T00:00:00Z',
    ...overrides,
  };
}

test('sendChatRequest trims note, omits blank note/fanpageId, and throws 502 on invalid view', async () => {
  const calls = [];
  const apiClient = createChatRequestApi({
    async request(path, options) {
      calls.push({ path, options });
      if (calls.length === 1) return baseRequest;
      if (calls.length === 2) return { ...baseRequest, fanpageId: 'fp-1', senderId: 'u-1', note: null };
      return { invalid: true };
    },
  });

  const sent = await apiClient.sendChatRequest({ recipientId: ' u-2 ', note: '  Xin chào  ', fanpageId: '   ' });
  assert.equal(sent.id, 'cr-1');
  assert.equal(calls[0].path, '/api/chat/requests');
  assert.equal(calls[0].options.method, 'POST');
  assert.deepEqual(calls[0].options.body, { recipientId: 'u-2', note: 'Xin chào' });

  const sentFp = await apiClient.sendChatRequest({ recipientId: 'u-4', fanpageId: ' fp-1 ', note: '   ' });
  assert.equal(sentFp.fanpageId, 'fp-1');
  assert.deepEqual(calls[1].options.body, { recipientId: 'u-4', fanpageId: 'fp-1' });

  await assert.rejects(
    () => apiClient.sendChatRequest({ recipientId: 'u-2' }),
    (err) => err instanceof ApiError && err.status === 502,
  );
});

test('listIncomingChatRequests and listOutgoingChatRequests encode queries accurately', async () => {
  const calls = [];
  const apiClient = createChatRequestApi({
    async request(path) {
      calls.push(path);
      return [baseRequest];
    },
  });

  const incoming = await apiClient.listIncomingChatRequests();
  assert.equal(incoming.length, 1);
  assert.equal(calls[0], '/api/chat/requests?box=incoming');

  await apiClient.listOutgoingChatRequests();
  assert.equal(calls[1], '/api/chat/requests?box=outgoing');

  await apiClient.listOutgoingChatRequests('fp 1');
  assert.equal(calls[2], '/api/chat/requests?box=outgoing&fanpageId=fp%201');
});

test('getChatRequest, acceptChatRequest, rejectChatRequest encode path id and propagate ApiError', async () => {
  const calls = [];
  const apiClient = createChatRequestApi({
    async request(path, options) {
      calls.push({ path, options });
      if (path.endsWith('/accept')) throw new ApiError('Rejected previously', 409, 'CHAT_REQUEST_REJECTED');
      if (path.endsWith('/reject')) return { ...baseRequest, status: 'REJECTED' };
      return baseRequest;
    },
  });

  const fetched = await apiClient.getChatRequest('cr 1');
  assert.equal(fetched.id, 'cr-1');
  assert.equal(calls[0].path, '/api/chat/requests/cr%201');

  await assert.rejects(
    () => apiClient.acceptChatRequest('cr/1'),
    (err) => err instanceof ApiError && err.status === 409 && err.code === 'CHAT_REQUEST_REJECTED',
  );
  assert.equal(calls[1].path, '/api/chat/requests/cr%2F1/accept');
  assert.equal(calls[1].options.method, 'POST');

  const rejected = await apiClient.rejectChatRequest('cr-1');
  assert.equal(rejected.status, 'REJECTED');
  assert.equal(calls[2].path, '/api/chat/requests/cr-1/reject');
  assert.equal(calls[2].options.method, 'POST');
});

test('listFanpageConversations and getFanpageProfile call expected endpoints', async () => {
  const calls = [];
  const apiClient = createChatRequestApi({
    async request(path) {
      calls.push(path);
      if (path.startsWith('/api/chat/conversations')) {
        return [{ id: 'dm-page:fp-1:u-4', type: 'PRIVATE', participantIds: ['fp-1', 'u-4'], fanpageId: 'fp-1' }];
      }
      return makePage('fp-1');
    },
  });

  const convs = await apiClient.listFanpageConversations('fp 1');
  assert.equal(convs.length, 1);
  assert.equal(calls[0], '/api/chat/conversations?fanpageId=fp%201');

  const profile = await apiClient.getFanpageProfile('fp 1');
  assert.equal(profile.id, 'fp-1');
  assert.equal(calls[1], '/api/pages/fp%201');
});

test('listManagedOfficialFanpages walks pages until last=true, deduplicates, and keeps Official pages only', async () => {
  const calls = [];
  const apiClient = createChatRequestApi({
    async request(path) {
      calls.push(path);
      if (path.includes('page=0')) {
        return {
          content: [
            makePage('fp-1'),
            makePage('fp-unverified', { verified: false }),
            makePage('fp-blank-place', { verified: true, officialPlaceId: '   ' }),
          ],
          page: 0,
          size: 20,
          totalElements: 4,
          totalPages: 2,
          last: false,
        };
      }
      return {
        content: [
          makePage('fp-1'), // duplicate across page boundary
          makePage('fp-2'),
        ],
        page: 1,
        size: 20,
        totalElements: 4,
        totalPages: 2,
        last: true,
      };
    },
  });

  const official = await apiClient.listManagedOfficialFanpages();
  assert.deepEqual(calls, [
    '/api/pages/me/managed?page=0&size=20',
    '/api/pages/me/managed?page=1&size=20',
  ]);
  assert.deepEqual(
    official.map((p) => p.id),
    ['fp-1', 'fp-2'],
  );
});
