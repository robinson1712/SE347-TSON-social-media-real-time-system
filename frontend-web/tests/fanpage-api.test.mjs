import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError } from '../src/lib/api-client.ts';
import {
  createFanpageApi,
  defaultFanpagePlaceInfoAdapter,
} from '../src/lib/fanpage-api.ts';

function sampleFanpage(overrides = {}) {
  return {
    id: 'pg-1',
    name: 'Sài Gòn Roastery',
    category: 'cafe',
    description: 'Specialty coffee',
    avatarUrl: null,
    coverUrl: null,
    ownerId: 'u-1',
    followerCount: 1,
    verified: false,
    officialPlaceId: null,
    verifiedAt: null,
    createdAt: '2026-11-25T00:00:00Z',
    ...overrides,
  };
}

function sampleVerification(overrides = {}) {
  return {
    id: 'ver-1',
    fanpageId: 'pg-1',
    placeId: 'pl-1',
    applicantId: 'u-1',
    status: 'PENDING',
    evidenceMediaIds: ['m-1', 'm-2'],
    businessCategory: 'cafe',
    businessRegistration: null,
    contactPhone: null,
    contactEmail: null,
    note: null,
    rejectionReason: null,
    reviewedBy: null,
    reviewedAt: null,
    createdAt: '2026-11-25T00:00:00Z',
    updatedAt: null,
    ...overrides,
  };
}

test('Review Focus #1: submitPageVerification always includes fanpageId in request body', async () => {
  const calls = [];
  const client = {
    async request(path, options) {
      calls.push({ path, options });
      return sampleVerification();
    },
  };
  const fanpageApi = createFanpageApi(client);
  const res = await fanpageApi.submitPageVerification('pg-1', {
    placeId: 'pl-1',
    businessCategory: 'cafe',
    evidence: [
      { mediaId: 'm-1', type: 'SPACE' },
      { mediaId: 'm-2', type: 'MENU' },
    ],
  });
  assert.equal(res.id, 'ver-1');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, '/api/pages/pg-1/verifications');
  assert.equal(calls[0].options.method, 'POST');
  assert.equal(calls[0].options.body.fanpageId, 'pg-1');
  assert.equal(calls[0].options.body.placeId, 'pl-1');
});

test('uploadFanpageMedia sends FormData with default purpose="PAGE" to /api/media/upload', async () => {
  const calls = [];
  const client = {
    async request(path, options) {
      calls.push({ path, options });
      return { id: 'm-99', url: '/api/media/m-99/content/photo.png' };
    },
  };
  const fanpageApi = createFanpageApi(client);
  const file = new File([new Uint8Array([137, 80, 78, 71])], 'photo.png', { type: 'image/png' });
  const uploaded = await fanpageApi.uploadFanpageMedia(file);
  assert.deepEqual(uploaded, { id: 'm-99', url: '/api/media/m-99/content/photo.png' });
  assert.equal(calls[0].path, '/api/media/upload');
  assert.equal(calls[0].options.method, 'POST');
  assert.ok(calls[0].options.body instanceof FormData);
  assert.equal(calls[0].options.body.get('purpose'), 'PAGE');
  assert.ok(calls[0].options.body.get('file'));
});

test('Review Focus #3: createPagePost sends strictly legacy fields with no PlaceLinkedPostPayload keys', async () => {
  const calls = [];
  const client = {
    async request(path, options) {
      calls.push({ path, options });
      return { id: 'post-1', authorId: 'u-1', pageId: 'pg-1', content: 'Hello', privacy: 'PUBLIC' };
    },
  };
  const fanpageApi = createFanpageApi(client);
  await fanpageApi.createPagePost({ pageId: 'pg-1', content: 'Hello' });
  const body = calls[0].options.body;
  assert.deepEqual(Object.keys(body).sort(), ['content', 'pageId', 'privacy']);
  assert.equal(body.privacy, 'PUBLIC');
  assert.equal(body.pageId, 'pg-1');
  for (const forbidden of ['postType', 'placeId', 'placeProposalId', 'visibility', 'review', 'mediaIds', 'authorId', 'groupId']) {
    assert.equal(forbidden in body, false, `must omit ${forbidden}`);
  }

  await fanpageApi.createPagePost({
    pageId: 'pg-1',
    content: 'With photo',
    mediaUrls: ['/api/media/m-1/content/a.png'],
    privacy: 'FRIENDS',
  });
  assert.deepEqual(calls[1].options.body.mediaUrls, ['/api/media/m-1/content/a.png']);
  assert.equal(calls[1].options.body.privacy, 'FRIENDS');
});

