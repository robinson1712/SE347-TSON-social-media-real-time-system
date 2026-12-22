import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_MAX_ADVANTAGES,
  DEFAULT_MAX_DISADVANTAGES,
  PLACE_PRICE_LEVELS,
  attributeLabel,
  buildGoogleMapsDirectionsUrl,
  businessStatusLabel,
  categoryDisplayName,
  categoryLabel,
  formatCoordinate,
  isPlaceInteractionClosed,
  parsePlaceAreaSummary,
  parsePlaceAttributes,
  parsePlaceDetail,
  parsePlacePostPage,
  parsePlacePostRead,
  parseFanpageReviewReply,
  parseFanpageReviewReplies,
  parsePlaceRating,
  parseReviewRatingSummary,
  priceLevelLabel,
  priceLevelShortLabel,
  resolveVisiblePlaceCoverImageUrl,
} from '../src/lib/place-contract.ts';

test('AT-43 buildGoogleMapsDirectionsUrl produces exact Google Maps URL and normalizes -0 and small exponents', () => {
  assert.equal(
    buildGoogleMapsDirectionsUrl(10.7735, 106.6590),
    'https://www.google.com/maps/dir/?api=1&destination=10.7735%2C106.659',
  );
  assert.equal(formatCoordinate(-0), '0');
  assert.equal(formatCoordinate(1e-7), '0.0000001');
  assert.equal(
    buildGoogleMapsDirectionsUrl(-0, 1e-7),
    'https://www.google.com/maps/dir/?api=1&destination=0%2C0.0000001',
  );
  assert.equal(buildGoogleMapsDirectionsUrl(null, null), null);
  assert.equal(buildGoogleMapsDirectionsUrl(10.77, null), null);
  assert.equal(buildGoogleMapsDirectionsUrl(91, 106), null);
  assert.equal(buildGoogleMapsDirectionsUrl(Number.NaN, 106), null);
});

