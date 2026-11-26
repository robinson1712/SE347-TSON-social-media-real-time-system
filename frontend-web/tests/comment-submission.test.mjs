import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commentErrorMessage, commentTargetOwnerId, isOutcomeUnknown, UNKNOWN_OUTCOME_MESSAGE } from '../src/lib/comment-submission.ts';
import { toComment } from '../src/lib/adapters.ts';

class ApiError extends Error {
  constructor(message, status, code) { super(message); this.name = 'ApiError'; this.status = status; this.code = code; }
}

test('PB-64 bug 1: the owner comes from author.id on SHARE/REVIEW and authorId on legacy posts', () => {
  assert.equal(commentTargetOwnerId({ postId: 'p1', author: { id: 'owner-a' } }), 'owner-a');
  assert.equal(commentTargetOwnerId({ id: 'p2', authorId: 'owner-b' }), 'owner-b');
  assert.equal(commentTargetOwnerId({ postId: 'p3', author: null }), undefined);
});

test('PB-64 AC6: a lost response or 5xx is an unknown outcome; definitive answers are not', () => {
  assert.equal(isOutcomeUnknown(new ApiError('offline', 0)), true);
  assert.equal(isOutcomeUnknown(new ApiError('bad gateway', 502)), true);
  assert.equal(isOutcomeUnknown(new TypeError('Failed to fetch')), true);
  assert.equal(isOutcomeUnknown(new ApiError('denied', 403, 'PERMISSION_DENIED')), false);
  assert.equal(isOutcomeUnknown(new ApiError('closed', 409, 'PLACE_CLOSED')), false);
  const changed = new Error('session'); changed.name = 'SessionChangedError';
  assert.equal(isOutcomeUnknown(changed), false);
});

test('PB-64 AC6: an unknown outcome never reads as success and asks the user to compare first', () => {
  const message = commentErrorMessage(new ApiError('offline', 0));
  assert.equal(message, UNKNOWN_OUTCOME_MESSAGE);
  assert.doesNotMatch(message, /thành công|đã lưu/i);
  assert.match(message, /tải lại/);
});

test('PB-64 AC2/AC5: refusals are explained by their stable code', () => {
  assert.match(commentErrorMessage(new ApiError('x', 409, 'PLACE_CLOSED')), /đóng cửa vĩnh viễn/);
  assert.match(commentErrorMessage(new ApiError('x', 403, 'PERMISSION_DENIED')), /không có quyền/);
  assert.match(commentErrorMessage(new ApiError('x', 404)), /không còn tồn tại/);
  assert.equal(commentErrorMessage(new ApiError('content must not be blank', 400)), 'content must not be blank');
});

test('PB-64 AC3: an anonymous comment shows no identity even if a matching profile is cached', () => {
  const people = [{ id: 'friend-1', name: 'Bạn A' }];
  const anonymous = toComment({ id: 'c1', authorDisplay: 'Người dùng ẩn danh', content: 'hi', createdAt: '2026-11-20T00:00:00Z' }, people);
  assert.equal(anonymous.authorId, undefined);
  assert.equal(anonymous.author, 'Người dùng ẩn danh');
  const named = toComment({ id: 'c2', authorId: 'friend-1', content: 'hi', createdAt: '2026-11-20T00:00:00Z', parentCommentId: 'c1' }, people);
  assert.equal(named.author, 'Bạn A');
  assert.equal(named.parentId, 'c1');
});
