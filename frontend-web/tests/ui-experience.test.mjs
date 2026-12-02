import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toPost } from '../src/lib/adapters.ts';
import {
  mapPostFieldErrors,
  placeLinkedErrorMessage,
  placeWriteBlockedReason,
} from '../src/lib/place-post.ts';
import {
  dedupeById,
  resolveChatTarget,
  resolvePostPermissions,
} from '../src/lib/ui-guards.ts';

test('PB-41 / PB-37 UI2-5: blocked chat reload falls back to anonymous read-only thread without leaking identity', () => {
  const conversations = {
    'user-b': {
      id: 'conv-1',
      participantId: 'user-b',
      unread: 0,
      messages: [{ id: 'm-1', text: 'Lịch sử trước khi block', own: false }],
    },
  };
  const resolved = resolveChatTarget({
    name: 'user-b',
    requestId: '',
    selfId: 'user-a',
    people: [{ id: 'user-a', name: 'A', avatar: '', bio: '', location: '' }],
    pageContacts: {},
    conversations,
    chatAccess: { 'user-b': 'blocked' },
    blocked: [],
    relationships: {},
  });

  assert.equal(resolved.kind, 'blocked-anonymous');
  assert.equal(resolved.anonymousBlocked, true);
  assert.equal(resolved.access, 'blocked');
  assert.equal(resolved.person.name, 'Người dùng không khả dụng');
  assert.ok(!resolved.person.name.includes('user-b'));
});

test('PB-41: blocker still resolves contact as blocked; unknown ID stays not-found; Fanpage stays isPage', () => {
  const blockerView = resolveChatTarget({
    name: 'user-d',
    requestId: '',
    selfId: 'user-b',
    people: [
      { id: 'user-b', name: 'B', avatar: '', bio: '', location: '' },
      { id: 'user-d', name: 'Stranger D', avatar: '', bio: '', location: '' },
    ],
    pageContacts: {},
    conversations: {},
    chatAccess: {},
    blocked: ['user-d'],
    relationships: { 'user-d': { status: 'NONE', friendshipId: null, blocked: true } },
  });
  assert.equal(blockerView.kind, 'contact');
  assert.equal(blockerView.access, 'blocked');
  assert.equal(blockerView.anonymousBlocked, false);

  const missing = resolveChatTarget({
    name: 'nonexistent-user',
    requestId: '',
    selfId: 'user-a',
    people: [{ id: 'user-a', name: 'A', avatar: '', bio: '', location: '' }],
    pageContacts: {},
    conversations: {},
    chatAccess: {},
    blocked: [],
    relationships: {},
  });
  assert.equal(missing.kind, 'not-found');

  const page = resolveChatTarget({
    name: 'page-1',
    requestId: '',
    selfId: 'user-a',
    people: [{ id: 'user-a', name: 'A', avatar: '', bio: '', location: '' }],
    pageContacts: { 'page-1': { id: 'page-1', name: 'Quán Cà Phê', avatar: '', bio: '', location: '' } },
    conversations: {},
    chatAccess: { 'page-1': 'open' },
    blocked: [],
    relationships: {},
  });
  assert.equal(page.kind, 'contact');
  assert.equal(page.isPage, true);
  assert.equal(page.access, 'open');
});

test('PB-41 AC2: 400/403/409 errors map to clear Vietnamese explanations and inline field errors', () => {
  const err400 = placeLinkedErrorMessage('VALIDATION_ERROR', undefined, 400, { content: 'Nội dung quá ngắn' });
  assert.match(err400 || '', /VALIDATION_ERROR/);
  assert.match(err400 || '', /Nội dung quá ngắn/);

  const raw400 = placeLinkedErrorMessage(undefined, undefined, 400);
  assert.match(raw400 || '', /HTTP 400/);

  const raw403 = placeLinkedErrorMessage('FORBIDDEN', undefined, 403);
  assert.match(raw403 || '', /FORBIDDEN/);
  assert.match(placeLinkedErrorMessage(undefined, undefined, 403) || '', /HTTP 403/);

  const raw409 = placeLinkedErrorMessage(undefined, undefined, 409);
  assert.match(raw409 || '', /HTTP 409/);

  assert.deepEqual(
    mapPostFieldErrors({
      content: 'Thiếu nội dung',
      placeId: 'Địa điểm không hợp lệ',
      'review.authorScore': 'Điểm từ 1 đến 5',
      'review.attributes': 'Thuộc tính không hợp lệ',
    }),
    {
      content: 'Thiếu nội dung',
      target: 'Địa điểm không hợp lệ',
      score: 'Điểm từ 1 đến 5',
      attributes: 'Thuộc tính không hợp lệ',
    },
  );
});