test('parsePlaceDetail accepts valid Place with coords or both-null coords and rejects one-sided null or bad enums', () => {
  const valid = {
    id: 'place/a b#1',
    name: 'Cà phê Góc Sân',
    primaryCategoryId: 'cafe',
    secondaryCategoryIds: ['restaurant-food'],
    businessStatus: 'ACTIVE',
    recordStatus: 'ACTIVE',
    location: { address: '227 Nguyễn Văn Cừ', latitude: 10.7735, longitude: 106.659 },
  };
  assert.deepEqual(parsePlaceDetail(valid), valid);
  assert.equal(parsePlaceDetail({ ...valid, location: { address: '227 NVC', latitude: null, longitude: null } })?.location.latitude, null);
  assert.equal(parsePlaceDetail({ ...valid, location: { address: '227 NVC', latitude: 10.77, longitude: null } }), null);
  assert.equal(parsePlaceDetail({ ...valid, businessStatus: 'UNKNOWN' }), null);
  assert.equal(parsePlaceDetail({ ...valid, secondaryCategoryIds: ['cafe', 'cafe'] }), null);
  assert.equal(categoryLabel('cafe'), 'Café');
  assert.equal(categoryLabel('future-cat'), 'future-cat');
  assert.equal(businessStatusLabel('TEMPORARILY_CLOSED'), 'Tạm đóng cửa');

  assert.deepEqual([...PLACE_PRICE_LEVELS], ['BUDGET', 'MODERATE', 'UPSCALE', 'LUXURY']);
  assert.equal(priceLevelShortLabel('UPSCALE'), '$$$');
  assert.equal(priceLevelLabel('BUDGET', 'vi'), '$ · Bình dân (< 50k)');
  assert.equal(priceLevelLabel('BUDGET', 'en'), '$ · Budget (< 50k)');
  assert.deepEqual(parsePlaceAreaSummary({ id: ' hcm-quan-1 ', name: ' Quận 1 ', city: ' TP.HCM ' }), {
    id: 'hcm-quan-1',
    name: 'Quận 1',
    city: 'TP.HCM',
  });
  assert.equal(parsePlaceAreaSummary({ id: '', name: 'Quận 1', city: 'TP.HCM' }), null);

  const withPriceAndArea = {
    ...valid,
    priceLevel: 'MODERATE',
    area: { id: 'hcm-quan-1', name: 'Quận 1', city: 'TP.HCM' },
  };
  assert.deepEqual(parsePlaceDetail(withPriceAndArea), withPriceAndArea);
  assert.deepEqual(parsePlaceDetail({ ...valid, priceLevel: null, area: null }), { ...valid, priceLevel: null, area: null });
  assert.equal(parsePlaceDetail({ ...valid, priceLevel: 'CHEAP' }), null);
  assert.equal(parsePlaceDetail({ ...valid, area: { id: '' } }), null);

  assert.deepEqual(
    parsePlaceDetail({ ...valid, coverImageUrl: '/api/media/m-1/content/media.jpg' }),
    { ...valid, coverImageUrl: '/api/media/m-1/content/media.jpg' },
  );
  assert.deepEqual(
    parsePlaceDetail({ ...valid, coverImageUrl: 'https://cdn.example.test/cover.jpg' }),
    { ...valid, coverImageUrl: 'https://cdn.example.test/cover.jpg' },
  );
  assert.deepEqual(parsePlaceDetail({ ...valid, coverImageUrl: null }), { ...valid, coverImageUrl: null });
  assert.equal(parsePlaceDetail({ ...valid, coverImageUrl: 'javascript:alert(1)' }), null);
  assert.equal(parsePlaceDetail({ ...valid, coverImageUrl: '   ' }), null);
  assert.equal(parsePlaceDetail({ ...valid, coverImageUrl: '/etc/passwd' }), null);

  assert.equal(resolveVisiblePlaceCoverImageUrl('/api/media/m-1/content/media.jpg', true), '/api/media/m-1/content/media.jpg');
  assert.equal(resolveVisiblePlaceCoverImageUrl('/api/media/m-1/content/media.jpg', false), '/api/media/m-1/content/media.jpg');
  assert.equal(resolveVisiblePlaceCoverImageUrl('/api/media/m-1/other', false), null);
  assert.equal(resolveVisiblePlaceCoverImageUrl('https://cdn.example.test/cover.jpg', false), 'https://cdn.example.test/cover.jpg');
  assert.equal(resolveVisiblePlaceCoverImageUrl('javascript:alert(1)', true), null);
  assert.equal(resolveVisiblePlaceCoverImageUrl(null, true), null);
});

test('parsePlaceRating enforces PB-02 rating/nReview invariant', () => {
  assert.deepEqual(parsePlaceRating({ placeId: 'place-1', rating: 4.5, nReview: 2, summaryVersion: 1 }), {
    placeId: 'place-1', rating: 4.5, nReview: 2, summaryVersion: 1,
  });
  assert.equal(parsePlaceRating({ placeId: 'place-1', rating: null, nReview: 0, summaryVersion: 1 })?.rating, null);
  assert.equal(parsePlaceRating({ placeId: 'place-1', rating: 4, nReview: 0, summaryVersion: 1 }), null);
  assert.equal(parsePlaceRating({ placeId: 'place-1', rating: null, nReview: 1, summaryVersion: 1 }), null);
  assert.equal(parsePlaceRating({ placeId: 'place-1', rating: 5.5, nReview: 1, summaryVersion: 1 }), null);
});

