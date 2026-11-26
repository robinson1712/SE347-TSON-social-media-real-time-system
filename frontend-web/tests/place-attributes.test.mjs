import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_ADVANTAGE_LIMIT,
  DEFAULT_DISADVANTAGE_LIMIT,
  formatAttributeAverage,
  formatAttributeRatio,
  formatAttributeRespondents,
  normalizePlaceAttributes,
  placeAttributesApiPath,
  summarizePlaceAttributes,
} from '../src/lib/place-attributes.ts';
import { createFixture } from './backend-fixture.mjs';

const OFFICIAL_NAMES = {
  'drink-quality': 'Chất lượng đồ uống',
  'quiet-space': 'Không gian yên tĩnh',
  'service-quality': 'Chất lượng phục vụ',
  'study-work-friendly': 'Phù hợp học tập/làm việc',
  'comfortable-space': 'Không gian thoải mái',
  'food-quality': 'Chất lượng món ăn',
  hygiene: 'Vệ sinh',
  'staff-attitude': 'Thái độ nhân viên',
  'fitting-room-experience': 'Trải nghiệm phòng thử',
  'style-variety': 'Đa dạng mẫu mã',
  'value-for-money': 'Tương xứng giá – chất lượng',
  'parking-convenience': 'Chỗ gửi xe thuận tiện',
};

function makeReviewsForScores(placeId, attributeId, scores, prefix = 'author') {
  return scores.map((score, index) => ({
    id: `rev-${attributeId}-${index}`,
    authorId: `${prefix}-${index + 1}`,
    placeId,
    postType: 'REVIEW',
    publishStatus: 'PUBLISHED',
    publishedAt: `2026-11-${String((index % 20) + 1).padStart(2, '0')}T10:00:00Z`,
    attributes: [{ attributeId, score }],
  }));
}

function buildTwelveAttributeReviews(placeId) {
  return [
    // 7 Advantages (ordered by positiveCount DESC, then exact positiveRatio DESC)
    ...makeReviewsForScores(placeId, 'drink-quality', [5, 5, 5, 5, 4, 4]), // +6/6 = 1.00
    ...makeReviewsForScores(placeId, 'food-quality', [5, 5, 5, 4, 4]), // +5/5 = 1.00
    ...makeReviewsForScores(placeId, 'service-quality', [5, 5, 4, 4, 4, 2]), // +5/6 = 0.8333
    ...makeReviewsForScores(placeId, 'comfortable-space', [5, 5, 4, 4, 3]), // +4/5 = 0.80
    ...makeReviewsForScores(placeId, 'hygiene', [5, 4, 4, 2]), // +3/4 = 0.75
    ...makeReviewsForScores(placeId, 'style-variety', [5, 4, 4, 3, 2]), // +3/5 = 0.60 (beats +2/3 by positiveCount)
    ...makeReviewsForScores(placeId, 'value-for-money', [5, 4, 3]), // +2/3 = 0.6667
    // 3 Disadvantages (ordered by negativeCount DESC, then exact negativeRatio DESC)
    ...makeReviewsForScores(placeId, 'quiet-space', [1, 1, 2, 2, 4]), // -4/5 = 0.80
    ...makeReviewsForScores(placeId, 'fitting-room-experience', [1, 2, 2, 4]), // -3/4 = 0.75
    ...makeReviewsForScores(placeId, 'study-work-friendly', [1, 2, 4]), // -2/3 = 0.6667
    // 2 Unclassified (<= 50% positive and <= 50% negative -> hidden in both collapsed and expanded)
    ...makeReviewsForScores(placeId, 'staff-attitude', [5, 4, 2, 3]), // 50% positive
    ...makeReviewsForScores(placeId, 'parking-convenience', [3, 3, 4, 2]), // 25% positive, 25% negative
  ];
}

async function startFixture(t) {
  const fixture = createFixture({ port: 0 });
  await fixture.listen();
  const baseUrl = `http://127.0.0.1:${fixture.server.address().port}`;
  t.after(() => fixture.close());
  async function call(path, { method = 'GET', token, body } = {}) {
    const res = await fetch(baseUrl + path, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, json: await res.json() };
  }
  return { fixture, baseUrl, call };
}

