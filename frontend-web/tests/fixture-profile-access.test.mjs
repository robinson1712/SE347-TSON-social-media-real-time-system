import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { createFixture } from './backend-fixture.mjs';

let fixture;
let origin;

async function call(path, { body, token, method = 'GET', idempotencyKey } = {}) {
  const headers = {
    ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    ...(token === undefined ? {} : { Authorization: `Bearer ${token}` }),
    ...(idempotencyKey === undefined ? {} : { 'Idempotency-Key': idempotencyKey }),
  };
  const response = await fetch(origin + path, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { response, payload: await response.json() };
}

async function seedPlaceAndPosts() {
  const seed = await call('/__test/seed-place', {
    method: 'POST',
    body: {
      place: {
        id: 'place-1',
        name: 'Cà phê Góc Sân',
        primaryCategoryId: 'cafe',
        secondaryCategoryIds: [],
        businessStatus: 'ACTIVE',
        recordStatus: 'ACTIVE',
        location: { address: '227 Nguyễn Văn Cừ', latitude: 10.77, longitude: 106.66 },
      },
    },
  });
  assert.equal(seed.response.status, 200);

  const share = await call('/api/posts', {
    method: 'POST',
    token: 'access-user-1',
    idempotencyKey: 'key-friends-share-1',
    body: {
      postType: 'SHARE',
      visibility: 'FRIENDS',
      placeId: 'place-1',
      content: 'Chia sẻ bạn bè tại Góc Sân',
    },
  });
  assert.equal(share.response.status, 201);

  const review = await call('/api/posts', {
    method: 'POST',
    token: 'access-user-1',
    idempotencyKey: 'key-friends-review-1',
    body: {
      postType: 'REVIEW',
      visibility: 'FRIENDS',
      placeId: 'place-1',
      content: 'Đánh giá bạn bè tại Góc Sân',
      review: { authorScore: 5 },
    },
  });
  assert.equal(review.response.status, 201);

  return {
    friendsShareId: share.payload.data.postId,
    friendsReviewId: review.payload.data.postId,
  };
}

before(async () => {
  fixture = createFixture({ port: 0 });
  await fixture.listen();
  origin = 'http://127.0.0.1:' + fixture.server.address().port;
});

after(async () => fixture.close());

beforeEach(async () => {
  const { response } = await call('/__test/reset', { method: 'POST', body: {} });
  assert.equal(response.status, 200);
});

test('4th stranger account exists cleanly with no relationship to user-1 on reset', async () => {
  const login = await call('/api/auth/login', {
    method: 'POST',
    body: { email: 'stranger@example.test', password: 'Passw0rd!test' },
  });
  assert.equal(login.response.status, 200);
  assert.deepEqual(login.payload.data, {
    accountId: 'user-4',
    email: 'stranger@example.test',
    accessToken: 'access-user-4',
    refreshToken: 'refresh-user-4',
  });

  const me = await call('/api/auth/me', { token: 'access-user-4' });
  assert.equal(me.response.status, 200);
  assert.deepEqual(me.payload.data.roles, ['USER']);

  const profile = await call('/api/users/me', { token: 'access-user-4' });
  assert.equal(profile.response.status, 200);
  assert.equal(profile.payload.data.id, 'user-4');
  assert.equal(profile.payload.data.fullName, 'Người Lạ Kiểm Thử');

  const friendship = await call('/api/users/user-1/friendship-status', { token: 'access-user-4' });
  assert.equal(friendship.payload.data.status, 'NONE');

  const follow = await call('/api/users/user-1/follow-status', { token: 'access-user-4' });
  assert.equal(follow.payload.data.following, false);

  const blocked = await call('/api/users/me/blocked', { token: 'access-user-4' });
  assert.equal(blocked.payload.data.content.length, 0);
});

test('PUT /api/users/me persists full profile fields, rejects blank dob/gender with 400, and updates avatar/cover', async () => {
  const blankDob = await call('/api/users/me', {
    method: 'PUT',
    token: 'access-user-1',
    body: { fullName: 'Thiên Sơn', dob: '' },
  });
  assert.equal(blankDob.response.status, 400);

  const blankGender = await call('/api/users/me', {
    method: 'PUT',
    token: 'access-user-1',
    body: { fullName: 'Thiên Sơn', gender: '' },
  });
  assert.equal(blankGender.response.status, 400);

  const updated = await call('/api/users/me', {
    method: 'PUT',
    token: 'access-user-1',
    body: {
      fullName: 'Thiên Sơn Mới',
      bio: 'Kỹ sư phần mềm',
      location: 'Đà Nẵng',
      workplace: 'VibeSocial Labs',
      dob: '2001-08-19',
      gender: 'MALE',
      readReceiptsEnabled: false,
    },
  });
  assert.equal(updated.response.status, 200);
  assert.equal(updated.payload.data.dob, '2001-08-19');
  assert.equal(updated.payload.data.gender, 'MALE');
  assert.equal(updated.payload.data.workplace, 'VibeSocial Labs');
  assert.equal(updated.payload.data.readReceiptsEnabled, false);

  const avatar = await call('/api/users/me/avatar', {
    method: 'PUT',
    token: 'access-user-1',
    body: { mediaUrl: `${origin}/media/AVATAR/user-1/new-avatar.png` },
  });
  assert.equal(avatar.response.status, 200);
  assert.equal(avatar.payload.data.avatarUrl, `${origin}/media/AVATAR/user-1/new-avatar.png`);

  const cover = await call('/api/users/me/cover', {
    method: 'PUT',
    token: 'access-user-1',
    body: { mediaUrl: `${origin}/media/COVER/user-1/new-cover.png` },
  });
  assert.equal(cover.response.status, 200);
  assert.equal(cover.payload.data.coverUrl, `${origin}/media/COVER/user-1/new-cover.png`);

  const reload = await call('/api/users/me', { token: 'access-user-1' });
  assert.equal(reload.payload.data.workplace, 'VibeSocial Labs');
  assert.equal(reload.payload.data.dob, '2001-08-19');
  assert.equal(reload.payload.data.gender, 'MALE');
  assert.equal(reload.payload.data.readReceiptsEnabled, false);
  assert.equal(reload.payload.data.avatarUrl, `${origin}/media/AVATAR/user-1/new-avatar.png`);
  assert.equal(reload.payload.data.coverUrl, `${origin}/media/COVER/user-1/new-cover.png`);
});

test('direct GET /api/posts/{id} enforces 6-role matrix matching PlaceLinkedPostService.read while preserving legacy PRIVATE bypass', async () => {
  const { friendsShareId, friendsReviewId } = await seedPlaceAndPosts();

  // Make user-3 a follow-only viewer (decline pending request, follow user-1)
  const decline = await call('/api/users/friend-requests/friendship-1/decline', {
    method: 'PUT',
    token: 'access-user-3',
  });
  assert.equal(decline.response.status, 200);
  const follow = await call('/api/users/user-1/follow', {
    method: 'POST',
    token: 'access-user-3',
  });
  assert.equal(follow.response.status, 200);

  // Legacy PRIVATE post (non-typed) must keep metadata readable to unblocked non-owner for test_connected_private_media.py
  const legacyPrivate = await call('/api/posts', {
    method: 'POST',
    token: 'access-user-1',
    body: { content: 'Legacy private metadata', privacy: 'PRIVATE' },
  });
  assert.equal(legacyPrivate.response.status, 201);
  const legacyCheck = await call(`/api/posts/${legacyPrivate.payload.data.id}`, { token: 'access-user-2' });
  assert.equal(legacyCheck.response.status, 200);

  for (const postId of [friendsShareId, friendsReviewId]) {
    // Owner -> 200
    const ownerRes = await call(`/api/posts/${postId}`, { token: 'access-user-1' });
    assert.equal(ownerRes.response.status, 200);

    // Friend -> 200
    const friendRes = await call(`/api/posts/${postId}`, { token: 'access-user-2' });
    assert.equal(friendRes.response.status, 200);

    // Follow-only -> 404 RESOURCE_NOT_FOUND
    const followRes = await call(`/api/posts/${postId}`, { token: 'access-user-3' });
    assert.equal(followRes.response.status, 404);
    assert.equal(followRes.payload.code, 'RESOURCE_NOT_FOUND');
    assert.equal(followRes.payload.message, 'Post not found');

    // Stranger -> 404 RESOURCE_NOT_FOUND
    const strangerRes = await call(`/api/posts/${postId}`, { token: 'access-user-4' });
    assert.equal(strangerRes.response.status, 404);
    assert.equal(strangerRes.payload.code, 'RESOURCE_NOT_FOUND');
    assert.equal(strangerRes.payload.message, 'Post not found');

    // Guest -> 404 RESOURCE_NOT_FOUND
    const guestRes = await call(`/api/posts/${postId}`);
    assert.equal(guestRes.response.status, 404);
    assert.equal(guestRes.payload.code, 'RESOURCE_NOT_FOUND');
    assert.equal(guestRes.payload.message, 'Post not found');
  }

  // Guest auth boundaries remain 401
  assert.equal((await call('/api/users/user-1')).response.status, 401);
  assert.equal((await call('/api/posts/author/user-1')).response.status, 401);
  assert.equal((await call('/api/posts/post-2')).response.status, 401);

  // Block user-2 -> user-2 denied on both typed FRIENDS posts and public legacy post
  const block = await call('/api/users/user-2/block', { method: 'POST', token: 'access-user-1' });
  assert.equal(block.response.status, 200);

  for (const postId of [friendsShareId, friendsReviewId, 'post-2']) {
    const blockedRes = await call(`/api/posts/${postId}`, { token: 'access-user-2' });
    assert.equal(blockedRes.response.status, 404);
    assert.equal(blockedRes.payload.code, 'RESOURCE_NOT_FOUND');
    assert.equal(blockedRes.payload.message, 'Post not found');
  }
});

test('GET /api/places/{id}/posts returns FRIENDS REVIEW only as ANONYMOUS_READ_ONLY for follow-only, stranger, and guest, never FRIENDS SHARE, and hides all author posts from blocked viewer', async () => {
  const { friendsShareId, friendsReviewId } = await seedPlaceAndPosts();

  await call('/api/users/friend-requests/friendship-1/decline', { method: 'PUT', token: 'access-user-3' });
  await call('/api/users/user-1/follow', { method: 'POST', token: 'access-user-3' });

  for (const token of ['access-user-3', 'access-user-4', undefined]) {
    const res = await call('/api/places/place-1/posts', { token });
    assert.equal(res.response.status, 200);
    const items = res.payload.data.content;
    assert.ok(!items.some(item => item.postId === friendsShareId), 'FRIENDS SHARE must never appear to non-friends');
    const review = items.find(item => item.postId === friendsReviewId);
    assert.ok(review, 'FRIENDS REVIEW must appear as ANONYMOUS_READ_ONLY');
    assert.equal(review.accessMode, 'ANONYMOUS_READ_ONLY');
    assert.equal(review.authorDisplay, 'Người dùng ẩn danh');
    assert.equal(review.author, null);
  }

  // Seed a PUBLIC place post too so we verify blocked viewer receives zero posts (neither FRIENDS nor PUBLIC)
  const publicPlacePost = await call('/api/posts', {
    method: 'POST',
    token: 'access-user-1',
    idempotencyKey: 'key-public-share-1',
    body: {
      postType: 'SHARE',
      visibility: 'PUBLIC',
      placeId: 'place-1',
      content: 'Chia sẻ công khai tại Góc Sân',
    },
  });
  assert.equal(publicPlacePost.response.status, 201);
  const publicPlacePostId = publicPlacePost.payload.data.postId;

  const block = await call('/api/users/user-2/block', { method: 'POST', token: 'access-user-1' });
  assert.equal(block.response.status, 200);

  const blockedPlacePosts = await call('/api/places/place-1/posts', { token: 'access-user-2' });
  assert.equal(blockedPlacePosts.response.status, 200);
  const blockedItems = blockedPlacePosts.payload.data.content;
  assert.equal(blockedItems.length, 0);
  assert.ok(!blockedItems.some(item => [friendsShareId, friendsReviewId, publicPlacePostId].includes(item.postId)));
});