test('parsePlacePostRead enforces strict PostFull vs ANONYMOUS_READ_ONLY privacy boundary', () => {
  const anon = {
    postId: 'rev-1', postType: 'REVIEW', visibility: 'FRIENDS', placeId: 'place-1',
    accessMode: 'ANONYMOUS_READ_ONLY', author: null, authorDisplay: 'Người dùng ẩn danh',
    content: 'Quán yên tĩnh', publishStatus: 'PUBLISHED',
    permissions: { canViewAuthor: false, canReact: false, canComment: false, canRate: false },
  };
  assert.deepEqual(parsePlacePostRead(anon), anon);
  // Leaky ANONYMOUS_READ_ONLY variants must be rejected
  assert.equal(parsePlacePostRead({ ...anon, author: { id: 'u1' } }), null);
  assert.equal(parsePlacePostRead({ ...anon, mediaUrls: ['/api/media/m1/content/a.png'] }), null);
  assert.equal(parsePlacePostRead({ ...anon, permissions: { ...anon.permissions, canReact: true } }), null);
  assert.equal(parsePlacePostRead({ ...anon, authorDisplay: 'Real Name' }), null);

  const fullReview = {
    postId: 'rev-2', postType: 'REVIEW', visibility: 'PUBLIC', placeId: 'place-1',
    accessMode: 'FULL', author: { id: 'u2', displayName: 'Bạn Kiểm Thử' },
    content: 'Đồ uống ngon', publishedAt: '2026-11-22T10:00:00Z', mediaUrls: [],
    publishStatus: 'PUBLISHED',
    permissions: { canViewAuthor: true, canReact: true, canComment: true, canRate: true },
    review: { authorScore: 5, attributes: [{ attributeId: 'drink-quality', score: 5 }] },
  };
  assert.deepEqual(parsePlacePostRead(fullReview), fullReview);
  assert.equal(parsePlacePostRead({ ...fullReview, review: undefined }), null);
  assert.equal(parsePlacePostRead({ ...fullReview, postType: 'SHARE' }), null);
  assert.equal(parsePlacePostRead({ ...fullReview, review: { authorScore: 4.5 } }), null);
  assert.equal(
    parsePlacePostRead({ ...fullReview, review: { authorScore: 5, attributes: [{ attributeId: 'drink-quality', score: 4.5 }] } }),
    null,
  );

  const page = parsePlacePostPage({ content: [anon, fullReview], page: 0, size: 20, totalElements: 2, totalPages: 1, last: true });
  assert.equal(page?.content.length, 2);
  assert.equal(parsePlacePostPage({ content: [{ bad: true }], page: 0, size: 20, totalElements: 1, totalPages: 1, last: true }), null);

  const withEditMeta = parsePlacePostRead({ ...fullReview, editCount: 1, version: 3 });
  assert.equal(withEditMeta?.editCount, 1);
  assert.equal(withEditMeta?.version, 3);
  assert.equal(parsePlacePostRead({ ...fullReview, editCount: 3 }), null);
  assert.equal(parsePlacePostRead({ ...fullReview, version: 0 }), null);
});

test('parseReviewRatingSummary validates guest, authenticated, and malformed summaries', () => {
  const guest = {
    reviewId: 'r1',
    authorScore: 5,
    communityCount: 0,
    communityAverage: null,
    reviewScore: 5,
    weight: 1,
    summaryVersion: 1,
  };
  assert.deepEqual(parseReviewRatingSummary(guest), guest);

  const rated = {
    reviewId: 'r1',
    authorScore: 5,
    communityCount: 1,
    communityAverage: 3,
    reviewScore: 4,
    weight: 2,
    myScore: 3,
    summaryVersion: 2,
  };
  assert.deepEqual(parseReviewRatingSummary(rated), rated);
  assert.deepEqual(parseReviewRatingSummary({ ...rated, myScore: null }), { ...rated, myScore: null });

  assert.equal(parseReviewRatingSummary({ ...guest, authorScore: 0 }), null);
  assert.equal(parseReviewRatingSummary({ ...guest, communityCount: 0, communityAverage: 4 }), null);
  assert.equal(parseReviewRatingSummary({ ...rated, myScore: 6 }), null);
  assert.equal(parseReviewRatingSummary({ ...guest, reviewId: '' }), null);
});

test('isPlaceInteractionClosed and localized businessStatusLabel enforce closure rules', () => {
  assert.equal(isPlaceInteractionClosed(null), false);
  assert.equal(isPlaceInteractionClosed(undefined), false);
  assert.equal(isPlaceInteractionClosed({ businessStatus: 'ACTIVE', recordStatus: 'ACTIVE' }), false);
  assert.equal(isPlaceInteractionClosed({ businessStatus: 'TEMPORARILY_CLOSED', recordStatus: 'ACTIVE' }), false);
  assert.equal(isPlaceInteractionClosed({ businessStatus: 'PERMANENTLY_CLOSED', recordStatus: 'ACTIVE' }), true);
  assert.equal(isPlaceInteractionClosed({ businessStatus: 'RELOCATED', recordStatus: 'ACTIVE' }), true);
  assert.equal(isPlaceInteractionClosed({ businessStatus: 'ACTIVE', recordStatus: 'ARCHIVED' }), true);
  assert.equal(isPlaceInteractionClosed({ businessStatus: 'ACTIVE', recordStatus: 'MERGED' }), true);

  assert.equal(businessStatusLabel('TEMPORARILY_CLOSED', 'en'), 'Temporarily closed');
  assert.equal(businessStatusLabel('ACTIVE', 'en'), 'Active');
  assert.equal(businessStatusLabel('PERMANENTLY_CLOSED', 'en'), 'Permanently closed');
  assert.equal(businessStatusLabel('RELOCATED', 'en'), 'Relocated');
  assert.equal(businessStatusLabel('TEMPORARILY_CLOSED'), 'Tạm đóng cửa');
});

