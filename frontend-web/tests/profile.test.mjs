import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toPerson } from '../src/lib/adapters.ts';
import { createFixture } from './backend-fixture.mjs';

const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aNioAAAAASUVORK5CYII=', 'base64');

async function startFixture(t) {
  const fixture = createFixture({ port: 0 });
  await fixture.listen();
  const baseUrl = `http://127.0.0.1:${fixture.server.address().port}`;
  t.after(() => fixture.close());
  async function call(path, { method = 'GET', token, body, headers = {} } = {}) {
    const res = await fetch(baseUrl + path, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json();
    return { status: res.status, json };
  }
  async function upload(token, purpose, filename = 'pic.png', contentType = 'image/png') {
    const boundary = 'pb63-unit-boundary';
    const payload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`),
      pngBytes,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const res = await fetch(`${baseUrl}/api/media/upload?purpose=${purpose}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': `multipart/form-data; boundary=${boundary}` },
      body: payload,
    });
    return { status: res.status, json: await res.json() };
  }
  return { fixture, baseUrl, call, upload };
}

test('PB-63 AC1: toPerson keeps owner-only fields when present and leaves them undefined on public profiles', () => {
  const own = toPerson({
    id: 'user-1',
    fullName: 'Thiên Sơn',
    bio: 'Bio',
    location: 'TP.HCM',
    workplace: 'UIT',
    gender: 'MALE',
    dob: '2000-01-01',
    readReceiptsEnabled: false,
  });
  assert.equal(own.dob, '2000-01-01');
  assert.equal(own.readReceiptsEnabled, false);
  assert.equal(own.workplace, 'UIT');
  assert.equal(own.gender, 'MALE');

  const other = toPerson({
    id: 'user-2',
    fullName: 'Bạn Kiểm Thử',
    bio: 'Public bio',
    location: 'Hà Nội',
  });
  assert.equal(other.dob, undefined);
  assert.equal(other.readReceiptsEnabled, undefined);
});

test('PB-63 AC1–AC4: profile contract enforces owner-only fields, auth isolation, atomic validation and media ownership', async t => {
  const { call, upload } = await startFixture(t);

  // AC1: Owner sees dob & readReceiptsEnabled; non-owner response omits both keys.
  const ownProfile = await call('/api/users/me', { token: 'access-user-1' });
  assert.equal(ownProfile.status, 200);
  assert.equal(ownProfile.json.data.dob, '2000-01-01');
  assert.equal(ownProfile.json.data.readReceiptsEnabled, true);

  const otherProfile = await call('/api/users/user-2', { token: 'access-user-1' });
  assert.equal(otherProfile.status, 200);
  assert.equal(Object.hasOwn(otherProfile.json.data, 'dob'), false);
  assert.equal(Object.hasOwn(otherProfile.json.data, 'readReceiptsEnabled'), false);

  // AC3: Guest update gets 401; B updating /api/users/me never mutates A.
  const guestPut = await call('/api/users/me', { method: 'PUT', body: { fullName: 'Guest' } });
  assert.equal(guestPut.status, 401);
  const bPut = await call('/api/users/me', { method: 'PUT', token: 'access-user-2', body: { fullName: 'B Mới' } });
  assert.equal(bPut.status, 200);
  assert.equal(bPut.json.data.id, 'user-2');
  const aCheck = await call('/api/users/me', { token: 'access-user-1' });
  assert.equal(aCheck.json.data.fullName, 'Thiên Sơn');

  // AC4: Future DOB rejected atomically without partial write; foreign media rejected 403.
  const badUpdate = await call('/api/users/me', {
    method: 'PUT',
    token: 'access-user-1',
    body: { fullName: 'Không được lưu', dob: '2999-01-01' },
  });
  assert.equal(badUpdate.status, 400);
  assert.equal((await call('/api/users/me', { token: 'access-user-1' })).json.data.fullName, 'Thiên Sơn');

  const user2Avatar = await upload('access-user-2', 'AVATAR', 'b.png');
  assert.equal(user2Avatar.status, 200);
  const stealAvatar = await call('/api/users/me/avatar', {
    method: 'PUT',
    token: 'access-user-1',
    body: { mediaId: user2Avatar.json.data.id, mediaUrl: user2Avatar.json.data.url },
  });
  assert.equal(stealAvatar.status, 403);

  const user1PostImage = await upload('access-user-1', 'POST', 'post.png');
  const wrongPurpose = await call('/api/users/me/avatar', {
    method: 'PUT',
    token: 'access-user-1',
    body: { mediaId: user1PostImage.json.data.id, mediaUrl: user1PostImage.json.data.url },
  });
  assert.equal(wrongPurpose.status, 400);

  const user1Avatar = await upload('access-user-1', 'AVATAR', 'a.png');
  const ownAvatarOk = await call('/api/users/me/avatar', {
    method: 'PUT',
    token: 'access-user-1',
    body: { mediaId: user1Avatar.json.data.id, mediaUrl: user1Avatar.json.data.url },
  });
  assert.equal(ownAvatarOk.status, 200);
  assert.equal(ownAvatarOk.json.data.avatarUrl, user1Avatar.json.data.url);
});

