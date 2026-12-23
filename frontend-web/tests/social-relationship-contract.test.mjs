import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  mapRelationshipError,
  parseFollowStatus,
  parseFriendshipStatus,
  purgePostsAfterRelationshipChange,
  relationshipBadgeText,
} from '../src/lib/social-relationship-contract.ts';

test('parseFriendshipStatus & parseFollowStatus validate exact user-service contracts', () => {
  assert.deepEqual(parseFriendshipStatus({ status: 'PENDING_SENT', friendshipId: 'f-1' }), { status: 'PENDING_SENT', friendshipId: 'f-1' });
  assert.deepEqual(parseFriendshipStatus({ status: 'NONE', friendshipId: null }), { status: 'NONE', friendshipId: null });
  assert.equal(parseFriendshipStatus({ status: 'UNKNOWN', friendshipId: null }), null);
  assert.equal(parseFriendshipStatus({ status: 'PENDING_RECEIVED', friendshipId: null }), null);
  assert.deepEqual(parseFollowStatus({ following: true, followerCount: 3, followingCount: 2 }), { following: true, followerCount: 3, followingCount: 2 });
  assert.equal(parseFollowStatus({ following: 'yes' }), null);
});

test('AC1 / AT-08: Follow-only produces follow tone (never friend) and Blocked overrides all', () => {
  const followOnly = relationshipBadgeText({ friendship: { status: 'NONE', friendshipId: null }, following: true, blockedBySelf: false });
  assert.equal(followOnly.tone, 'follow');
  assert.match(followOnly.detail, /Công khai/i);

  const pendingFollow = relationshipBadgeText({ friendship: { status: 'PENDING_SENT', friendshipId: 'f-1' }, following: true, blockedBySelf: false });
  assert.equal(pendingFollow.tone, 'pending');

  const friend = relationshipBadgeText({ friendship: { status: 'FRIENDS', friendshipId: 'f-2' }, following: true, blockedBySelf: false });
  assert.equal(friend.tone, 'friend');

  const blocked = relationshipBadgeText({ friendship: { status: 'NONE', friendshipId: null }, following: false, blockedBySelf: true });
  assert.equal(blocked.tone, 'blocked');
});

test('AC2 / Review Focus #1: unfriend purges only FRIENDS posts of target; block purges all target posts from feed & profile cache', () => {
  const posts = [
    { id: 'p-pub', authorId: 'user-2', author: 'B', text: 'pub', theme: 'blue', time: '', likes: 0, comments: [], audience: 'Public' },
    { id: 'p-fr', authorId: 'user-2', author: 'B', text: 'friends', theme: 'blue', time: '', likes: 0, comments: [], audience: 'Friends' },
    { id: 'p-other', authorId: 'user-3', author: 'C', text: 'other', theme: 'blue', time: '', likes: 0, comments: [], audience: 'Friends' },
  ];
  const base = { posts, feedIds: ['p-pub', 'p-fr', 'p-other'], profilePostIds: { 'user-2': ['p-pub', 'p-fr'], 'user-3': ['p-other'] } };

  const afterUnfriend = purgePostsAfterRelationshipChange(base, 'user-2', 'unfriend');
  assert.deepEqual(afterUnfriend.posts.map(p => p.id), ['p-pub', 'p-other']);
  assert.deepEqual(afterUnfriend.feedIds, ['p-pub', 'p-other']);
  assert.deepEqual(afterUnfriend.profilePostIds['user-2'], ['p-pub']);

  const afterBlock = purgePostsAfterRelationshipChange(base, 'user-2', 'block');
  assert.deepEqual(afterBlock.posts.map(p => p.id), ['p-other']);
  assert.deepEqual(afterBlock.feedIds, ['p-other']);
  assert.deepEqual(afterBlock.profilePostIds['user-2'], []);
});

test('AC3 / AT-37: mapRelationshipError translates block rejections cleanly across modules', () => {
  const blockErr = Object.assign(new Error('Cannot send a friend request; a block exists between these users'), { status: 409 });
  assert.match(mapRelationshipError(blockErr, 'friend'), /chặn/i);
  const chatBlocked = Object.assign(new Error('Blocked'), { status: 403 });
  assert.match(mapRelationshipError(chatBlocked, 'message'), /chặn|không thể gửi/i);

  const codedBlock = Object.assign(new Error('Denied'), { status: 403, code: 'USER_BLOCKED' });
  assert.match(mapRelationshipError(codedBlock, 'interact'), /đang có chặn giữa hai bên/i);
  const nestedCodedBlock = Object.assign(new Error('Denied'), { status: 409, cause: { code: 'RELATIONSHIP_BLOCKED' } });
  assert.match(mapRelationshipError(nestedCodedBlock, 'follow'), /đang có chặn giữa hai bên/i);
});

test('an already handled friend request reads as handled, not as the raw server status', async () => {
  const { isRequestAlreadyHandled, mapRelationshipError } = await import('../src/lib/social-relationship-contract.ts');
  const cause = Object.assign(new Error('Friend request is not pending: ACCEPTED'), { status: 409 });
  assert.equal(isRequestAlreadyHandled(cause), true);
  assert.equal(isRequestAlreadyHandled(Object.assign(new Error('Conflict'), { status: 409 })), false);
  const vi = mapRelationshipError(cause, 'friend', 'vi');
  const en = mapRelationshipError(cause, 'friend', 'en');
  assert.match(vi, /đã được xử lý/);
  assert.match(en, /already been handled/);
  assert.doesNotMatch(vi + en, /ACCEPTED|pending/i);
});