const adv = (id, name, positiveRatio = 0.85, respondents = 10, averageScore = 4.4) => ({
  attributeId: id,
  name,
  averageScore,
  respondents,
  positiveRatio,
});

const dis = (id, name, negativeRatio = 0.75, respondents = 4, averageScore = 2.25) => ({
  attributeId: id,
  name,
  averageScore,
  respondents,
  negativeRatio,
});

test('parsePlaceAttributes accepts valid summary, enforces AT-27 >50% strict filter, and applies AT-29 5/2 default cap', () => {
  assert.equal(DEFAULT_MAX_ADVANTAGES, 5);
  assert.equal(DEFAULT_MAX_DISADVANTAGES, 2);

  const basic = parsePlaceAttributes({
    placeId: 'place-25',
    advantages: [adv('drink-quality', 'Chất lượng đồ uống', 0.9, 20, 4.6)],
    disadvantages: [dis('quiet-space', 'Không gian yên tĩnh', 0.75, 4, 2.25)],
    hasMore: false,
  });
  assert.deepEqual(basic, {
    placeId: 'place-25',
    advantages: [adv('drink-quality', 'Chất lượng đồ uống', 0.9, 20, 4.6)],
    disadvantages: [dis('quiet-space', 'Không gian yên tĩnh', 0.75, 4, 2.25)],
    hasMore: false,
  });

  // AT-27: exact 50% (0.5) and <50% items must be excluded from both buckets
  const filtered = parsePlaceAttributes({
    placeId: 'place-25',
    advantages: [
      adv('drink-quality', 'Chất lượng đồ uống', 0.5, 4, 3.5),
      adv('service-quality', 'Chất lượng phục vụ', 0.4, 5, 3.2),
      adv('quiet-space', 'Không gian yên tĩnh', 0.51, 100, 3.8),
    ],
    disadvantages: [
      dis('hygiene', 'Vệ sinh', 0.5, 4, 2.5),
      dis('food-quality', 'Chất lượng món ăn', 0.3, 10, 3.1),
      dis('staff-attitude', 'Thái độ nhân viên', 0.6, 5, 2.2),
    ],
    hasMore: false,
  });
  assert.deepEqual(filtered?.advantages.map(i => i.attributeId), ['quiet-space']);
  assert.deepEqual(filtered?.disadvantages.map(i => i.attributeId), ['staff-attitude']);

  // AT-29: default cap 5 pros / 2 cons sets hasMore: true; expanded: true returns all in 2 groups
  const many = {
    placeId: 'place-many',
    advantages: Array.from({ length: 7 }, (_, i) => adv(`pro-${i + 1}`, `Ưu ${i + 1}`, 0.9 - i * 0.02)),
    disadvantages: Array.from({ length: 3 }, (_, i) => dis(`con-${i + 1}`, `Nhược ${i + 1}`, 0.8 - i * 0.05)),
    hasMore: false,
  };
  const collapsed = parsePlaceAttributes(many);
  assert.equal(collapsed?.advantages.length, 5);
  assert.equal(collapsed?.disadvantages.length, 2);
  assert.equal(collapsed?.hasMore, true);

  const expanded = parsePlaceAttributes(many, { expanded: true });
  assert.equal(expanded?.advantages.length, 7);
  assert.equal(expanded?.disadvantages.length, 3);
  assert.equal(expanded?.hasMore, false);
});

