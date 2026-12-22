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

async function seedPlaces() {
  const places = [
    {
      place: {
        id: 'hl-loi',
        name: 'Highlands Coffee',
        primaryCategoryId: 'cafe',
        secondaryCategoryIds: ['bakery', 'study'],
        businessStatus: 'ACTIVE',
        recordStatus: 'ACTIVE',
        priceLevel: 'MODERATE',
        areaId: 'hcm-quan-1',
        location: { address: '86 Lê Lợi, Quận 1, TP.HCM', latitude: 10.77, longitude: 106.7 },
      },
      attributes: {
        advantages: [
          { attributeId: 'drink-quality', name: 'Chất lượng đồ uống', averageScore: 4.6, respondents: 4, positiveRatio: 0.75 },
          { attributeId: 'study-work-friendly', name: 'Phù hợp học tập/làm việc', averageScore: 3.5, respondents: 2, positiveRatio: 0.5 },
        ],
        disadvantages: [
          { attributeId: 'quiet-space', name: 'Không gian yên tĩnh', averageScore: 2.2, respondents: 4, negativeRatio: 0.75 },
        ],
        hasMore: false,
      },
      amenities: ['wifi', 'parking', 'power-outlets'],
    },
    {
      place: {
        id: 'hl-hue',
        name: 'Highlands Coffee',
        primaryCategoryId: 'cafe',
        secondaryCategoryIds: [],
        businessStatus: 'ACTIVE',
        recordStatus: 'ACTIVE',
        priceLevel: 'UPSCALE',
        areaId: 'hcm-quan-1',
        location: { address: '12 Nguyễn Huệ, Quận 1, TP.HCM', latitude: 10.774, longitude: 106.703 },
      },
      attributes: {
        advantages: [
          { attributeId: 'drink-quality', name: 'Chất lượng đồ uống', averageScore: 4.8, respondents: 4, positiveRatio: 1.0 },
          { attributeId: 'quiet-space', name: 'Không gian yên tĩnh', averageScore: 4.5, respondents: 4, positiveRatio: 0.75 },
        ],
        disadvantages: [],
        hasMore: false,
      },
      amenities: ['wifi', 'air-conditioning'],
    },
    {
      place: {
        id: 'muoi',
        name: 'Cà Phê Muối Chú Long',
        primaryCategoryId: 'cafe',
        secondaryCategoryIds: [],
        businessStatus: 'TEMPORARILY_CLOSED',
        recordStatus: 'ACTIVE',
        priceLevel: 'BUDGET',
        areaId: 'dl-da-lat',
        location: { address: '25 Đường 3 Tháng 2, Đà Lạt', latitude: null, longitude: null },
      },
      rating: { placeId: 'muoi', rating: 4.6, nReview: 5, summaryVersion: 1 },
      attributes: {
        advantages: [
          { attributeId: 'drink-quality', name: 'Chất lượng đồ uống', averageScore: 4.4, respondents: 3, positiveRatio: 0.67 },
        ],
        disadvantages: [],
        hasMore: false,
      },
      amenities: ['wifi', 'parking', 'takeaway'],
    },
    {
      place: {
        id: 'closed',
        name: 'Tiệm Bánh Đà Lạt',
        primaryCategoryId: 'restaurant-food',
        secondaryCategoryIds: [],
        businessStatus: 'PERMANENTLY_CLOSED',
        recordStatus: 'ACTIVE',
        priceLevel: 'BUDGET',
        areaId: 'dl-da-lat',
        location: { address: '1 Phan Đình Phùng, Đà Lạt', latitude: null, longitude: null },
      },
      rating: { placeId: 'closed', rating: 3.0, nReview: 1, summaryVersion: 1 },
      amenities: ['delivery'],
    },
    {
      place: {
        id: 'merged',
        name: 'Highlands Coffee cũ',
        primaryCategoryId: 'cafe',
        secondaryCategoryIds: [],
        businessStatus: 'ACTIVE',
        recordStatus: 'MERGED',
        priceLevel: 'BUDGET',
        areaId: 'hcm-quan-1',
        location: { address: '86 Lê Lợi, Quận 1', latitude: null, longitude: null },
      },
      rating: { placeId: 'merged', rating: 5.0, nReview: 9, summaryVersion: 1 },
      attributes: {
        advantages: [
          { attributeId: 'drink-quality', name: 'Chất lượng đồ uống', averageScore: 5.0, respondents: 4, positiveRatio: 1.0 },
        ],
        disadvantages: [],
        hasMore: false,
      },
      amenities: ['wifi', 'parking'],
    },
    {
      place: {
        id: 'archived',
        name: 'Cà Phê Muối lưu trữ',
        primaryCategoryId: 'cafe',
        secondaryCategoryIds: [],
        businessStatus: 'ACTIVE',
        recordStatus: 'ARCHIVED',
        priceLevel: 'BUDGET',
        areaId: 'dl-da-lat',
        location: { address: 'Đà Lạt', latitude: null, longitude: null },
      },
      rating: { placeId: 'archived', rating: 5.0, nReview: 4, summaryVersion: 1 },
      attributes: {
        advantages: [
          { attributeId: 'drink-quality', name: 'Chất lượng đồ uống', averageScore: 5.0, respondents: 4, positiveRatio: 1.0 },
        ],
        disadvantages: [],
        hasMore: false,
      },
      amenities: ['wifi', 'parking'],
    },
    {
      place: {
        id: 'percent-shop',
        name: 'Shop 100%_A',
        primaryCategoryId: 'fashion-store',
        secondaryCategoryIds: [],
        businessStatus: 'ACTIVE',
        recordStatus: 'ACTIVE',
        location: { address: 'Phố Huế, Hà Nội', latitude: null, longitude: null },
      },
    },
  ];
  for (const body of places) {
    const res = await call('/__test/seed-place', { method: 'POST', body });
    assert.equal(res.response.status, 200);
  }
}