test('PB-41 AC3: placeWriteBlockedReason matches backend PlaceWriteGuard rules', () => {
  assert.match(placeWriteBlockedReason('PERMANENTLY_CLOSED', 'SHARE') || '', /đóng cửa vĩnh viễn/);
  assert.match(placeWriteBlockedReason('PERMANENTLY_CLOSED', 'REVIEW') || '', /đóng cửa vĩnh viễn/);
  assert.match(placeWriteBlockedReason('RELOCATED', 'SHARE') || '', /chuyển đi/);
  assert.match(placeWriteBlockedReason('TEMPORARILY_CLOSED', 'REVIEW') || '', /tạm đóng cửa/);
  assert.equal(placeWriteBlockedReason('TEMPORARILY_CLOSED', 'SHARE'), null);
  assert.equal(placeWriteBlockedReason('ACTIVE', 'REVIEW'), null);
  assert.equal(placeWriteBlockedReason(undefined, 'SHARE'), null);
});

test('PB-41 AC3: ANONYMOUS_READ_ONLY, PERMANENTLY_CLOSED and OWNER_STATE lock disallowed UI actions and hide identity', () => {
  const anonPost = toPost(
    {
      postId: 'rev-anon',
      postType: 'REVIEW',
      author: null,
      authorDisplay: 'Người dùng ẩn danh',
      visibility: 'FRIENDS',
      placeId: 'place-1',
      publishStatus: 'PUBLISHED',
      accessMode: 'ANONYMOUS_READ_ONLY',
      content: 'Đánh giá bạn bè',
      permissions: { canViewAuthor: false, canReact: false, canComment: false, canRate: false },
    },
    [{ id: 'secret-user', name: 'Tên Bí Mật', avatar: '', bio: '', location: '' }],
    'viewer-1',
  );
  assert.equal(anonPost.authorId, '');
  assert.equal(anonPost.author, 'Người dùng ẩn danh');
  assert.equal(anonPost.own, false);
  const anonAccess = resolvePostPermissions(anonPost);
  assert.equal(anonAccess.anonymousReadOnly, true);
  assert.equal(anonAccess.canViewAuthor, false);
  assert.equal(anonAccess.canReact, false);
  assert.equal(anonAccess.canComment, false);
  assert.equal(anonAccess.canSave, false);
  assert.equal(anonAccess.canShare, false);

  const closedPost = {
    ...toPost(
      {
        postId: 'rev-closed',
        postType: 'REVIEW',
        author: { id: 'owner-1' },
        visibility: 'PUBLIC',
        placeId: 'place-closed',
        publishStatus: 'PUBLISHED',
        accessMode: 'FULL',
        content: 'Đánh giá cũ',
        permissions: { canViewAuthor: true, canReact: false, canComment: false, canRate: false },
      },
      [{ id: 'owner-1', name: 'Chủ bài', avatar: '', bio: '', location: '' }],
      'owner-1',
    ),
    placeBusinessStatus: 'PERMANENTLY_CLOSED',
  };
  const closedAccess = resolvePostPermissions(closedPost);
  assert.equal(closedAccess.canViewAuthor, true);
  assert.equal(closedAccess.canReact, false);
  assert.equal(closedAccess.canComment, false);
  assert.equal(closedAccess.canEdit, false);
  assert.equal(closedAccess.canChangeVisibility, false);
  assert.match(closedAccess.readOnlyReason || '', /đóng cửa vĩnh viễn/);

  const discardedOwner = toPost(
    {
      postId: 'rev-discarded',
      postType: 'REVIEW',
      visibility: 'PUBLIC',
      placeProposalId: 'prop-1',
      publishStatus: 'DISCARDED',
      accessMode: 'OWNER_STATE',
      discardReason: 'REVIEW_COOLDOWN',
      retryAt: '2026-12-25T10:00:00Z',
    },
    [{ id: 'owner-1', name: 'Chủ bài', avatar: '', bio: '', location: '' }],
    'owner-1',
  );
  const discardedAccess = resolvePostPermissions(discardedOwner);
  assert.equal(discardedAccess.ownerState, true);
  assert.equal(discardedAccess.canReact, false);
  assert.equal(discardedAccess.canComment, false);
  assert.equal(discardedAccess.canEdit, false);
  assert.match(discardedAccess.readOnlyReason || '', /30 ngày/);
});

test('PB-41 AC4: dedupeById removes duplicate IDs on refresh or pagination without reordering', () => {
  const items = [
    { postId: 'p-1', content: 'A' },
    { postId: 'p-2', content: 'B' },
    { postId: 'p-1', content: 'A dup' },
    { postId: 'p-3', content: 'C' },
    { postId: 'p-2', content: 'B dup' },
  ];
  assert.deepEqual(
    dedupeById(items, (item) => item.postId).map((item) => item.postId),
    ['p-1', 'p-2', 'p-3'],
  );
});

test('PB-41 review: cached conversation with unavailable profile stays neutral unless blocked', () => {
  for (const access of [undefined, 'open']) {
    const resolved = resolveChatTarget({
      name: 'user-b', requestId: '', selfId: 'user-a', people: [], pageContacts: {},
      conversations: { 'user-b': { id: 'conv-1', participantId: 'user-b', unread: 0, messages: [] } },
      chatAccess: access ? { 'user-b': access } : {}, blocked: [], relationships: {},
    });
    assert.equal(resolved.kind, 'contact');
    assert.equal(resolved.anonymousBlocked, false);
    assert.equal(resolved.person.name, 'Cuộc trò chuyện');
    assert.equal(resolved.access, access);
  }
});