test('parsePlaceAttributes rejects malformed schemas, oneOf violations, and duplicate attributeIds', () => {
  const base = {
    placeId: 'place-1',
    advantages: [adv('drink-quality', 'Chất lượng đồ uống')],
    disadvantages: [dis('quiet-space', 'Không gian yên tĩnh')],
    hasMore: false,
  };
  assert.equal(parsePlaceAttributes(null), null);
  assert.equal(parsePlaceAttributes([]), null);
  assert.equal(parsePlaceAttributes({ ...base, placeId: '   ' }), null);
  assert.equal(parsePlaceAttributes({ ...base, hasMore: 'false' }), null);
  assert.equal(parsePlaceAttributes({ ...base, advantages: 'bad' }), null);
  assert.equal(parsePlaceAttributes({ ...base, disadvantages: null }), null);
  assert.equal(parsePlaceAttributes({ ...base, advantages: [adv('drink-quality', 'Chất lượng đồ uống', 0.8, 0)] }), null);
  assert.equal(parsePlaceAttributes({ ...base, advantages: [adv('drink-quality', 'Chất lượng đồ uống', 0.8, 1.5)] }), null);
  assert.equal(parsePlaceAttributes({ ...base, advantages: [adv('drink-quality', 'Chất lượng đồ uống', 0.8, 4, 0.9)] }), null);
  assert.equal(parsePlaceAttributes({ ...base, advantages: [adv('drink-quality', 'Chất lượng đồ uống', 0.8, 4, 5.1)] }), null);
  assert.equal(parsePlaceAttributes({ ...base, advantages: [adv('drink-quality', ' ', 0.8, 4, 4.2)] }), null);
  assert.equal(
    parsePlaceAttributes({
      ...base,
      advantages: [{ attributeId: 'drink-quality', name: 'Đồ uống', averageScore: 4, respondents: 5, positiveRatio: 0.8, negativeRatio: 0.2 }],
    }),
    null,
  );
  assert.equal(
    parsePlaceAttributes({
      ...base,
      advantages: [{ attributeId: 'drink-quality', name: 'Đồ uống', averageScore: 4, respondents: 5, negativeRatio: 0.8 }],
    }),
    null,
  );
  assert.equal(
    parsePlaceAttributes({
      ...base,
      disadvantages: [{ attributeId: 'quiet-space', name: 'Yên tĩnh', averageScore: 2, respondents: 5, positiveRatio: 0.8 }],
    }),
    null,
  );
  assert.equal(parsePlaceAttributes({ ...base, advantages: [adv('drink-quality', 'A', 1.1)] }), null);
  assert.equal(parsePlaceAttributes({ ...base, disadvantages: [dis('quiet-space', 'B', -0.1)] }), null);
  assert.equal(
    parsePlaceAttributes({
      ...base,
      advantages: [adv('drink-quality', 'A'), adv('drink-quality', 'A2')],
    }),
    null,
  );
  assert.equal(
    parsePlaceAttributes({
      ...base,
      advantages: [adv('drink-quality', 'A')],
      disadvantages: [dis('drink-quality', 'B')],
    }),
    null,
  );
});

test('attributeLabel resolves VI fallback, all 12 canonical SRS EN labels, and unknown custom IDs', () => {
  assert.equal(attributeLabel('drink-quality', 'Chất lượng đồ uống'), 'Chất lượng đồ uống');
  assert.equal(attributeLabel('drink-quality', 'Chất lượng đồ uống', 'vi'), 'Chất lượng đồ uống');

  const expectedEn = {
    'drink-quality': 'Drink quality',
    'quiet-space': 'Quiet space',
    'study-work-friendly': 'Study / work friendly',
    'service-quality': 'Service quality',
    'food-quality': 'Food quality',
    hygiene: 'Hygiene',
    'comfortable-space': 'Comfortable space',
    'staff-attitude': 'Staff attitude',
    'style-variety': 'Style variety',
    'value-for-money': 'Value for money',
    'fitting-room': 'Fitting room experience',
    'fashion-staff-attitude': 'Staff attitude',
  };
  for (const [id, label] of Object.entries(expectedEn)) {
    assert.equal(attributeLabel(id, 'Fallback', 'en'), label);
  }
  assert.equal(attributeLabel('custom-attr', 'Đặc điểm riêng', 'en'), 'Đặc điểm riêng');
});