test('GET /api/places excludes MERGED/ARCHIVED, ranks Vietnamese folded queries, treats %/_ literally, and never reads post content', async () => {
  await seedPlaces();
  await call('/api/posts', {
    method: 'POST',
    token: 'access-user-1',
    idempotencyKey: 'share-leak-check',
    body: { postType: 'SHARE', visibility: 'PUBLIC', placeId: 'percent-shop', content: 'Cà phê 5 sao yên tĩnh' },
  });

  assert.equal((await call('/api/places/merged')).response.status, 404);
  assert.equal((await call('/api/places/archived')).response.status, 404);

  const daLat = await call('/api/places?q=' + encodeURIComponent('ĐÀ LẠT'));
  assert.equal(daLat.response.status, 200);
  assert.deepEqual(daLat.payload.data.content.map(p => p.id), ['closed', 'muoi']);

  const folded = await call('/api/places?q=' + encodeURIComponent('ca phe le loi'));
  assert.equal(folded.response.status, 200);
  assert.deepEqual(folded.payload.data.content.map(p => p.id), []);

  const leLoi = await call('/api/places?q=' + encodeURIComponent('highlands le loi'));
  assert.deepEqual(leLoi.payload.data.content.map(p => p.id), ['hl-loi']);

  const literalPct = await call('/api/places?q=' + encodeURIComponent('100%_'));
  assert.deepEqual(literalPct.payload.data.content.map(p => p.id), ['percent-shop']);

  const noPostLeak = await call('/api/places?q=' + encodeURIComponent('yên tĩnh'));
  assert.equal(noPostLeak.payload.data.totalElements, 0);
});

