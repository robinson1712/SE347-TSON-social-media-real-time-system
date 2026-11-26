import assert from 'node:assert/strict';
import { test } from 'node:test';

const {
  canViewPostByRelationship,
  filterFeedByRelationship,
  isAcceptedFriend,
  isBlockedRelation,
} = await import('../src/lib/relationships.ts');

const post = (id, authorId, audience, likes = 0) => ({
  id,
  authorId,
  author: authorId,
  text: id,
  theme: 'blue',
  time: '',
  likes,
  comments: [],
  audience,
  postType: 'SHARE',
  placeId: 'place-test',
});

test('AC1: pending or declined friend requests never count as accepted Friend or open SHARE FRIENDS', () => {
  const pendingSent = { b: { status: 'PENDING_SENT', friendshipId: 'f1', blocked: false } };
  const pendingReceived = { b: { status: 'PENDING_RECEIVED', friendshipId: 'f1', blocked: false } };
  const declined = { b: { status: 'NONE', friendshipId: null, blocked: false } };
  const accepted = { b: { status: 'FRIENDS', friendshipId: 'f1', blocked: false } };
  const friendsShare = post('p-friends', 'b', 'Friends');
  const publicShare = post('p-public', 'b', 'Public');

  for (const rel of [pendingSent, pendingReceived, declined]) {
    assert.equal(isAcceptedFriend('b', [], [], rel), false);
    assert.equal(canViewPostByRelationship(friendsShare, 'a', [], [], rel), false);
    assert.equal(canViewPostByRelationship(publicShare, 'a', [], [], rel), true);
  }
  assert.equal(isAcceptedFriend('b', ['b'], [], accepted), true);
  assert.equal(canViewPostByRelationship(friendsShare, 'a', ['b'], [], accepted), true);
});

test('AC2 & AC4: Follow-only or unfollowed non-friend reads PUBLIC, never SHARE FRIENDS, and is excluded from Friends feed filter', () => {
  const nonFriendRel = { b: { status: 'NONE', friendshipId: null, blocked: false } };
  const posts = [
    post('self-public', 'a', 'Public', 1),
    post('b-public', 'b', 'Public', 10),
    post('b-friends', 'b', 'Friends', 20),
    post('c-friends', 'c', 'Friends', 5),
  ];

  // Recents shows own + b PUBLIC + accepted friend c FRIENDS, never b SHARE FRIENDS.
  const recents = filterFeedByRelationship(posts, 'recents', 'a', ['c'], [], nonFriendRel);
  assert.deepEqual(recents.map(p => p.id), ['self-public', 'b-public', 'c-friends']);

  // Friends filter includes only self and accepted friends (never followed non-friend b).
  const friendsOnly = filterFeedByRelationship(posts, 'friends', 'a', ['c'], [], nonFriendRel);
  assert.deepEqual(friendsOnly.map(p => p.id), ['self-public', 'c-friends']);

  // Popular sorts only visible posts (b-friends stays excluded).
  const popular = filterFeedByRelationship(posts, 'popular', 'a', ['c'], [], nonFriendRel);
  assert.deepEqual(popular.map(p => p.id), ['b-public', 'c-friends', 'self-public']);
});

test('AC3: Block in either direction revokes Friend status and hides blocked author posts', () => {
  const publicShare = post('b-public', 'b', 'Public');
  const friendsShare = post('b-friends', 'b', 'Friends');
  const ownPost = post('a-own', 'a', 'Friends');

  // Case 1: A blocked B (in blocked list).
  assert.equal(isBlockedRelation('b', ['b'], {}), true);
  assert.equal(isAcceptedFriend('b', ['b'], ['b'], {}), false);
  assert.equal(canViewPostByRelationship(publicShare, 'a', ['b'], ['b'], {}), false);
  assert.equal(canViewPostByRelationship(friendsShare, 'a', ['b'], ['b'], {}), false);
  assert.equal(canViewPostByRelationship(ownPost, 'a', ['b'], ['b'], {}), true);

  // Case 2: B blocked A (reflected via relationships.b.blocked = true).
  const blockedByTarget = { b: { status: 'NONE', friendshipId: null, blocked: true } };
  assert.equal(isBlockedRelation('b', [], blockedByTarget), true);
  assert.equal(canViewPostByRelationship(publicShare, 'a', [], [], blockedByTarget), false);
  assert.equal(canViewPostByRelationship(friendsShare, 'a', [], [], blockedByTarget), false);
});