test('SE214-36: parsePlaceDetail preserves optional category summaries and rating fields while enforcing invariants', () => {
  const base = {
    id: 'place-1',
    name: 'Highlands Coffee',
    primaryCategoryId: 'cafe',
    secondaryCategoryIds: ['study'],
    businessStatus: 'ACTIVE',
    recordStatus: 'ACTIVE',
    location: { address: '86 Lê Lợi', latitude: 10.77, longitude: 106.7 },
  };
  assert.deepEqual(parsePlaceDetail(base), base);

  const enriched = {
    ...base,
    primaryCategory: { id: 'cafe', name: 'Café' },
    secondaryCategories: [{ id: 'study', name: 'Học tập' }],
    rating: 4.5,
    reviewCount: 2,
  };
  assert.deepEqual(parsePlaceDetail(enriched), enriched);

  const unrated = { ...base, rating: null, reviewCount: 0 };
  assert.deepEqual(parsePlaceDetail(unrated), unrated);

  assert.equal(parsePlaceDetail({ ...base, rating: 4.5, reviewCount: 0 }), null);
  assert.equal(parsePlaceDetail({ ...base, rating: null, reviewCount: 2 }), null);
  assert.equal(parsePlaceDetail({ ...base, rating: 0.5, reviewCount: 1 }), null);
  assert.equal(parsePlaceDetail({ ...base, rating: 5.5, reviewCount: 1 }), null);
  assert.equal(parsePlaceDetail({ ...base, rating: Number.NaN, reviewCount: 1 }), null);
  assert.equal(parsePlaceDetail({ ...base, rating: null, reviewCount: -1 }), null);
  assert.equal(parsePlaceDetail({ ...base, primaryCategory: { id: 'restaurant-food', name: 'Food' } }), null);
  assert.equal(parsePlaceDetail({ ...base, secondaryCategories: [{ id: 'bakery', name: 'Bánh' }] }), null);
});

test('SE214-36: categoryDisplayName localizes known categories and falls back cleanly', () => {
  assert.equal(categoryDisplayName('cafe', 'vi'), 'Cà phê');
  assert.equal(categoryDisplayName('cafe', 'en'), 'Café');
  assert.equal(categoryDisplayName('restaurant-food', 'vi'), 'Nhà hàng / Ẩm thực');
  assert.equal(categoryDisplayName('restaurant-food', 'en'), 'Restaurant/Food');
  assert.equal(categoryDisplayName('fashion-store', 'vi'), 'Cửa hàng thời trang');
  assert.equal(categoryDisplayName('fashion-store', 'en'), 'Fashion Store');
  assert.equal(categoryDisplayName('study', 'vi', 'Học tập'), 'Học tập');
  assert.equal(categoryDisplayName('study', 'vi'), 'study');
});