test('GET /api/places filters by categoryId + minRating using ReviewScoring parity and exposes rating fields', async () => {
  await seedPlaces();
  // Create two reviews at hl-loi by user-1 (latest replaces earlier) + community rating -> 0.5*5 + 0.5*3 = 4.0
  const r1 = await call('/api/posts', {
    method: 'POST',
    token: 'access-user-1',
    idempotencyKey: 'r-loi-1',
    body: { postType: 'REVIEW', visibility: 'PUBLIC', placeId: 'hl-loi', content: 'Ổn', review: { authorScore: 2 } },
  });
  assert.equal(r1.response.status, 201);
  // Ensure timestamp difference by editing/adding second author or explicit createdAt on state.posts
  fixture.state.posts.find(p => p.id === r1.payload.data.postId).createdAt = '2026-11-20T10:00:00.000Z';
  const r2 = await call('/api/posts', {
    method: 'POST',
    token: 'access-user-1',
    idempotencyKey: 'r-loi-2',
    body: { postType: 'REVIEW', visibility: 'PUBLIC', placeId: 'hl-loi', content: 'Tuyệt', review: { authorScore: 5 } },
  });
  fixture.state.posts.find(p => p.id === r2.payload.data.postId).createdAt = '2026-11-21T10:00:00.000Z';
  const rate = await call(`/api/reviews/${r2.payload.data.postId}/community-rating`, {
    method: 'PUT',
    token: 'access-user-2',
    idempotencyKey: 'cr-loi-1',
    body: { score: 3 },
  });
  assert.equal(rate.response.status, 200);

  // hl-hue: user-1 score 5 (w=1), user-2 score 4 with 3 community ratings of 4 (w=3) -> 4.25
  const h1 = await call('/api/posts', {
    method: 'POST',
    token: 'access-user-1',
    idempotencyKey: 'r-hue-1',
    body: { postType: 'REVIEW', visibility: 'PUBLIC', placeId: 'hl-hue', content: 'Ngon', review: { authorScore: 5 } },
  });
  const h2 = await call('/api/posts', {
    method: 'POST',
    token: 'access-user-2',
    idempotencyKey: 'r-hue-2',
    body: { postType: 'REVIEW', visibility: 'PUBLIC', placeId: 'hl-hue', content: 'Khá', review: { authorScore: 4 } },
  });
  for (const uid of ['user-1', 'user-3', 'user-4']) {
    const cr = await call(`/api/reviews/${h2.payload.data.postId}/community-rating`, {
      method: 'PUT',
      token: `access-${uid}`,
      idempotencyKey: `cr-hue-${uid}`,
      body: { score: 4 },
    });
    assert.equal(cr.response.status, 200);
  }
  assert.ok(h1.payload.data.postId);

  const min4 = await call('/api/places?minRating=4');
  assert.equal(min4.response.status, 200);
  assert.deepEqual(min4.payload.data.content.map(p => p.id), ['muoi', 'hl-hue', 'hl-loi']);
  assert.equal(min4.payload.data.content[0].rating, 4.6);
  assert.equal(min4.payload.data.content[0].reviewCount, 5);
  assert.equal(min4.payload.data.content[1].rating, 4.25);
  assert.equal(min4.payload.data.content[1].reviewCount, 2);
  assert.equal(min4.payload.data.content[2].rating, 4);
  assert.equal(min4.payload.data.content[2].reviewCount, 1);
  assert.equal(min4.payload.data.content[2].primaryCategory.name, 'Café');
  assert.deepEqual(min4.payload.data.content[2].secondaryCategories.map(c => c.id), ['bakery', 'study']);

  const bySecondaryAndRating = await call('/api/places?categoryId=study&minRating=4');
  assert.deepEqual(bySecondaryAndRating.payload.data.content.map(p => p.id), ['hl-loi']);

  const min1 = await call('/api/places?minRating=1');
  assert.deepEqual(min1.payload.data.content.map(p => p.id), ['muoi', 'hl-hue', 'hl-loi', 'closed']);

  const unratedDetail = await call('/api/places/percent-shop');
  assert.equal(unratedDetail.payload.data.rating, null);
  assert.equal(unratedDetail.payload.data.reviewCount, 0);
});