test('PB-24 AC1: each author contributes only one latest effective answer per attribute and deleted reviews are excluded', () => {
  const reviews = [
    // Author 1: older review answered drink-quality=5 and quiet-space=1; newer review updated drink-quality=2 and omitted quiet-space.
    {
      id: 'r1',
      authorId: 'u-1',
      placeId: 'p-1',
      postType: 'REVIEW',
      publishStatus: 'PUBLISHED',
      publishedAt: '2026-10-01T10:00:00Z',
      attributes: [
        { attributeId: 'drink-quality', score: 5 },
        { attributeId: 'quiet-space', score: 1 },
      ],
    },
    {
      id: 'r2',
      authorId: 'u-1',
      placeId: 'p-1',
      postType: 'REVIEW',
      publishStatus: 'PUBLISHED',
      publishedAt: '2026-11-05T10:00:00Z',
      attributes: [{ attributeId: 'drink-quality', score: 2 }],
    },
    // Author 1: newer DELETED review must not override r2 or affect n.
    {
      id: 'r3',
      authorId: 'u-1',
      placeId: 'p-1',
      postType: 'REVIEW',
      publishStatus: 'DELETED',
      publishedAt: '2026-11-10T10:00:00Z',
      attributes: [
        { attributeId: 'drink-quality', score: 5 },
        { attributeId: 'quiet-space', score: 5 },
      ],
    },
    // Author 2: answered drink-quality=2 and quiet-space=2; pending/deleted reviews from Author 3 ignored.
    {
      id: 'r4',
      authorId: 'u-2',
      placeId: 'p-1',
      postType: 'REVIEW',
      publishStatus: 'PUBLISHED',
      publishedAt: '2026-11-02T10:00:00Z',
      attributes: [
        { attributeId: 'drink-quality', score: 2 },
        { attributeId: 'quiet-space', score: 2 },
      ],
    },
    {
      id: 'r5',
      authorId: 'u-3',
      placeId: 'p-1',
      postType: 'REVIEW',
      publishStatus: 'DELETED',
      publishedAt: '2026-11-06T10:00:00Z',
      attributes: [{ attributeId: 'drink-quality', score: 5 }],
    },
    // Author 4: left attributes unanswered (must never default to 3 or inflate n).
    {
      id: 'r6',
      authorId: 'u-4',
      placeId: 'p-1',
      postType: 'REVIEW',
      publishStatus: 'PUBLISHED',
      publishedAt: '2026-11-07T10:00:00Z',
      attributes: [],
    },
  ];

  const summary = summarizePlaceAttributes({
    placeId: 'p-1',
    reviews,
    attributeNames: OFFICIAL_NAMES,
    expanded: true,
  });

  assert.equal(summary.advantages.length, 0);
  assert.equal(summary.disadvantages.length, 2);
  const byId = Object.fromEntries(summary.disadvantages.map(item => [item.attributeId, item]));
  // drink-quality: u-1 -> 2 (from r2), u-2 -> 2 => n=2, avg=2, negativeRatio=1
  assert.deepEqual(byId['drink-quality'], {
    attributeId: 'drink-quality',
    name: 'Chất lượng đồ uống',
    averageScore: 2,
    respondents: 2,
    negativeRatio: 1,
  });
  // quiet-space: u-1 -> 1 (preserved from r1 because r2 omitted it), u-2 -> 2 => n=2, avg=1.5, negativeRatio=1
  assert.deepEqual(byId['quiet-space'], {
    attributeId: 'quiet-space',
    name: 'Không gian yên tĩnh',
    averageScore: 1.5,
    respondents: 2,
    negativeRatio: 1,
  });
  assert.equal(Object.hasOwn(byId['drink-quality'], 'positiveRatio'), false);
});

test('PB-24 AC2: strict > 50% threshold hides [5,4,2,3], classifies +5 as Advantage (60%) and [1,2,2,4] as Disadvantage (75%)', () => {
  // [5,4,2,3] -> 2/4 = 50% positive -> unclassified, hidden
  const fiftyPercent = summarizePlaceAttributes({
    placeId: 'p-ac2',
    reviews: makeReviewsForScores('p-ac2', 'drink-quality', [5, 4, 2, 3]),
    attributeNames: OFFICIAL_NAMES,
  });
  assert.deepEqual(fiftyPercent, {
    placeId: 'p-ac2',
    advantages: [],
    disadvantages: [],
    hasMore: false,
  });

  // Adding 5 -> [5,4,2,3,5] -> 3/5 = 60% -> Advantage with n=5, avg=3.8
  const sixtyPercent = summarizePlaceAttributes({
    placeId: 'p-ac2',
    reviews: [
      ...makeReviewsForScores('p-ac2', 'drink-quality', [5, 4, 2, 3, 5], 'pos'),
      ...makeReviewsForScores('p-ac2', 'quiet-space', [1, 2, 2, 4], 'neg'),
    ],
    attributeNames: OFFICIAL_NAMES,
  });
  assert.deepEqual(sixtyPercent.advantages, [
    {
      attributeId: 'drink-quality',
      name: 'Chất lượng đồ uống',
      averageScore: 3.8,
      respondents: 5,
      positiveRatio: 0.6,
    },
  ]);
  assert.equal(Object.hasOwn(sixtyPercent.advantages[0], 'negativeRatio'), false);
  // [1,2,2,4] -> 3/4 = 75% negative -> Disadvantage with n=4, avg=2.25
  assert.deepEqual(sixtyPercent.disadvantages, [
    {
      attributeId: 'quiet-space',
      name: 'Không gian yên tĩnh',
      averageScore: 2.25,
      respondents: 4,
      negativeRatio: 0.75,
    },
  ]);
  assert.equal(Object.hasOwn(sixtyPercent.disadvantages[0], 'positiveRatio'), false);
  assert.equal(sixtyPercent.hasMore, false);
});