test('listAdminVerifications encodes optional status query accurately', async () => {
  const paths = [];
  const client = {
    async request(path) {
      paths.push(path);
      return { content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, last: true };
    },
  };
  const fanpageApi = createFanpageApi(client);
  await fanpageApi.listAdminVerifications({ status: 'CONFLICT' });
  await fanpageApi.listAdminVerifications();
  assert.equal(paths[0], '/api/fanpage-verifications?status=CONFLICT&page=0&size=20');
  assert.equal(paths[1], '/api/fanpage-verifications?page=0&size=20');
});

test('isManagedFanpage and isFollowingFanpage paginate safely and terminate cleanly', async () => {
  const paths = [];
  const client = {
    async request(path) {
      paths.push(path);
      if (path.includes('page=0')) {
        return { content: [sampleFanpage({ id: 'pg-0' })], page: 0, size: 50, totalElements: 2, totalPages: 2, last: false };
      }
      return { content: [sampleFanpage({ id: 'pg-target' })], page: 1, size: 50, totalElements: 2, totalPages: 2, last: true };
    },
  };
  const fanpageApi = createFanpageApi(client);
  assert.equal(await fanpageApi.isManagedFanpage('pg-target'), true);
  assert.equal(paths.length, 2);

  paths.length = 0;
  assert.equal(await fanpageApi.isFollowingFanpage('pg-missing'), false);
  assert.equal(paths.length, 2);
});