test('GET /api/places rejects unknown attributeIds/amenityIds, unknown/duplicate params, bad minRating, and oversized q with 400', async () => {
  await seedPlaces();
  assert.equal((await call('/api/places?attributeIds=quiet-space')).response.status, 200);
  assert.equal((await call('/api/places?amenityIds=wifi')).response.status, 200);
  const twentyOneAttrs = Array.from({ length: 21 }, (_, i) => `attr-${i + 1}`).join(',');
  const twentyOneAmenities = Array.from({ length: 21 }, (_, i) => `amenity-${i + 1}`).join(',');
  const badQueries = [
    '/api/places?attributeIds=unknown-attr',
    '/api/places?amenityIds=unknown-amenity',
    '/api/places?attributeIds=',
    '/api/places?amenityIds=%20',
    '/api/places?amenityIds=wifi,',
    '/api/places?amenityIds=,wifi',
    '/api/places?amenityIds=wifi,,parking',
    `/api/places?attributeIds=${twentyOneAttrs}`,
    `/api/places?amenityIds=${twentyOneAmenities}`,
    '/api/places?minPrice=10000',
    '/api/places?area=q1',
    '/api/places?unknown=1',
    '/api/places?minRating=3&minRating=4',
    '/api/places?q=a&q=b',
    '/api/places?minRating=0',
    '/api/places?minRating=5.5',
    '/api/places?minRating=NaN',
    '/api/places?minRating=Infinity',
    '/api/places?minRating=',
    '/api/places?q=' + encodeURIComponent('x'.repeat(201)),
    '/api/places?q=' + encodeURIComponent('1 2 3 4 5 6 7 8 9 10 11'),
  ];
  for (const path of badQueries) {
    const res = await call(path);
    assert.equal(res.response.status, 400, `expected 400 for ${path}`);
    assert.equal(res.payload.success, false);
  }
});

test('GET /api/amenities returns 10 canonical amenities for guest and 401 on invalid Bearer', async () => {
  const guest = await call('/api/amenities');
  assert.equal(guest.response.status, 200);
  assert.equal(guest.payload.success, true);
  assert.deepEqual(
    guest.payload.data.map(a => a.id),
    [
      'wifi',
      'parking',
      'air-conditioning',
      'power-outlets',
      'outdoor-seating',
      'card-payment',
      'delivery',
      'takeaway',
      'fitting-room',
      'pet-friendly',
    ],
  );

  const invalid = await call('/api/amenities', { token: 'bad-token' });
  assert.equal(invalid.response.status, 401);
  assert.equal(invalid.payload.code, 'UNAUTHENTICATED');
});

