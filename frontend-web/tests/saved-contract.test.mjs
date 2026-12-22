import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError } from '../src/lib/api-client.ts';
import {
  canSavePost,
  mapSavedError,
  orderSavedPosts,
  parseSavedItem,
  parseSavedItemList,
} from '../src/lib/saved-contract.ts';

test('parseSavedItem and parseSavedItemList keep only valid POST rows in recency order without duplicates', () => {
  assert.equal(parseSavedItem(null), null);
  assert.equal(parseSavedItem({ id: 's1', targetType: 'POST', targetId: '   ' }), null);
  assert.equal(parseSavedItem({ id: 's1', targetType: 'REEL', targetId: 'r1' }), null);
  assert.equal(parseSavedItem({ id: 's1', targetType: 'STORY', targetId: 'st1' }), null);

  const parsed = parseSavedItemList([
    { id: 's3', targetType: 'POST', targetId: 'post-3', createdAt: '2026-11-26T02:00:00Z' },
    { id: 's-reel', targetType: 'REEL', targetId: 'reel-1' },
    { id: 's1', targetType: 'POST', targetId: 'post-1', createdAt: '2026-11-26T01:00:00Z' },
    { id: 's3-dup', targetType: 'POST', targetId: 'post-3', createdAt: '2026-11-26T00:00:00Z' },
    { id: 's-blank', targetType: 'POST', targetId: '  ' },
  ]);

  assert.deepEqual(
    parsed.map(item => item.targetId),
    ['post-3', 'post-1'],
  );
  assert.equal(parsed[0].id, 's3');
});

test('canSavePost enforces auth, anonymous read-only block, and closed-place save vs unsave asymmetry', () => {
  assert.deepEqual(
    canSavePost({ authenticated: false, isSaved: false }),
    { allowed: false, action: 'save', reasonCode: 'UNAUTHENTICATED' },
  );
  assert.deepEqual(
    canSavePost({ authenticated: true, isSaved: false, anonymousReadOnly: true }),
    { allowed: false, action: 'save', reasonCode: 'ANONYMOUS_READ_ONLY' },
  );
  assert.deepEqual(
    canSavePost({ authenticated: true, isSaved: false, placeClosed: true }),
    { allowed: false, action: 'save', reasonCode: 'PLACE_CLOSED' },
  );
  assert.deepEqual(
    canSavePost({ authenticated: true, isSaved: true, placeClosed: true }),
    { allowed: true, action: 'unsave' },
  );
  assert.deepEqual(
    canSavePost({ authenticated: true, isSaved: false, placeClosed: false }),
    { allowed: true, action: 'save' },
  );
});

test('orderSavedPosts orders strictly newest-saved-first and drops unauthorized/missing posts', () => {
  const posts = [
    { id: 'post-1', text: 'One' },
    { id: 'post-2', text: 'Two' },
    { id: 'post-3', text: 'Three' },
  ];
  const ordered = orderSavedPosts(['post-3', 'ghost-revoked', 'post-1', 'post-3'], posts);
  assert.deepEqual(ordered.map(p => p.id), ['post-3', 'post-1']);
});

test('mapSavedError localizes 401, 403, 404, 409 PLACE_CLOSED, and generic errors in vi and en', () => {
  assert.match(mapSavedError(new ApiError('Unauthenticated', 401), 'vi'), /đăng nhập/i);
  assert.match(mapSavedError(new ApiError('Unauthenticated', 401), 'en'), /sign in/i);

  assert.match(mapSavedError(new ApiError('Forbidden', 403), 'vi'), /quyền/i);
  assert.match(mapSavedError(new ApiError('Forbidden', 403), 'en'), /permission/i);

  assert.match(mapSavedError(new ApiError('Not found', 404), 'vi'), /không tìm thấy|quyền/i);
  assert.match(mapSavedError(new ApiError('Not found', 404), 'en'), /not found|access/i);

  assert.match(mapSavedError(new ApiError('Closed', 409, 'PLACE_CLOSED'), 'vi'), /đóng cửa/i);
  assert.match(mapSavedError(new ApiError('PLACE_CLOSED: closed', 409), 'en'), /closed/i);

  assert.ok(mapSavedError(new Error('boom'), 'vi').length > 0);
  assert.ok(mapSavedError(new Error('boom'), 'en').length > 0);
});