test('PB-24 AC3 & AC4: default caps at 5 advantages + 2 disadvantages with hasMore=true and expanded=true shows all 7 + 3 with 0 unclassified', () => {
  const reviews = buildTwelveAttributeReviews('p-12');

  const collapsed = summarizePlaceAttributes({
    placeId: 'p-12',
    reviews,
    attributeNames: OFFICIAL_NAMES,
    expanded: false,
  });
  assert.equal(collapsed.advantages.length, DEFAULT_ADVANTAGE_LIMIT);
  assert.equal(collapsed.disadvantages.length, DEFAULT_DISADVANTAGE_LIMIT);
  assert.equal(collapsed.hasMore, true);
  assert.deepEqual(
    collapsed.advantages.map(a => a.attributeId),
    ['drink-quality', 'food-quality', 'service-quality', 'comfortable-space', 'hygiene'],
  );
  assert.deepEqual(
    collapsed.disadvantages.map(d => d.attributeId),
    ['quiet-space', 'fitting-room-experience'],
  );

  const expanded = summarizePlaceAttributes({
    placeId: 'p-12',
    reviews,
    attributeNames: OFFICIAL_NAMES,
    expanded: true,
  });
  assert.equal(expanded.advantages.length, 7);
  assert.equal(expanded.disadvantages.length, 3);
  assert.equal(expanded.hasMore, false);
  assert.deepEqual(
    expanded.advantages.map(a => a.attributeId),
    ['drink-quality', 'food-quality', 'service-quality', 'comfortable-space', 'hygiene', 'style-variety', 'value-for-money'],
  );
  assert.deepEqual(
    expanded.disadvantages.map(d => d.attributeId),
    ['quiet-space', 'fitting-room-experience', 'study-work-friendly'],
  );
  const allShownIds = new Set([
    ...expanded.advantages.map(a => a.attributeId),
    ...expanded.disadvantages.map(d => d.attributeId),
  ]);
  assert.equal(allShownIds.has('staff-attitude'), false);
  assert.equal(allShownIds.has('parking-convenience'), false);
});

test('PB-24 UI helpers format API path, scores, respondents, ratios and defensively filter <= 50% items', () => {
  assert.equal(placeAttributesApiPath('place 1/a', false), '/api/places/place%201%2Fa/attributes?expanded=false');
  assert.equal(placeAttributesApiPath('place-1', true), '/api/places/place-1/attributes?expanded=true');

  assert.equal(formatAttributeAverage(4.6), '4,6/5');
  assert.equal(formatAttributeAverage(1.75), '1,75/5');
  assert.equal(formatAttributeRespondents(20), '20 người phản hồi');
  assert.equal(formatAttributeRatio(0.9, 'advantage'), '90% tích cực');
  assert.equal(formatAttributeRatio(0.75, 'disadvantage'), '75% tiêu cực');
  assert.equal(formatAttributeRatio(0.6667, 'advantage'), '66,7% tích cực');
  assert.equal(formatAttributeRatio(undefined, 'advantage'), null);

  const normalized = normalizePlaceAttributes(
    {
      placeId: 'p-1',
      advantages: [
        { attributeId: 'a1', name: 'Ưu 1', averageScore: 4.8, respondents: 10, positiveRatio: 0.9 },
        // Exactly 50% must be filtered out defensively
        { attributeId: 'neutral', name: 'Trung tính 50%', averageScore: 3.5, respondents: 4, positiveRatio: 0.5 },
        { attributeId: 'a2', name: 'Ưu 2', averageScore: 4.5, respondents: 8, positiveRatio: 0.75 },
        { attributeId: 'a3', name: 'Ưu 3', averageScore: 4.4, respondents: 7, positiveRatio: 0.71 },
        { attributeId: 'a4', name: 'Ưu 4', averageScore: 4.3, respondents: 6, positiveRatio: 0.67 },
        { attributeId: 'a5', name: 'Ưu 5', averageScore: 4.2, respondents: 5, positiveRatio: 0.6 },
        { attributeId: 'a6', name: 'Ưu 6', averageScore: 4.1, respondents: 4, positiveRatio: 0.75 },
      ],
      disadvantages: [
        { attributeId: 'd1', name: 'Nhược 1', averageScore: 1.5, respondents: 4, negativeRatio: 0.75 },
        { attributeId: 'd2', name: 'Nhược 2', averageScore: 1.8, respondents: 3, negativeRatio: 0.67 },
        { attributeId: 'd3', name: 'Nhược 3', averageScore: 2.0, respondents: 3, negativeRatio: 0.67 },
      ],
      hasMore: false,
    },
    false,
  );
  assert.equal(normalized.advantages.length, 5);
  assert.equal(normalized.disadvantages.length, 2);
  assert.equal(normalized.advantages.some(a => a.attributeId === 'neutral'), false);
  assert.equal(normalized.hasMore, true);
});