test('GET /api/places filters by attributeIds, amenityIds, and combined 5-way filters with queryAll recording', async () => {
  await seedPlaces();

  // Seeded attributes: exact 50% tie (study-work-friendly on hl-loi) & disadvantage (quiet-space on hl-loi) excluded; merged/archived excluded.
  const drinkAttr = await call('/api/places?attributeIds=drink-quality');
  assert.equal(drinkAttr.response.status, 200);
  assert.deepEqual(drinkAttr.payload.data.content.map(p => p.id), ['muoi', 'hl-hue', 'hl-loi']);

  const studyTie = await call('/api/places?attributeIds=study-work-friendly');
  assert.deepEqual(studyTie.payload.data.content.map(p => p.id), []);

  const multiAttr = await call('/api/places?attributeIds=drink-quality&attributeIds=quiet-space');
  assert.deepEqual(multiAttr.payload.data.content.map(p => p.id), ['hl-hue']);

  // Live review attribute answers work cleanly on an ACTIVE place.
  const liveRev = await call('/api/posts', {
    method: 'POST',
    token: 'access-user-1',
    idempotencyKey: 'live-attr-rev',
    body: {
      postType: 'REVIEW',
      visibility: 'PUBLIC',
      placeId: 'percent-shop',
      content: 'Nhiều mẫu đẹp',
      review: { authorScore: 5, attributes: [{ attributeId: 'style-variety', score: 5 }] },
    },
  });
  assert.equal(liveRev.response.status, 201);
  const styleAttr = await call('/api/places?attributeIds=style-variety');
  assert.deepEqual(styleAttr.payload.data.content.map(p => p.id), ['percent-shop']);

  // Amenity filters: repeated, comma-separated, case-insensitive dedup, AND intersection, and re-seed clearing.
  const wifi = await call('/api/places?amenityIds=wifi');
  assert.deepEqual(wifi.payload.data.content.map(p => p.id), ['muoi', 'hl-hue', 'hl-loi']);

  const wifiParking = await call('/api/places?amenityIds=WiFi,PARKING&amenityIds=wifi');
  assert.deepEqual(wifiParking.payload.data.content.map(p => p.id), ['muoi', 'hl-loi']);

  // Give hl-loi live rating >= 4.0 and hl-hue live rating >= 4.25 so combined 5-way filter hits both, paginating cleanly.
  await call('/api/posts', {
    method: 'POST',
    token: 'access-user-1',
    idempotencyKey: 'comb-r-loi',
    body: {
      postType: 'REVIEW',
      visibility: 'PUBLIC',
      placeId: 'hl-loi',
      content: 'Đồ uống ổn',
      review: { authorScore: 4, attributes: [{ attributeId: 'drink-quality', score: 5 }] },
    },
  });
  await call('/api/posts', {
    method: 'POST',
    token: 'access-user-1',
    idempotencyKey: 'comb-r-hue',
    body: {
      postType: 'REVIEW',
      visibility: 'PUBLIC',
      placeId: 'hl-hue',
      content: 'Đồ uống ngon',
      review: { authorScore: 5, attributes: [{ attributeId: 'drink-quality', score: 5 }, { attributeId: 'quiet-space', score: 5 }] },
    },
  });

  const fiveWay = await call(
    '/api/places?q=highlands&categoryId=cafe&minRating=4&attributeIds=drink-quality&amenityIds=wifi&page=0&size=1',
  );
  assert.equal(fiveWay.response.status, 200);
  assert.equal(fiveWay.payload.data.totalElements, 2);
  assert.equal(fiveWay.payload.data.totalPages, 2);
  assert.equal(fiveWay.payload.data.last, false);
  assert.deepEqual(fiveWay.payload.data.content.map(p => p.id), ['hl-hue']);

  const lastReq = fixture.state.requests.at(-1);
  assert.deepEqual(lastReq.queryAll.attributeIds, ['drink-quality']);
  assert.deepEqual(lastReq.queryAll.amenityIds, ['wifi']);

  // Re-seeding hl-loi without amenities clears its previous amenities.
  const reseed = await call('/__test/seed-place', {
    method: 'POST',
    body: {
      place: {
        id: 'hl-loi',
        name: 'Highlands Coffee',
        primaryCategoryId: 'cafe',
        secondaryCategoryIds: ['bakery', 'study'],
        businessStatus: 'ACTIVE',
        recordStatus: 'ACTIVE',
        priceLevel: 'MODERATE',
        areaId: 'hcm-quan-1',
        location: { address: '86 Lê Lợi, Quận 1, TP.HCM', latitude: 10.77, longitude: 106.7 },
      },
    },
  });
  assert.equal(reseed.response.status, 200);
  const afterClear = await call('/api/places?amenityIds=wifi,parking');
  assert.deepEqual(afterClear.payload.data.content.map(p => p.id), ['muoi']);
});

