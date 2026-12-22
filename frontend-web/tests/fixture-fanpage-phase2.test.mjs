import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { createFixture } from './backend-fixture.mjs';

let fixture;
let origin;

async function call(path, { body, token, method = 'GET', idempotencyKey, fanpageHeader } = {}) {
  const headers = {
    ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    ...(token === undefined ? {} : { Authorization: `Bearer ${token}` }),
    ...(idempotencyKey === undefined ? {} : { 'Idempotency-Key': idempotencyKey }),
    ...(fanpageHeader === undefined ? {} : { 'X-Fanpage-Id': fanpageHeader }),
  };
  const response = await fetch(origin + path, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const payload = await response.json().catch(() => null);
  return { response, payload };
}

before(async () => {
  fixture = createFixture({ port: 0 });
  await fixture.listen();
  const address = fixture.server.address();
  origin = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await fixture.close();
});

beforeEach(() => {
  fixture.reset();
});

async function seedVerifiedBranch() {
  const upload = {
    id: 'media-1',
    url: `${origin}/media/PAGE/user-1/upload-branch.png`,
    purpose: 'PAGE',
    ownerId: 'user-1',
    contentType: 'image/png',
    sizeBytes: 120,
    createdAt: new Date().toISOString(),
  };
  fixture.state.uploads.push(upload);
  fixture.state.places.push({
    id: 'pl-1',
    name: 'Roastery Flagship',
    primaryCategoryId: 'cafe',
    secondaryCategoryIds: [],
    businessStatus: 'ACTIVE',
    recordStatus: 'ACTIVE',
    location: { address: '123 Nguyễn Huệ', latitude: 10.77, longitude: 106.7 },
  });

  const pgRes = await call('/api/pages', {
    method: 'POST',
    token: 'access-user-1',
    body: { name: 'Roastery Official', category: 'Coffee' },
  });
  assert.equal(pgRes.response.status, 201);
  const pageId = pgRes.payload.data.id;

  const verRes = await call(`/api/pages/${pageId}/verifications`, {
    method: 'POST',
    token: 'access-user-1',
    body: {
      fanpageId: pageId,
      placeId: 'pl-1',
      businessCategory: 'cafe',
      evidence: [
        { mediaId: 'media-1', type: 'SPACE' },
        { mediaId: 'media-1', type: 'MENU' },
      ],
    },
  });
  assert.equal(verRes.response.status, 201);

  const approveRes = await call(`/api/fanpage-verifications/${verRes.payload.data.id}/decision`, {
    method: 'POST',
    token: 'access-admin-1',
    body: { action: 'APPROVE' },
  });
  assert.equal(approveRes.response.status, 200);

  return { pageId, placeId: 'pl-1', mediaId: 'media-1' };
}

test('SE214-42 parity: amenities, self-declared profile PUT/GET guards, CORS X-Fanpage-Id, admin self-leave, and owner transfer', async () => {
  // CORS preflight allows X-Fanpage-Id
  const preflight = await fetch(`${origin}/api/places/pl-1/posts`, {
    method: 'OPTIONS',
    headers: { Origin: 'http://127.0.0.1:3000', 'Access-Control-Request-Headers': 'X-Fanpage-Id,Authorization' },
  });
  assert.equal(preflight.status, 204);
  assert.match(String(preflight.headers.get('access-control-allow-headers') || ''), /X-Fanpage-Id/i);

  // Guest can fetch amenities
  const amenRes = await call('/api/amenities');
  assert.equal(amenRes.response.status, 200);
  assert.ok(Array.isArray(amenRes.payload.data) && amenRes.payload.data.length >= 10);

  // Unverified place has no official fanpage profile (404)
  fixture.state.places.push({
    id: 'pl-plain',
    name: 'Plain Spot',
    primaryCategoryId: 'cafe',
    secondaryCategoryIds: [],
    businessStatus: 'ACTIVE',
    recordStatus: 'ACTIVE',
    location: { address: '456 Le Loi', latitude: null, longitude: null },
  });
  const missingProf = await call('/api/places/pl-plain/fanpage-profile');
  assert.equal(missingProf.response.status, 404);

  const { pageId, placeId, mediaId } = await seedVerifiedBranch();

  // Forbidden canonical Place field mutation rejected with 403 CANONICAL_PLACE_FIELD_FORBIDDEN
  const canonicalBad = await call(`/api/pages/${pageId}/place-profile`, {
    method: 'PUT',
    token: 'access-user-1',
    body: { name: 'Hijacked', openingHours: {}, galleryImageIds: [], menuImageIds: [], catalogImageIds: [], menuItems: [], catalogItems: [], amenityIds: [] },
  });
  assert.equal(canonicalBad.response.status, 403);
  assert.equal(canonicalBad.payload.code, 'CANONICAL_PLACE_FIELD_FORBIDDEN');

  // Manager saves self-declared profile and guest reads it on place & page
  const putProf = await call(`/api/pages/${pageId}/place-profile`, {
    method: 'PUT',
    token: 'access-user-1',
    body: {
      openingHours: { mon: '07:30 - 22:00' },
      galleryImageIds: [mediaId],
      menuImageIds: [],
      catalogImageIds: [],
      menuItems: [{ name: 'Cold Brew', price: 55000, currency: 'VND', description: 'Slow steeped' }],
      catalogItems: [],
      amenityIds: ['wifi', 'parking'],
    },
  });
  assert.equal(putProf.response.status, 200);
  assert.equal(putProf.payload.data.dataSource, 'FANPAGE_SELF_DECLARED');
  assert.equal(putProf.payload.data.menuItems[0].name, 'Cold Brew');

  const guestPlaceProf = await call(`/api/places/${placeId}/fanpage-profile`);
  assert.equal(guestPlaceProf.response.status, 200);
  assert.equal(guestPlaceProf.payload.data.fanpageId, pageId);
  assert.deepEqual(guestPlaceProf.payload.data.amenityIds, ['wifi', 'parking']);

  // Admin management: add ADMIN (user-2), roster visibility, self-leave, post-leave 403, OWNER blocked from self-leave
  const addAdmin = await call(`/api/pages/${pageId}/admins`, {
    method: 'POST',
    token: 'access-user-1',
    body: { userId: 'user-2', role: 'ADMIN' },
  });
  assert.equal(addAdmin.response.status, 200);

  const rosterAsAdmin = await call(`/api/pages/${pageId}/admins`, { token: 'access-user-2' });
  assert.equal(rosterAsAdmin.response.status, 200);
  assert.equal(rosterAsAdmin.payload.data.length, 2);

  const rosterAsStranger = await call(`/api/pages/${pageId}/admins`, { token: 'access-user-4' });
  assert.equal(rosterAsStranger.response.status, 403);

  const ownerSelfLeave = await call(`/api/pages/${pageId}/admins/user-1`, { method: 'DELETE', token: 'access-user-1' });
  assert.equal(ownerSelfLeave.response.status, 400);

  const adminSelfLeave = await call(`/api/pages/${pageId}/admins/user-2`, { method: 'DELETE', token: 'access-user-2' });
  assert.equal(adminSelfLeave.response.status, 200);

  const nonMemberSelfLeave = await call(`/api/pages/${pageId}/admins/user-2`, { method: 'DELETE', token: 'access-user-2' });
  assert.equal(nonMemberSelfLeave.response.status, 403);

  const postLeaveRoster = await call(`/api/pages/${pageId}/admins`, { token: 'access-user-2' });
  assert.equal(postLeaveRoster.response.status, 403);

  // Platform System Admin transfers OWNER; non-admin gets 403
  const nonAdminTransfer = await call(`/api/pages/${pageId}/owner-transfer`, {
    method: 'POST',
    token: 'access-user-1',
    body: { newOwnerUserId: 'user-3', demotePreviousOwnerTo: 'ADMIN', reason: 'Nope' },
  });
  assert.equal(nonAdminTransfer.response.status, 403);

  const transfer = await call(`/api/pages/${pageId}/owner-transfer`, {
    method: 'POST',
    token: 'access-admin-1',
    body: { newOwnerUserId: 'user-3', demotePreviousOwnerTo: 'EDITOR', reason: 'Ops handover' },
  });
  assert.equal(transfer.response.status, 200);
  assert.equal(transfer.payload.data.previousOwnerId, 'user-1');
  assert.equal(transfer.payload.data.newOwnerId, 'user-3');
  assert.equal(transfer.payload.data.previousOwnerNewRole, 'EDITOR');
});

test('SE214-42 parity: actingFanpageId identity mode guards, 201 official replies, idempotency, and PLACE_CLOSED lock', async () => {
  const { pageId, placeId } = await seedVerifiedBranch();

  // Create a PUBLIC REVIEW by user-2, a non-friend FRIENDS REVIEW by user-4, and a FRIENDS SHARE by user-3 at pl-1
  const pubRev = await call('/api/posts', {
    method: 'POST',
    token: 'access-user-2',
    idempotencyKey: 'k-rev-pub',
    body: { postType: 'REVIEW', placeId, visibility: 'PUBLIC', content: 'Excellent latte!', review: { authorScore: 5 } },
  });
  assert.equal(pubRev.response.status, 201);
  const reviewId = pubRev.payload.data.postId;

  const friendsRev = await call('/api/posts', {
    method: 'POST',
    token: 'access-user-4',
    idempotencyKey: 'k-rev-fr',
    body: { postType: 'REVIEW', placeId, visibility: 'FRIENDS', content: 'Non-friend branch review!', review: { authorScore: 4 } },
  });
  assert.equal(friendsRev.response.status, 201);
  const friendsReviewId = friendsRev.payload.data.postId;

  const friendsShare = await call('/api/posts', {
    method: 'POST',
    token: 'access-user-3',
    idempotencyKey: 'k-shr-fr',
    body: { postType: 'SHARE', placeId, visibility: 'FRIENDS', content: 'Private friends hangout' },
  });
  assert.equal(friendsShare.response.status, 201);
  const friendsShareId = friendsShare.payload.data.postId;

  // Conflicting header & query param -> 400
  const conflictRes = await call(`/api/places/${placeId}/posts?actingFanpageId=${pageId}`, {
    token: 'access-user-1',
    fanpageHeader: 'page-other',
  });
  assert.equal(conflictRes.response.status, 400);

  // Guest using actingFanpageId -> 401
  const guestFp = await call(`/api/places/${placeId}/posts?actingFanpageId=${pageId}`);
  assert.equal(guestFp.response.status, 401);

  // Stranger using actingFanpageId -> 403
  const strangerFp = await call(`/api/places/${placeId}/posts?actingFanpageId=${pageId}`, { token: 'access-user-4' });
  assert.equal(strangerFp.response.status, 403);

  // Verified manager in Fanpage mode sees PUBLIC + upgraded non-friend FRIENDS REVIEW with canFanpageReply=true, canRate=false, hides FRIENDS SHARE
  const fpPosts = await call(`/api/places/${placeId}/posts?actingFanpageId=${pageId}`, { token: 'access-user-1' });
  assert.equal(fpPosts.response.status, 200);
  assert.equal(fpPosts.payload.data.content.some(p => p.postId === friendsShareId), false);
  const revItem = fpPosts.payload.data.content.find(p => p.postId === reviewId);
  assert.equal(revItem.permissions.canRate, false);
  assert.equal(revItem.permissions.canFanpageReply, true);
  const friendsRevItem = fpPosts.payload.data.content.find(p => p.postId === friendsReviewId);
  assert.equal(friendsRevItem?.accessMode, 'FULL', 'Mode.FANPAGE upgrades non-friend FRIENDS REVIEW to FULL');
  assert.equal(friendsRevItem?.permissions?.canReact, false);
  assert.equal(friendsRevItem?.permissions?.canRate, false);
  assert.equal(friendsRevItem?.permissions?.canFanpageReply, true);

  // Rating summary in Fanpage mode omits myScore and returns 200 (never 404) on non-friend FRIENDS REVIEW; guest 401 before lookup -> 404 -> 403
  const rsGuest = await call(`/api/reviews/${reviewId}/rating-summary?actingFanpageId=${pageId}`);
  assert.equal(rsGuest.response.status, 401);
  const rsMissing = await call(`/api/reviews/no-such-rev/rating-summary?actingFanpageId=${pageId}`, { token: 'access-user-1' });
  assert.equal(rsMissing.response.status, 404);
  const rsStranger = await call(`/api/reviews/${reviewId}/rating-summary?actingFanpageId=${pageId}`, { token: 'access-user-4' });
  assert.equal(rsStranger.response.status, 403);
  const rsManager = await call(`/api/reviews/${reviewId}/rating-summary?actingFanpageId=${pageId}`, { token: 'access-user-1' });
  assert.equal(rsManager.response.status, 200);
  assert.equal('myScore' in rsManager.payload.data, false);
  const rsFriendsManager = await call(`/api/reviews/${friendsReviewId}/rating-summary?actingFanpageId=${pageId}`, { token: 'access-user-1' });
  assert.equal(rsFriendsManager.response.status, 200);
  assert.equal('myScore' in rsFriendsManager.payload.data, false);

  // Prohibited mutations under X-Fanpage-Id -> 403
  const fpCreateRev = await call('/api/posts', {
    method: 'POST',
    token: 'access-user-1',
    fanpageHeader: pageId,
    idempotencyKey: 'k-fp-rev',
    body: { postType: 'REVIEW', placeId, visibility: 'PUBLIC', content: 'Self hype review', review: { authorScore: 5 } },
  });
  assert.equal(fpCreateRev.response.status, 403);
  assert.equal(fpCreateRev.payload.code, 'FANPAGE_REVIEW_FORBIDDEN');

  const fpRate = await call(`/api/reviews/${reviewId}/community-rating`, {
    method: 'PUT',
    token: 'access-user-1',
    fanpageHeader: pageId,
    idempotencyKey: 'k-fp-rate',
    body: { score: 5 },
  });
  assert.equal(fpRate.response.status, 403);
  assert.equal(fpRate.payload.code, 'PERMISSION_DENIED');

  // Official reply returns HTTP 201 and enforces Idempotency-Key
  const replyRes = await call(`/api/reviews/${reviewId}/fanpage-reply`, {
    method: 'POST',
    token: 'access-user-1',
    idempotencyKey: 'k-rep-1',
    body: { fanpageId: pageId, content: 'Thank you from Roastery!' },
  });
  assert.equal(replyRes.response.status, 201);
  assert.equal(replyRes.payload.data.official, true);
  assert.equal(replyRes.payload.data.fanpageName, 'Roastery Official');

  const reuseErr = await call(`/api/reviews/${reviewId}/fanpage-reply`, {
    method: 'POST',
    token: 'access-user-1',
    idempotencyKey: 'k-rep-1',
    body: { fanpageId: pageId, content: 'Different body' },
  });
  assert.equal(reuseErr.response.status, 409);
  assert.equal(reuseErr.payload.code, 'IDEMPOTENCY_KEY_REUSED');

  // Guests can list replies and see fanpageReplies on Place posts
  const listRep = await call(`/api/reviews/${reviewId}/fanpage-replies`);
  assert.equal(listRep.response.status, 200);
  assert.equal(listRep.payload.data.length, 1);

  const guestPosts = await call(`/api/places/${placeId}/posts`);
  assert.equal(guestPosts.response.status, 200);
  assert.equal(guestPosts.payload.data.content.find(p => p.postId === reviewId).fanpageReplies.length, 1);

  // Closed branch rejects new replies with 409 PLACE_CLOSED
  fixture.state.places.find(p => p.id === placeId).businessStatus = 'PERMANENTLY_CLOSED';
  const closedReply = await call(`/api/reviews/${reviewId}/fanpage-reply`, {
    method: 'POST',
    token: 'access-user-1',
    idempotencyKey: 'k-rep-closed',
    body: { fanpageId: pageId, content: 'After close' },
  });
  assert.equal(closedReply.response.status, 409);
  assert.equal(closedReply.payload.code, 'PLACE_CLOSED');
});

test('Stage 6 Blocking #2 & #5: controller-level Fanpage mutation blocks precede authz and admins route emits OWNER_ESCALATION_FORBIDDEN / OWNER_MODIFICATION_FORBIDDEN', async () => {
  const { pageId, placeId } = await seedVerifiedBranch();

  // Unverified fanpage owned by user-1 (must NOT shadow controller-level FANPAGE_REVIEW_FORBIDDEN / PERMISSION_DENIED with FANPAGE_NOT_VERIFIED)
  const unverifiedRes = await call('/api/pages', {
    method: 'POST',
    token: 'access-user-1',
    body: { name: 'Unverified Draft', category: 'cafe' },
  });
  assert.equal(unverifiedRes.response.status, 201);
  const unverifiedPageId = unverifiedRes.payload.data.id;

  // Create target posts as user-2 for mutation probes
  const pubRev = await call('/api/posts', {
    method: 'POST',
    token: 'access-user-2',
    idempotencyKey: 'k-b2-rev',
    body: { postType: 'REVIEW', placeId, visibility: 'PUBLIC', content: 'Good brew', review: { authorScore: 4 } },
  });
  assert.equal(pubRev.response.status, 201);
  const reviewId = pubRev.payload.data.postId;

  const pubShare = await call('/api/posts', {
    method: 'POST',
    token: 'access-user-2',
    idempotencyKey: 'k-b2-shr',
    body: { postType: 'SHARE', placeId, visibility: 'PUBLIC', content: 'Visiting here' },
  });
  assert.equal(pubShare.response.status, 201);
  const shareId = pubShare.payload.data.postId;

  // Blocking #2: body.pageId + postType='REVIEW' without X-Fanpage-Id -> 403 FANPAGE_REVIEW_FORBIDDEN
  const bodyPageRev = await call('/api/posts', {
    method: 'POST',
    token: 'access-user-1',
    idempotencyKey: 'k-b2-body-rev',
    body: { pageId, postType: 'REVIEW', placeId, visibility: 'PUBLIC', content: 'Review with pageId', review: { authorScore: 5 } },
  });
  assert.equal(bodyPageRev.response.status, 403);
  assert.equal(bodyPageRev.payload.code, 'FANPAGE_REVIEW_FORBIDDEN');

  // Blocking #2: unverified/non-managed X-Fanpage-Id + postType='REVIEW' -> 403 FANPAGE_REVIEW_FORBIDDEN (before FANPAGE_NOT_VERIFIED)
  const unverifiedRev = await call('/api/posts', {
    method: 'POST',
    token: 'access-user-1',
    fanpageHeader: unverifiedPageId,
    idempotencyKey: 'k-b2-unver-rev',
    body: { postType: 'REVIEW', placeId, visibility: 'PUBLIC', content: 'Review unverified', review: { authorScore: 5 } },
  });
  assert.equal(unverifiedRev.response.status, 403);
  assert.equal(unverifiedRev.payload.code, 'FANPAGE_REVIEW_FORBIDDEN');

  // Blocking #2: typed PlaceLinkedPostPayload (SHARE) under acting fanpage -> 403 PERMISSION_DENIED (never 201 or FANPAGE_NOT_VERIFIED)
  for (const fpHdr of [pageId, unverifiedPageId]) {
    const typedShare = await call('/api/posts', {
      method: 'POST',
      token: 'access-user-1',
      fanpageHeader: fpHdr,
      idempotencyKey: `k-b2-shr-${fpHdr}`,
      body: { postType: 'SHARE', placeId, visibility: 'PUBLIC', content: 'Fanpage typed share' },
    });
    assert.equal(typedShare.response.status, 403);
    assert.equal(typedShare.payload.code, 'PERMISSION_DENIED');
  }

  // Blocking #2: PUT rating, PATCH review/share, PUT/DELETE post with unverified/non-managed fanpage -> 403 PERMISSION_DENIED
  const blockedMutations = [
    call(`/api/reviews/${reviewId}/community-rating`, { method: 'PUT', token: 'access-user-1', fanpageHeader: unverifiedPageId, idempotencyKey: 'k-b2-m1', body: { score: 5 } }),
    call(`/api/reviews/${reviewId}`, { method: 'PATCH', token: 'access-user-2', fanpageHeader: unverifiedPageId, idempotencyKey: 'k-b2-m2', body: { expectedVersion: 1, content: 'Edit' } }),
    call(`/api/shares/${shareId}`, { method: 'PATCH', token: 'access-user-2', fanpageHeader: unverifiedPageId, idempotencyKey: 'k-b2-m3', body: { expectedVersion: 1, content: 'Edit share' } }),
    call(`/api/posts/${reviewId}`, { method: 'PUT', token: 'access-user-2', fanpageHeader: unverifiedPageId, body: { content: 'Put edit' } }),
    call(`/api/posts/${reviewId}`, { method: 'DELETE', token: 'access-user-2', fanpageHeader: unverifiedPageId }),
  ];
  for (const res of await Promise.all(blockedMutations)) {
    assert.equal(res.response.status, 403);
    assert.equal(res.payload.code, 'PERMISSION_DENIED');
  }

  // Blocking #5: OWNER_ESCALATION_FORBIDDEN & OWNER_MODIFICATION_FORBIDDEN (even without pageAdmins row for ownerId)
  const escRes = await call(`/api/pages/${pageId}/admins`, {
    method: 'POST',
    token: 'access-user-1',
    body: { userId: 'user-2', role: 'OWNER' },
  });
  assert.equal(escRes.response.status, 403);
  assert.equal(escRes.payload.code, 'OWNER_ESCALATION_FORBIDDEN');

  const modOwnerWithRow = await call(`/api/pages/${pageId}/admins`, {
    method: 'POST',
    token: 'access-user-1',
    body: { userId: 'user-1', role: 'ADMIN' },
  });
  assert.equal(modOwnerWithRow.response.status, 403);
  assert.equal(modOwnerWithRow.payload.code, 'OWNER_MODIFICATION_FORBIDDEN');

  fixture.state.pageAdmins = fixture.state.pageAdmins.filter(a => !(a.pageId === pageId && a.userId === 'user-1'));
  const modOwnerWithoutRow = await call(`/api/pages/${pageId}/admins`, {
    method: 'POST',
    token: 'access-user-1',
    body: { userId: 'user-1', role: 'EDITOR' },
  });
  assert.equal(modOwnerWithoutRow.response.status, 403);
  assert.equal(modOwnerWithoutRow.payload.code, 'OWNER_MODIFICATION_FORBIDDEN');
});

test('Stage 6 Blocking #3: PUT /api/pages/{id}/place-profile matches FanpagePlaceProfileService validation, currency, media, and retention parity', async () => {
  const { pageId, mediaId } = await seedVerifiedBranch();

  // Add user-2 as ADMIN and seed media owned by user-2 + a video upload
  await call(`/api/pages/${pageId}/admins`, {
    method: 'POST',
    token: 'access-user-1',
    body: { userId: 'user-2', role: 'ADMIN' },
  });
  fixture.state.uploads.push(
    {
      id: 'media-u2-img',
      url: `${origin}/media/PAGE/user-2/u2.png`,
      purpose: 'PAGE',
      ownerId: 'user-2',
      contentType: 'image/png',
      sizeBytes: 120,
      createdAt: new Date().toISOString(),
    },
    {
      id: 'media-u2-new',
      url: `${origin}/media/PAGE/user-2/u2-new.png`,
      purpose: 'PAGE',
      ownerId: 'user-2',
      contentType: 'image/png',
      sizeBytes: 120,
      createdAt: new Date().toISOString(),
    },
    {
      id: 'media-video',
      url: `${origin}/media/POST/user-1/clip.mp4`,
      purpose: 'POST',
      ownerId: 'user-1',
      contentType: 'video/mp4',
      sizeBytes: 500,
      createdAt: new Date().toISOString(),
    },
  );

  const emptyProfile = () => ({
    openingHours: {},
    galleryImageIds: [],
    menuImageIds: [],
    catalogImageIds: [],
    menuItems: [],
    catalogItems: [],
    amenityIds: [],
  });

  // 1. Default currency='VND' when price!==null and currency is omitted/null; uppercase provided currency; >10 char currency -> 422 VALIDATION_ERROR
  const longDesc = 'D'.repeat(450);
  const longHours = 'H'.repeat(110);
  const items60 = Array.from({ length: 60 }, (_, idx) => ({
    name: `Item ${idx + 1}`,
    price: idx === 0 ? 50000 : null,
    currency: idx === 1 ? 'usd' : null,
    description: idx === 0 ? longDesc : null,
    mediaId: idx === 0 ? mediaId : null,
  }));
  const okRes = await call(`/api/pages/${pageId}/place-profile`, {
    method: 'PUT',
    token: 'access-user-1',
    body: {
      ...emptyProfile(),
      openingHours: { mon: longHours },
      galleryImageIds: [mediaId],
      menuItems: items60,
    },
  });
  assert.equal(okRes.response.status, 200, `Expected 200 for 110-char hours, 60 items, 450-char desc; got ${okRes.response.status}: ${JSON.stringify(okRes.payload)}`);
  assert.equal(okRes.payload.data.openingHours.mon, longHours);
  assert.equal(okRes.payload.data.menuItems.length, 60);
  assert.equal(okRes.payload.data.menuItems[0].currency, 'VND', 'price !== null + currency null defaults to VND');
  assert.equal(okRes.payload.data.menuItems[0].description, longDesc, '450-char description is not truncated at 200');
  assert.equal(okRes.payload.data.menuItems[1].currency, 'USD', 'currency uppercased');

  // Manager B (user-2) retains previously saved user-1 mediaId, while newly attaching media-u2-img as user-1 fails 403 FORBIDDEN
  const managerBKeep = await call(`/api/pages/${pageId}/place-profile`, {
    method: 'PUT',
    token: 'access-user-2',
    body: {
      ...emptyProfile(),
      galleryImageIds: [mediaId, 'media-u2-img'],
      menuItems: [{ name: 'Keep item', price: 30000, mediaId }],
    },
  });
  assert.equal(managerBKeep.response.status, 200);

  const foreignMedia = await call(`/api/pages/${pageId}/place-profile`, {
    method: 'PUT',
    token: 'access-user-1',
    body: {
      ...emptyProfile(),
      catalogImageIds: ['media-u2-new'],
    },
  });
  assert.equal(foreignMedia.response.status, 403);
  assert.equal(foreignMedia.payload.code, 'FORBIDDEN');

  const tooManyAmenities = await call(`/api/pages/${pageId}/place-profile`, {
    method: 'PUT',
    token: 'access-user-1',
    body: {
      ...emptyProfile(),
      amenityIds: Array.from({ length: 21 }, (_, idx) => `am-${idx}`),
    },
  });
  assert.equal(tooManyAmenities.response.status, 422);
  assert.equal(tooManyAmenities.payload.code, 'INVALID_AMENITY');

  // Validation checks: >120 hours, >100 items, >500 desc, >10 currency, >20 amenities, invalid amenity, blank/missing/video mediaId, unknown top-level & item keys
  const hoursTooLong = await call(`/api/pages/${pageId}/place-profile`, {
    method: 'PUT',
    token: 'access-user-1',
    body: { ...emptyProfile(), openingHours: { mon: 'H'.repeat(121) } },
  });
  assert.equal(hoursTooLong.response.status, 422);
  assert.equal(hoursTooLong.payload.code, 'VALIDATION_ERROR');

  const itemsTooMany = await call(`/api/pages/${pageId}/place-profile`, {
    method: 'PUT',
    token: 'access-user-1',
    body: { ...emptyProfile(), menuItems: Array.from({ length: 101 }, (_, i) => ({ name: `I-${i}` })) },
  });
  assert.equal(itemsTooMany.response.status, 422);
  assert.equal(itemsTooMany.payload.code, 'VALIDATION_ERROR');

  const descTooLong = await call(`/api/pages/${pageId}/place-profile`, {
    method: 'PUT',
    token: 'access-user-1',
    body: { ...emptyProfile(), catalogItems: [{ name: 'Bag', description: 'X'.repeat(501) }] },
  });
  assert.equal(descTooLong.response.status, 422);
  assert.equal(descTooLong.payload.code, 'VALIDATION_ERROR');

  const badCurrency = await call(`/api/pages/${pageId}/place-profile`, {
    method: 'PUT',
    token: 'access-user-1',
    body: { ...emptyProfile(), menuItems: [{ name: 'Tea', price: 10, currency: 'VERYLONGCURR' }] },
  });
  assert.equal(badCurrency.response.status, 422);
  assert.equal(badCurrency.payload.code, 'VALIDATION_ERROR');

  const badAmenity = await call(`/api/pages/${pageId}/place-profile`, {
    method: 'PUT',
    token: 'access-user-1',
    body: { ...emptyProfile(), amenityIds: ['wifi', 'bad-am-1'] },
  });
  assert.equal(badAmenity.response.status, 422);
  assert.equal(badAmenity.payload.code, 'INVALID_AMENITY');
  assert.deepEqual(badAmenity.payload.details?.invalidAmenityIds, ['bad-am-1']);

  const blankItemMedia = await call(`/api/pages/${pageId}/place-profile`, {
    method: 'PUT',
    token: 'access-user-1',
    body: { ...emptyProfile(), menuItems: [{ name: 'Latte', mediaId: '' }] },
  });
  assert.equal(blankItemMedia.response.status, 422);
  assert.equal(blankItemMedia.payload.code, 'INVALID_MEDIA');

  const missingItemMedia = await call(`/api/pages/${pageId}/place-profile`, {
    method: 'PUT',
    token: 'access-user-1',
    body: { ...emptyProfile(), menuItems: [{ name: 'Latte', mediaId: 'no-such-media' }] },
  });
  assert.equal(missingItemMedia.response.status, 422);
  assert.equal(missingItemMedia.payload.code, 'INVALID_MEDIA');

  const videoGalleryMedia = await call(`/api/pages/${pageId}/place-profile`, {
    method: 'PUT',
    token: 'access-user-1',
    body: { ...emptyProfile(), galleryImageIds: ['media-video'] },
  });
  assert.equal(videoGalleryMedia.response.status, 422);
  assert.equal(videoGalleryMedia.payload.code, 'INVALID_MEDIA');

  const unknownTop = await call(`/api/pages/${pageId}/place-profile`, {
    method: 'PUT',
    token: 'access-user-1',
    body: { ...emptyProfile(), extraTopKey: true },
  });
  assert.equal(unknownTop.response.status, 400);
  assert.equal(unknownTop.payload.code, 'INVALID_REQUEST');

  const unknownItemKey = await call(`/api/pages/${pageId}/place-profile`, {
    method: 'PUT',
    token: 'access-user-1',
    body: { ...emptyProfile(), menuItems: [{ name: 'Latte', imageUrl: 'https://evil.test/x.png' }] },
  });
  assert.equal(unknownItemKey.response.status, 400);
  assert.equal(unknownItemKey.payload.code, 'INVALID_REQUEST');
});

test('Stage 6 Blocking #4 & Should_fix #2: AT-34 fanpage-replies access, fanpage-reply validation/idempotency, and FANPAGE_PROFILE_NOT_FOUND', async () => {
  // Place without verified Official Fanpage -> 404 FANPAGE_PROFILE_NOT_FOUND
  fixture.state.places.push({
    id: 'pl-unverified',
    name: 'No Fanpage Place',
    primaryCategoryId: 'cafe',
    secondaryCategoryIds: [],
    businessStatus: 'ACTIVE',
    recordStatus: 'ACTIVE',
    location: { address: '789 Pasteur', latitude: null, longitude: null },
  });
  const noProfileRes = await call('/api/places/pl-unverified/fanpage-profile');
  assert.equal(noProfileRes.response.status, 404);
  assert.equal(noProfileRes.payload.code, 'FANPAGE_PROFILE_NOT_FOUND');

  const { pageId, placeId } = await seedVerifiedBranch();

  // Seed a second fanpage (owned by user-1) for cross-fanpage idempotency reuse check
  const otherPgRes = await call('/api/pages', {
    method: 'POST',
    token: 'access-user-1',
    body: { name: 'Second Page', category: 'cafe' },
  });
  assert.equal(otherPgRes.response.status, 201);
  const otherPageId = otherPgRes.payload.data.id;

  // Create a FRIENDS REVIEW by user-4 (non-friend of user-1, user-2, user-3) and reply as Official Fanpage
  const friendsRev = await call('/api/posts', {
    method: 'POST',
    token: 'access-user-4',
    idempotencyKey: 'k-b4-fr-rev',
    body: { postType: 'REVIEW', placeId, visibility: 'FRIENDS', content: 'Quiet friends review', review: { authorScore: 5 } },
  });
  assert.equal(friendsRev.response.status, 201);
  const friendsRevId = friendsRev.payload.data.postId;

  // Should_fix #2: POST /api/reviews/{id}/fanpage-reply validation, unknown keys, missing fanpageId, and idempotency key scope
  const blankReply = await call(`/api/reviews/${friendsRevId}/fanpage-reply`, {
    method: 'POST',
    token: 'access-user-1',
    idempotencyKey: 'k-sf2-blank',
    body: { fanpageId: pageId, content: '   ' },
  });
  assert.equal(blankReply.response.status, 422);
  assert.equal(blankReply.payload.code, 'VALIDATION_ERROR');

  const longReply = await call(`/api/reviews/${friendsRevId}/fanpage-reply`, {
    method: 'POST',
    token: 'access-user-1',
    idempotencyKey: 'k-sf2-long',
    body: { fanpageId: pageId, content: 'A'.repeat(2001) },
  });
  assert.equal(longReply.response.status, 422);
  assert.equal(longReply.payload.code, 'VALIDATION_ERROR');

  const profaneReply = await call(`/api/reviews/${friendsRevId}/fanpage-reply`, {
    method: 'POST',
    token: 'access-user-1',
    idempotencyKey: 'k-sf2-profane',
    body: { fanpageId: pageId, content: 'vcl bad service' },
  });
  assert.equal(profaneReply.response.status, 422);
  assert.equal(profaneReply.payload.code, 'VALIDATION_ERROR');

  const unknownKeyReply = await call(`/api/reviews/${friendsRevId}/fanpage-reply`, {
    method: 'POST',
    token: 'access-user-1',
    idempotencyKey: 'k-sf2-unk',
    body: { fanpageId: pageId, content: 'Valid', extraField: true },
  });
  assert.equal(unknownKeyReply.response.status, 400);
  assert.equal(unknownKeyReply.payload.code, 'BAD_REQUEST');

  for (const emptyFp of [undefined, null, '', '   ']) {
    const missingFpReply = await call(`/api/reviews/${friendsRevId}/fanpage-reply`, {
      method: 'POST',
      token: 'access-user-1',
      idempotencyKey: `k-sf2-nofp-${String(emptyFp)}`,
      body: emptyFp === undefined ? { content: 'Valid' } : { fanpageId: emptyFp, content: 'Valid' },
    });
    assert.equal(missingFpReply.response.status, 403);
    assert.equal(missingFpReply.payload.code, 'PERMISSION_DENIED');
  }

  const okReply = await call(`/api/reviews/${friendsRevId}/fanpage-reply`, {
    method: 'POST',
    token: 'access-user-1',
    idempotencyKey: 'k-sf2-idem',
    body: { fanpageId: pageId, content: 'Thank you for visiting!' },
  });
  assert.equal(okReply.response.status, 201);

  const reuseDiffFp = await call(`/api/reviews/${friendsRevId}/fanpage-reply`, {
    method: 'POST',
    token: 'access-user-1',
    idempotencyKey: 'k-sf2-idem',
    body: { fanpageId: otherPageId, content: 'Thank you for visiting!' },
  });
  assert.equal(reuseDiffFp.response.status, 409);
  assert.equal(reuseDiffFp.payload.code, 'IDEMPOTENCY_KEY_REUSED');

  // Blocking #4: Guest & non-friend stranger can list fanpage-replies on FRIENDS REVIEW (AT-34)
  const guestReplies = await call(`/api/reviews/${friendsRevId}/fanpage-replies`);
  assert.equal(guestReplies.response.status, 200);
  assert.equal(guestReplies.payload.data.length, 1);
  assert.equal(guestReplies.payload.data[0].content, 'Thank you for visiting!');

  const strangerReplies = await call(`/api/reviews/${friendsRevId}/fanpage-replies`, { token: 'access-user-3' });
  assert.equal(strangerReplies.response.status, 200);
  assert.equal(strangerReplies.payload.data.length, 1);

  // Bidirectional block hides replies with 404 RESOURCE_NOT_FOUND
  const blockRes = await call('/api/users/user-3/block', { method: 'POST', token: 'access-user-4' });
  assert.equal(blockRes.response.status, 200);
  const blockedReplies = await call(`/api/reviews/${friendsRevId}/fanpage-replies`, { token: 'access-user-3' });
  assert.equal(blockedReplies.response.status, 404);
  assert.equal(blockedReplies.payload.code, 'RESOURCE_NOT_FOUND');

  // Non-ACTIVE place returns 404 PLACE_NOT_FOUND
  fixture.state.places.find(p => p.id === placeId).recordStatus = 'ARCHIVED';
  const archivedReplies = await call(`/api/reviews/${friendsRevId}/fanpage-replies`);
  assert.equal(archivedReplies.response.status, 404);
  assert.equal(archivedReplies.payload.code, 'PLACE_NOT_FOUND');
});