test('PB-24 HTTP fixture contract matches PB-02 OpenAPI schema and PB-23/PB-24 AC1–AC4', async t => {
  const { call } = await startFixture(t);

  // Unknown place -> 404; invalid token -> 401
  assert.equal((await call('/api/places/missing-place/attributes')).status, 404);
  assert.equal((await call('/api/places/place-test/attributes', { token: 'invalid-token' })).status, 401);

  // Seed place with 12 attributes (7 advantages, 3 disadvantages, 2 unclassified) + duplicate/deleted reviews
  const seededPlace = await call('/__test/seed-place', {
    method: 'POST',
    body: {
      id: 'place-contract-12',
      name: 'Tổ hợp 12 thuộc tính',
      primaryCategoryId: 'cafe',
      secondaryCategoryIds: ['restaurant-food', 'fashion-store'],
      attributeNames: { 'parking-convenience': 'Chỗ gửi xe thuận tiện' },
    },
  });
  assert.equal(seededPlace.status, 200);

  for (const rev of buildTwelveAttributeReviews('place-contract-12')) {
    const seeded = await call('/__test/seed-place-review', { method: 'POST', body: rev });
    assert.equal(seeded.status, 200);
  }
  // Extra older review by same author + deleted review must not alter counts
  await call('/__test/seed-place-review', {
    method: 'POST',
    body: {
      id: 'older-dup',
      authorId: 'author-1',
      placeId: 'place-contract-12',
      publishStatus: 'PUBLISHED',
      publishedAt: '2026-09-01T00:00:00Z',
      attributes: [{ attributeId: 'drink-quality', score: 1 }],
    },
  });
  await call('/__test/seed-place-review', {
    method: 'POST',
    body: {
      id: 'deleted-rev',
      authorId: 'author-99',
      placeId: 'place-contract-12',
      publishStatus: 'DELETED',
      publishedAt: '2026-11-25T00:00:00Z',
      attributes: [{ attributeId: 'staff-attitude', score: 5 }],
    },
  });

  // Guest read (expanded=false default)
  const collapsed = await call('/api/places/place-contract-12/attributes?expanded=false');
  assert.equal(collapsed.status, 200);
  assert.equal(collapsed.json.success, true);
  assert.equal(collapsed.json.data.placeId, 'place-contract-12');
  assert.equal(collapsed.json.data.advantages.length, 5);
  assert.equal(collapsed.json.data.disadvantages.length, 2);
  assert.equal(collapsed.json.data.hasMore, true);
  assert.equal(collapsed.json.data.advantages[0].attributeId, 'drink-quality');
  assert.equal(collapsed.json.data.advantages[0].respondents, 6);
  for (const adv of collapsed.json.data.advantages) {
    assert.equal(Object.hasOwn(adv, 'positiveRatio'), true);
    assert.equal(Object.hasOwn(adv, 'negativeRatio'), false);
  }
  for (const dis of collapsed.json.data.disadvantages) {
    assert.equal(Object.hasOwn(dis, 'negativeRatio'), true);
    assert.equal(Object.hasOwn(dis, 'positiveRatio'), false);
  }

  // Authenticated read (expanded=true)
  const expanded = await call('/api/places/place-contract-12/attributes?expanded=true', { token: 'access-user-1' });
  assert.equal(expanded.status, 200);
  assert.equal(expanded.json.data.advantages.length, 7);
  assert.equal(expanded.json.data.disadvantages.length, 3);
  assert.equal(expanded.json.data.hasMore, false);
  assert.deepEqual(
    expanded.json.data.advantages.map(a => a.attributeId),
    ['drink-quality', 'food-quality', 'service-quality', 'comfortable-space', 'hygiene', 'style-variety', 'value-for-money'],
  );
  assert.deepEqual(
    expanded.json.data.disadvantages.map(d => d.attributeId),
    ['quiet-space', 'fitting-room-experience', 'study-work-friendly'],
  );
});