test('SE214-43 Task 1: fanpageReplies and canFanpageReply contract on ANONYMOUS_READ_ONLY and FULL posts', () => {
  const reply1 = {
    id: 'rep-1',
    reviewId: 'rev-1',
    placeId: 'place-1',
    fanpageId: 'fp-1',
    fanpageName: 'Roastery',
    official: true,
    content: 'Cảm ơn bạn đã ghé thăm!',
    createdAt: '2026-11-26T10:00:00Z',
    updatedAt: '2026-11-26T10:00:00Z',
  };
  const replyNullName = {
    id: 'rep-2',
    reviewId: 'rev-1',
    placeId: 'place-1',
    fanpageId: 'fp-1',
    fanpageName: null,
    official: true,
    content: 'Hẹn gặp lại bạn!',
    createdAt: '2026-11-26T10:05:00Z',
    updatedAt: '2026-11-26T10:05:00Z',
  };

  assert.deepEqual(parseFanpageReviewReply(reply1), reply1);
  assert.deepEqual(parseFanpageReviewReply(replyNullName), replyNullName);
  assert.deepEqual(parseFanpageReviewReplies([reply1, replyNullName]), [reply1, replyNullName]);
  assert.equal(parseFanpageReviewReply({ ...reply1, responderUserId: 'u-99' }), null);
  assert.equal(parseFanpageReviewReply({ ...reply1, fanpageName: 123 }), null);

  const anonWithReplies = {
    postId: 'rev-1',
    postType: 'REVIEW',
    visibility: 'FRIENDS',
    placeId: 'place-1',
    accessMode: 'ANONYMOUS_READ_ONLY',
    author: null,
    authorDisplay: 'Người dùng ẩn danh',
    content: 'Quán yên tĩnh',
    publishStatus: 'PUBLISHED',
    permissions: { canViewAuthor: false, canReact: false, canComment: false, canRate: false, canFanpageReply: false },
    fanpageReplies: [reply1, replyNullName],
  };
  assert.deepEqual(parsePlacePostRead(anonWithReplies), anonWithReplies);

  const anonWithoutOptional = {
    postId: 'rev-1',
    postType: 'REVIEW',
    visibility: 'FRIENDS',
    placeId: 'place-1',
    accessMode: 'ANONYMOUS_READ_ONLY',
    author: null,
    authorDisplay: 'Người dùng ẩn danh',
    publishStatus: 'PUBLISHED',
    permissions: { canViewAuthor: false, canReact: false, canComment: false, canRate: false },
  };
  const parsedNoOptional = parsePlacePostRead(anonWithoutOptional);
  assert.deepEqual(parsedNoOptional, anonWithoutOptional);
  assert.equal('fanpageReplies' in parsedNoOptional, false);
  assert.equal('canFanpageReply' in parsedNoOptional.permissions, false);

  // Reject ANONYMOUS_READ_ONLY privilege escalation or private metadata leaks
  assert.equal(
    parsePlacePostRead({ ...anonWithReplies, permissions: { ...anonWithReplies.permissions, canFanpageReply: true } }),
    null,
  );
  for (const leakedKey of ['authorId', 'responderUserId', 'mediaUrls', 'publishedAt']) {
    assert.equal(
      parsePlacePostRead({
        ...anonWithReplies,
        fanpageReplies: [{ ...reply1, [leakedKey]: 'leak-value' }],
      }),
      null,
      `must reject leaked key ${leakedKey}`,
    );
  }

  // Reject mismatched reply reviewId / placeId / official !== true
  assert.equal(
    parsePlacePostRead({ ...anonWithReplies, fanpageReplies: [{ ...reply1, reviewId: 'other-rev' }] }),
    null,
  );
  assert.equal(
    parsePlacePostRead({ ...anonWithReplies, fanpageReplies: [{ ...reply1, placeId: 'other-place' }] }),
    null,
  );
  assert.equal(
    parsePlacePostRead({ ...anonWithReplies, fanpageReplies: [{ ...reply1, official: false }] }),
    null,
  );

  // FULL REVIEW with canFanpageReply: true and fanpageReplies
  const fullReview = {
    postId: 'rev-1',
    postType: 'REVIEW',
    visibility: 'FRIENDS',
    placeId: 'place-1',
    accessMode: 'FULL',
    author: { id: 'u2', displayName: 'Reviewer' },
    content: 'Ngon',
    publishedAt: '2026-11-26T09:00:00Z',
    publishStatus: 'PUBLISHED',
    permissions: { canViewAuthor: true, canReact: false, canComment: false, canRate: false, canFanpageReply: true },
    review: { authorScore: 5 },
    fanpageReplies: [reply1],
  };
  assert.deepEqual(parsePlacePostRead(fullReview), fullReview);
  assert.equal(
    parsePlacePostRead({ ...fullReview, permissions: { ...fullReview.permissions, canFanpageReply: 'yes' } }),
    null,
  );

  // Reject fanpageReplies on SHARE posts
  const shareWithReplies = {
    postId: 'rev-1',
    postType: 'SHARE',
    visibility: 'PUBLIC',
    placeId: 'place-1',
    accessMode: 'FULL',
    author: { id: 'u2', displayName: 'Sharer' },
    content: 'Check in',
    publishedAt: '2026-11-26T09:00:00Z',
    publishStatus: 'PUBLISHED',
    permissions: { canViewAuthor: true, canReact: true, canComment: true, canRate: false },
    fanpageReplies: [{ ...reply1, reviewId: 'rev-1' }],
  };
  assert.equal(parsePlacePostRead(shareWithReplies), null);
});