test('GET /api/areas and GET /api/places priceLevels/areaIds filtering, 7-way query, and 400 guards', async () => {
  const guestAreas = await call('/api/areas');
  assert.equal(guestAreas.response.status, 200);
  assert.equal(guestAreas.payload.success, true);
  assert.equal(guestAreas.payload.data.length, 13);
  assert.deepEqual(guestAreas.payload.data[0], { id: 'hcm-quan-1', name: 'Quận 1', city: 'TP.HCM' });
  assert.deepEqual(guestAreas.payload.data[12], { id: 'dn-hai-chau', name: 'Hải Châu', city: 'Đà Nẵng' });

  const badAuthAreas = await call('/api/areas', { token: 'bad-token' });
  assert.equal(badAuthAreas.response.status, 401);
  assert.equal(badAuthAreas.payload.code, 'UNAUTHENTICATED');

  await seedPlaces();

  const detail = await call('/api/places/hl-loi');
  assert.equal(detail.response.status, 200);
  assert.equal(detail.payload.data.priceLevel, 'MODERATE');
  assert.deepEqual(detail.payload.data.area, { id: 'hcm-quan-1', name: 'Quận 1', city: 'TP.HCM' });

  const unpricedDetail = await call('/api/places/percent-shop');
  assert.equal(unpricedDetail.payload.data.priceLevel, null);
  assert.equal(unpricedDetail.payload.data.area, null);

  const byPrice = await call('/api/places?priceLevels=budget,MODERATE');
  assert.equal(byPrice.response.status, 200);
  assert.deepEqual(byPrice.payload.data.content.map(p => p.id), ['muoi', 'hl-loi', 'closed']);

  const byArea = await call('/api/places?areaIds=HCM-Quan-1&areaIds=dl-da-lat');
  assert.equal(byArea.response.status, 200);
  assert.deepEqual(byArea.payload.data.content.map(p => p.id), ['muoi', 'hl-hue', 'hl-loi', 'closed']);

  // The form post-service understands: an inclusive 1..4 price range and a single areaId.
  const byRange = await call('/api/places?minPriceLevel=1&maxPriceLevel=2');
  assert.deepEqual(byRange.payload.data.content.map(p => p.id), byPrice.payload.data.content.map(p => p.id));
  const byOneArea = await call('/api/places?areaId=hcm-quan-1');
  assert.ok(byOneArea.payload.data.content.length > 0);
  assert.ok(byOneArea.payload.data.content.every(p => p.area?.id === 'hcm-quan-1'));
  assert.equal((await call('/api/places?minPriceLevel=5')).response.status, 400);

  await call('/api/posts', {
    method: 'POST',
    token: 'access-user-1',
    idempotencyKey: 'comb-7-loi',
    body: {
      postType: 'REVIEW',
      visibility: 'PUBLIC',
      placeId: 'hl-loi',
      content: 'Tốt',
      review: { authorScore: 4, attributes: [{ attributeId: 'drink-quality', score: 5 }] },
    },
  });
  await call('/api/posts', {
    method: 'POST',
    token: 'access-user-1',
    idempotencyKey: 'comb-7-hue',
    body: {
      postType: 'REVIEW',
      visibility: 'PUBLIC',
      placeId: 'hl-hue',
      content: 'Tuyệt',
      review: { authorScore: 5, attributes: [{ attributeId: 'drink-quality', score: 5 }] },
    },
  });

  const sevenWayP0 = await call(
    '/api/places?q=highlands&categoryId=cafe&minRating=4&attributeIds=drink-quality&amenityIds=wifi&priceLevels=MODERATE,UPSCALE&areaIds=hcm-quan-1&page=0&size=1',
  );
  assert.equal(sevenWayP0.response.status, 200);
  assert.equal(sevenWayP0.payload.data.totalElements, 2);
  assert.equal(sevenWayP0.payload.data.totalPages, 2);
  assert.equal(sevenWayP0.payload.data.last, false);
  assert.deepEqual(sevenWayP0.payload.data.content.map(p => p.id), ['hl-hue']);

  const lastReq = fixture.state.requests.at(-1);
  assert.deepEqual(lastReq.queryAll.priceLevels, ['MODERATE,UPSCALE']);
  assert.deepEqual(lastReq.queryAll.areaIds, ['hcm-quan-1']);

  const sevenWayP1 = await call(
    '/api/places?q=highlands&categoryId=cafe&minRating=4&attributeIds=drink-quality&amenityIds=wifi&priceLevels=MODERATE,UPSCALE&areaIds=hcm-quan-1&page=1&size=1',
  );
  assert.equal(sevenWayP1.payload.data.last, true);
  assert.deepEqual(sevenWayP1.payload.data.content.map(p => p.id), ['hl-loi']);

  const twentyOnePrices = Array.from({ length: 21 }, () => 'BUDGET').join(',');
  const twentyOneAreas = Array.from({ length: 21 }, (_, i) => `area-${i + 1}`).join(',');
  for (const badPath of [
    '/api/places?priceLevels=',
    '/api/places?priceLevels=CHEAP',
    '/api/places?priceLevels=BUDGET,',
    `/api/places?priceLevels=${twentyOnePrices}`,
    '/api/places?areaIds=',
    '/api/places?areaIds=unknown-area',
    `/api/places?areaIds=${twentyOneAreas}`,
    '/api/places?minPrice=1000',
    '/api/places?maxPrice=5000',
    '/api/places?priceRange=BUDGET',
    '/api/places?priceLevel=BUDGET',
    '/api/places?area=q1',
    '/api/places?district=q1',
    '/api/places?radius=5',
  ]) {
    const res = await call(badPath);
    assert.equal(res.response.status, 400, `expected 400 for ${badPath}`);
    assert.equal(res.payload.success, false);
  }
});