test('Decision 1A: defaultFanpagePlaceInfoAdapter performs zero HTTP calls and returns editableViaBackend=false', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalled = false;
  globalThis.fetch = () => {
    fetchCalled = true;
    throw new Error('fetch must not be called');
  };
  try {
    const info = await defaultFanpagePlaceInfoAdapter.loadInfo(sampleFanpage(), null);
    assert.equal(fetchCalled, false);
    assert.equal(info.editableViaBackend, false);
    assert.equal(info.pendingCanonicalRequest, null);
    assert.deepEqual(info.selfDeclared, {
      openingHours: null,
      photos: [],
      menuOrCatalogUrls: [],
      amenities: [],
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('SE214-43 Task 5: live admins, owner-transfer, amenities, place-profile, and fanpage-reply API wrappers', async () => {
  const calls = [];
  const sampleProfile = {
    fanpageId: 'pg-1',
    fanpageName: 'Sài Gòn Roastery',
    placeId: 'pl-1',
    officialVerified: true,
    dataSource: 'FANPAGE_SELF_DECLARED',
    openingHours: { mon: '07:00 - 22:00' },
    galleryImages: [{ mediaId: 'm-1', url: '/api/media/m-1/content/space.png' }],
    menuImages: [],
    catalogImages: [],
    menuItems: [{ name: 'Cà phê sữa đá', price: 45000, currency: 'VND', description: null, mediaId: null, imageUrl: null }],
    catalogItems: [],
    amenities: [{ id: 'wifi', name: 'Wi-Fi' }],
    amenityIds: ['wifi'],
    updatedAt: null,
  };
  const sampleReply = {
    id: 'rep-1',
    reviewId: 'rev-1',
    placeId: 'pl-1',
    fanpageId: 'pg-1',
    fanpageName: 'Sài Gòn Roastery',
    official: true,
    content: 'Cảm ơn bạn!',
    createdAt: '2026-11-26T10:00:00Z',
    updatedAt: '2026-11-26T10:00:00Z',
  };
  const client = {
    async request(path, options) {
      calls.push({ path, options });
      if (path === '/api/pages/pg-1/admins') {
        return [{ id: 'a1', pageId: 'pg-1', userId: 'u-1', role: 'OWNER', addedAt: '2026-11-26T00:00:00Z' }];
      }
      if (path === '/api/pages/pg-1/owner-transfer') {
        return {
          pageId: 'pg-1',
          previousOwnerId: 'u-1',
          newOwnerId: 'u-2',
          previousOwnerNewRole: 'EDITOR',
          transferredBy: 'admin-1',
          reason: 'handover',
          transferredAt: '2026-11-26T10:00:00Z',
        };
      }
      if (path === '/api/amenities') {
        return [{ id: 'wifi', name: 'Wi-Fi' }];
      }
      if (path === '/api/pages/pg-1/place-profile') {
        return sampleProfile;
      }
      if (path === '/api/places/pl-not-found/fanpage-profile') {
        throw new ApiError('Not found', 404, 'FANPAGE_PROFILE_NOT_FOUND');
      }
      if (path === '/api/places/pl-err/fanpage-profile') {
        throw new ApiError('Boom', 500);
      }
      if (path === '/api/places/pl-1/fanpage-profile') {
        return sampleProfile;
      }
      if (path === '/api/reviews/rev-1/fanpage-reply') {
        return sampleReply;
      }
      if (path === '/api/reviews/rev-1/fanpage-replies') {
        return [sampleReply];
      }
      throw new Error(`Unexpected path: ${path}`);
    },
  };
  const fanpageApi = createFanpageApi(client);

  const admins = await fanpageApi.listFanpageAdmins('pg-1');
  assert.equal(admins.length, 1);
  assert.equal(calls.at(-1).path, '/api/pages/pg-1/admins');

  const transfer = await fanpageApi.transferFanpageOwner('pg-1', {
    newOwnerUserId: ' u-2 ',
    demotePreviousOwnerTo: 'EDITOR',
    reason: '  handover  ',
  });
  assert.equal(transfer.newOwnerId, 'u-2');
  assert.deepEqual(calls.at(-1).options.body, {
    newOwnerUserId: 'u-2',
    demotePreviousOwnerTo: 'EDITOR',
    reason: 'handover',
  });

  await fanpageApi.transferFanpageOwner('pg-1', {
    newOwnerUserId: 'u-2',
    reason: '   ',
  });
  assert.equal('reason' in calls.at(-1).options.body, false);

  const amenities = await fanpageApi.listAmenities({ anonymous: true });
  assert.equal(amenities[0].id, 'wifi');
  assert.equal(calls.at(-1).options.anonymous, true);

  const pageProfile = await fanpageApi.getFanpagePlaceProfile('pg-1');
  assert.equal(pageProfile.updatedAt, null);

  await fanpageApi.updateFanpagePlaceProfile('pg-1', {
    openingHours: { mon: ' 07:00 - 22:00 ', tue: '   ' },
    galleryImageIds: ['m-1'],
    menuImageIds: [],
    catalogImageIds: [],
    menuItems: [
      { name: ' Cà phê sữa đá ', price: 45000, currency: '   ', description: '', mediaId: '  ' },
      { name: 'Trà đào', price: null, currency: 'usd', description: ' Mát ', mediaId: ' m-2 ' },
    ],
    catalogItems: [],
    amenityIds: ['wifi'],
    // Cast extra canonical field to ensure wrapper strips forbidden keys
    name: 'Hacked Canonical Name',
    rating: 5,
  });
  const putBody = calls.at(-1).options.body;
  assert.deepEqual(Object.keys(putBody).sort(), [
    'amenityIds',
    'catalogImageIds',
    'catalogItems',
    'galleryImageIds',
    'menuImageIds',
    'menuItems',
    'openingHours',
  ]);
  assert.deepEqual(putBody.openingHours, { mon: '07:00 - 22:00' });
  assert.deepEqual(putBody.menuItems[0], { name: 'Cà phê sữa đá', price: 45000 });
  assert.equal('currency' in putBody.menuItems[0], false);
  assert.equal('description' in putBody.menuItems[0], false);
  assert.equal('mediaId' in putBody.menuItems[0], false);
  assert.deepEqual(putBody.menuItems[1], {
    name: 'Trà đào',
    currency: 'USD',
    description: 'Mát',
    mediaId: 'm-2',
  });

  assert.equal(await fanpageApi.getPlaceFanpageProfile('pl-not-found', { anonymous: true }), null);
  await assert.rejects(() => fanpageApi.getPlaceFanpageProfile('pl-err', { anonymous: true }), err => err instanceof ApiError && err.status === 500);
  const placeProfile = await fanpageApi.getPlaceFanpageProfile('pl-1', { anonymous: true });
  assert.equal(placeProfile?.placeId, 'pl-1');

  const createdReply = await fanpageApi.createFanpageReviewReply(
    'rev-1',
    { fanpageId: ' pg-1 ', content: ' Cảm ơn bạn! ' },
    'idem-1',
  );
  assert.equal(createdReply.id, 'rep-1');
  assert.equal(calls.at(-1).path, '/api/reviews/rev-1/fanpage-reply');
  assert.equal(calls.at(-1).options.method, 'POST');
  assert.deepEqual(calls.at(-1).options.headers, { 'Idempotency-Key': 'idem-1' });
  assert.deepEqual(calls.at(-1).options.body, { fanpageId: 'pg-1', content: 'Cảm ơn bạn!' });

  const replies = await fanpageApi.listFanpageReviewReplies('rev-1', { anonymous: true });
  assert.equal(replies.length, 1);
  assert.equal(calls.at(-1).path, '/api/reviews/rev-1/fanpage-replies');
  assert.equal(calls.at(-1).options.anonymous, true);
});
