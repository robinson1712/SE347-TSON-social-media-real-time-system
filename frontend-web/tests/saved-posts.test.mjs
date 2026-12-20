import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError } from '../src/lib/api-client.ts';
import { canViewPostByRelationship } from '../src/lib/relationships.ts';
import {
  applyConfirmedSavedState,
  extractSavedPostIds,
  foldVietnamese,
  hasNextSavedPage,
  isSavedAccessRevoked,
  isSavedOutcomeUnknown,
  matchesSavedPostQuery,
  reconcileSavedIds,
  savedActionErrorMessage,
  savedListErrorMessage,
  selectVisibleSavedPosts,
} from '../src/lib/saved-posts.ts';

const post = (id, authorId, audience = 'Public') => ({
  id,
  authorId,
  author: authorId,
  text: `Content ${id}`,
  theme: 'blue',
  time: '',
  likes: 0,
  comments: [],
  audience,
  postType: 'SHARE',
  placeId: 'place-test',
});

test('PB-66 AC1/AC2: extractSavedPostIds keeps only unique POST targetIds in newest-first order', () => {
  const ids = extractSavedPostIds([
    { id: 's-1', targetType: 'POST', targetId: 'post-new' },
    { id: 's-2', targetType: 'COMMENT', targetId: 'comment-1' },
    { id: 's-3', targetType: 'POST', targetId: 'post-old' },
    { id: 's-4', targetType: 'POST', targetId: 'post-new' },
    { id: 's-5', targetType: 'POST', targetId: '   ' },
  ]);
  assert.deepEqual(ids, ['post-new', 'post-old']);
});

test('PB-66 AC2: applyConfirmedSavedState is idempotent for repeat save/unsave without duplicates', () => {
  const afterFirstSave = applyConfirmedSavedState(['post-old'], 'post-new', true);
  assert.deepEqual(afterFirstSave, ['post-new', 'post-old']);

  const afterRepeatSave = applyConfirmedSavedState(afterFirstSave, 'post-new', true);
  assert.deepEqual(afterRepeatSave, ['post-new', 'post-old']);

  const afterUnsave = applyConfirmedSavedState(afterRepeatSave, 'post-new', false);
  assert.deepEqual(afterUnsave, ['post-old']);

  const afterRepeatUnsave = applyConfirmedSavedState(afterUnsave, 'post-new', false);
  assert.deepEqual(afterRepeatUnsave, ['post-old']);
});

test('PB-66 AC4: reconcileSavedIds and selectVisibleSavedPosts drop revoked, deleted, unfriended and blocked posts', () => {
  const reconciled = reconcileSavedIds(['post-revoked', 'post-public', 'post-friends'], [
    { id: 'post-public' },
    { id: 'post-friends' },
  ]);
  assert.deepEqual(reconciled, ['post-public', 'post-friends']);

  const posts = [
    post('post-friends', 'author-b', 'Friends'),
    post('post-public', 'author-c', 'Public'),
    post('post-blocked', 'author-d', 'Public'),
  ];

  // While author-b is an ACCEPTED friend, post-friends and post-public both appear in saved order.
  const whileFriend = selectVisibleSavedPosts(
    ['post-friends', 'post-public', 'post-blocked'],
    posts,
    item => canViewPostByRelationship(item, 'viewer-a', ['author-b'], ['author-d'], {
      'author-b': { status: 'FRIENDS', friendshipId: 'f-1', blocked: false },
      'author-d': { status: 'NONE', friendshipId: null, blocked: true },
    }),
  );
  assert.deepEqual(whileFriend.map(item => item.id), ['post-friends', 'post-public']);

  // After unfriend, post-friends disappears immediately even if still present in memory.
  const afterUnfriend = selectVisibleSavedPosts(
    ['post-friends', 'post-public'],
    posts,
    item => canViewPostByRelationship(item, 'viewer-a', [], [], {
      'author-b': { status: 'NONE', friendshipId: null, blocked: false },
    }),
  );
  assert.deepEqual(afterUnfriend.map(item => item.id), ['post-public']);
});

test('PB-66 AC3/AC5: error classification and messages never claim fake success on network or permission failure', () => {
  const networkDrop = new ApiError('Network dropped', 0);
  assert.equal(isSavedOutcomeUnknown(networkDrop), true);
  assert.equal(isSavedAccessRevoked(networkDrop), false);
  const saveNetMsg = savedActionErrorMessage(networkDrop, true);
  assert.match(saveNetMsg, /Mất kết nối/);
  assert.doesNotMatch(saveNetMsg, /thành công/i);

  const forbidden = new ApiError('Denied', 403, 'PERMISSION_DENIED');
  assert.equal(isSavedAccessRevoked(forbidden), true);
  assert.equal(isSavedOutcomeUnknown(forbidden), false);
  assert.match(savedActionErrorMessage(forbidden, true), /không có quyền/i);

  const notFound = new ApiError('Deleted', 404);
  assert.equal(isSavedAccessRevoked(notFound), true);
  assert.match(savedActionErrorMessage(notFound, true), /không còn tồn tại/i);

  const server500 = new ApiError('Internal error', 500);
  assert.equal(isSavedOutcomeUnknown(server500), true);
  assert.equal(savedActionErrorMessage(server500, false), 'Internal error');

  const proxyDrop = new ApiError('API không trả JSON (HTTP 500). Kiểm tra gateway/proxy.', 500);
  assert.equal(isSavedOutcomeUnknown(proxyDrop), true);
  assert.match(savedActionErrorMessage(proxyDrop, false), /Mất kết nối/);
  assert.doesNotMatch(savedActionErrorMessage(proxyDrop, false), /thành công/i);

  const unavailable503 = new ApiError('Unable to verify saved item visibility right now; please retry', 503);
  assert.equal(savedListErrorMessage(unavailable503), 'Chưa tải được danh sách đã lưu, vui lòng thử lại.');
  assert.equal(savedListErrorMessage(networkDrop), 'Chưa tải được danh sách đã lưu, vui lòng thử lại.');
  assert.match(savedListErrorMessage(new ApiError('Unauthorized', 401)), /đăng nhập lại/i);

  assert.equal(hasNextSavedPage({ last: false, totalPages: 2 }, 0), true);
  assert.equal(hasNextSavedPage({ last: true, totalPages: 2 }, 1), false);
  assert.equal(hasNextSavedPage({ totalPages: 2 }, 0), true);
  assert.equal(hasNextSavedPage({ totalPages: 2 }, 1), false);
});

test('foldVietnamese and matchesSavedPostQuery match Vietnamese diacritics including đ/Đ', () => {
  assert.equal(foldVietnamese('Quán Cà Phê Đẹp ở Đà Lạt'), 'quan ca phe dep o da lat');
  assert.equal(foldVietnamese('Đường Điện Biên Phủ'), 'duong dien bien phu');

  const sample = {
    ...post('p-vi', 'u-1'),
    author: 'Nguyễn Minh Đức',
    text: 'Cà phê trứng rất ngon ở phố cổ',
    location: 'Quán Giảng, Hoàn Kiếm',
  };
  assert.equal(matchesSavedPostQuery(sample, 'ca phe trung'), true);
  assert.equal(matchesSavedPostQuery(sample, 'minh duc'), true);
  assert.equal(matchesSavedPostQuery(sample, 'hoan kiem'), true);
  assert.equal(matchesSavedPostQuery(sample, '   '), true);
  assert.equal(matchesSavedPostQuery(sample, 'bun bo hue'), false);
});