test('PB-63 AC5 & AC6: Follow never grants FRIENDS access, Place exposes REVIEW FRIENDS anonymously, and Block hides profile', async t => {
  const { call } = await startFixture(t);

  // User 1 creates REVIEW FRIENDS and SHARE FRIENDS at place-test.
  const reviewCreated = await call('/api/posts', {
    method: 'POST',
    token: 'access-user-1',
    headers: { 'Idempotency-Key': 'pb63-review-friends' },
    body: { postType: 'REVIEW', visibility: 'FRIENDS', placeId: 'place-test', content: 'Review bạn bè', review: { authorScore: 5 } },
  });
  assert.equal(reviewCreated.status, 201);
  const shareCreated = await call('/api/posts', {
    method: 'POST',
    token: 'access-user-1',
    headers: { 'Idempotency-Key': 'pb63-share-friends' },
    body: { postType: 'SHARE', visibility: 'FRIENDS', placeId: 'place-test', content: 'Share bạn bè' },
  });
  assert.equal(shareCreated.status, 201);

  // Outsider user-3 follows user-1 (NOT accepted friend).
  const follow = await call('/api/users/user-1/follow', { method: 'POST', token: 'access-user-3' });
  assert.equal(follow.status, 200);

  // AC6: Profile of user-1 seen by follower user-3 must NOT contain REVIEW FRIENDS or SHARE FRIENDS.
  const authorPosts = await call('/api/posts/author/user-1', { token: 'access-user-3' });
  assert.equal(authorPosts.status, 200);
  const ids = authorPosts.json.data.content.map(p => p.id);
  assert.ok(!ids.includes(reviewCreated.json.data.postId));
  assert.ok(!ids.includes(shareCreated.json.data.postId));

  // AC6: Place page seen by follower user-3 shows REVIEW FRIENDS as ANONYMOUS_READ_ONLY without authorId/mediaUrls.
  const placeReviews = await call('/api/places/place-test/posts?postType=REVIEW', { token: 'access-user-3' });
  assert.equal(placeReviews.status, 200);
  const anon = placeReviews.json.data.content.find(p => p.postId === reviewCreated.json.data.postId);
  assert.ok(anon);
  assert.equal(anon.accessMode, 'ANONYMOUS_READ_ONLY');
  assert.equal(anon.author, null);
  assert.equal(anon.authorDisplay, 'Người dùng ẩn danh');
  assert.equal(Object.hasOwn(anon, 'authorId'), false);
  assert.equal(Object.hasOwn(anon, 'mediaUrls'), false);
  assert.deepEqual(anon.permissions, { canViewAuthor: false, canReact: false, canComment: false, canRate: false });

  // SHARE FRIENDS must NOT appear at Place for follower user-3.
  const placeAll = await call('/api/places/place-test/posts', { token: 'access-user-3' });
  assert.ok(!placeAll.json.data.content.some(p => p.postId === shareCreated.json.data.postId));

  // AC5: User 1 blocks user-3 -> profile read returns 403, follow returns 409, follow-status returns following=false, author posts empty.
  const block = await call('/api/users/user-3/block', { method: 'POST', token: 'access-user-1' });
  assert.equal(block.status, 200);
  assert.equal((await call('/api/users/user-1', { token: 'access-user-3' })).status, 403);
  assert.equal((await call('/api/users/user-1/follow', { method: 'POST', token: 'access-user-3' })).status, 409);
  const followStatusBlocked = await call('/api/users/user-1/follow-status', { token: 'access-user-3' });
  assert.equal(followStatusBlocked.status, 200);
  assert.equal(followStatusBlocked.json.data.following, false);
  assert.deepEqual((await call('/api/posts/author/user-1', { token: 'access-user-3' })).json.data.content, []);
});
