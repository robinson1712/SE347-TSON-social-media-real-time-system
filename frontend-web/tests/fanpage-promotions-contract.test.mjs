import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  FORBIDDEN_PROMOTION_FIELDS,
  mapFanpageError,
  parseFanpagePromotion,
  parseFanpagePromotionPage,
  validatePromotionInput,
} from '../src/lib/fanpage-contract.ts';

function samplePromotion(overrides = {}) {
  return {
    id: 'promo-1',
    fanpageId: 'fp-1',
    fanpageName: 'Sài Gòn Roastery',
    placeId: 'pl-1',
    type: 'PROMOTION',
    title: 'Khai trương chi nhánh mới',
    summary: 'Ưu đãi đặc biệt tuần đầu khai trương.',
    audience: 'PUBLIC',
    status: 'ACTIVE',
    media: [{ mediaId: 'm-1', url: '/api/media/m-1/content/banner.jpg' }],
    startAt: '2026-12-01T08:00:00Z',
    endAt: '2026-12-10T22:00:00Z',
    ctaLabel: 'Xem menu',
    ctaUrl: 'https://example.test/menu',
    discountLabel: null,
    voucherCode: null,
    offerTerms: null,
    maxRedemptions: null,
    eventStartAt: null,
    eventEndAt: null,
    eventLocationNote: null,
    eventCapacity: null,
    createdBy: null,
    updatedBy: null,
    moderationReason: null,
    moderatedAt: null,
    publishedAt: '2026-12-01T08:00:00Z',
    createdAt: '2026-12-01T07:00:00Z',
    updatedAt: '2026-12-01T08:00:00Z',
    version: null,
    ...overrides,
  };
}

test('parseFanpagePromotion & parseFanpagePromotionPage validate PROMOTION/OFFER/EVENT and reject unsafe ctaUrl', () => {
  const promo = parseFanpagePromotion(samplePromotion());
  assert.ok(promo);
  assert.equal(promo.type, 'PROMOTION');
  assert.equal(promo.media.length, 1);

  const offer = parseFanpagePromotion(samplePromotion({
    type: 'OFFER',
    discountLabel: 'Giảm 20%',
    voucherCode: 'SAIGON20',
    offerTerms: 'Áp dụng tại quầy',
    maxRedemptions: 200,
  }));
  assert.ok(offer);
  assert.equal(offer.discountLabel, 'Giảm 20%');
  assert.equal(offer.voucherCode, 'SAIGON20');

  const event = parseFanpagePromotion(samplePromotion({
    type: 'EVENT',
    eventStartAt: '2026-12-05T19:00:00Z',
    eventEndAt: '2026-12-05T21:00:00Z',
    eventLocationNote: 'Tầng 2',
    eventCapacity: 50,
  }));
  assert.ok(event);
  assert.equal(event.eventLocationNote, 'Tầng 2');

  assert.equal(parseFanpagePromotion(samplePromotion({ ctaUrl: 'javascript:alert(1)' })), null);
  assert.equal(parseFanpagePromotion(samplePromotion({ type: 'INVALID' })), null);
  assert.equal(parseFanpagePromotion({ bad: true }), null);

  const page = parseFanpagePromotionPage({
    content: [samplePromotion()],
    page: 0,
    size: 20,
    totalElements: 1,
    totalPages: 1,
    last: true,
  });
  assert.equal(page?.content.length, 1);
  assert.equal(page?.totalElements, 1);
});

test('validatePromotionInput enforces OFFER/EVENT constraints and flags FORBIDDEN_PROMOTION_FIELDS', () => {
  assert.ok(FORBIDDEN_PROMOTION_FIELDS.includes('postType'));
  assert.ok(FORBIDDEN_PROMOTION_FIELDS.includes('authorScore'));
  assert.ok(FORBIDDEN_PROMOTION_FIELDS.includes('communityRating'));
  assert.ok(FORBIDDEN_PROMOTION_FIELDS.includes('address'));

  assert.equal(
    validatePromotionInput({
      type: 'PROMOTION',
      title: 'Grand Opening',
      summary: 'Welcome guests',
      audience: 'PUBLIC',
    }, 'en'),
    null,
  );

  // OFFER missing discountLabel or endAt when publishNow
  assert.ok(validatePromotionInput({
    type: 'OFFER',
    title: 'Happy Hour',
    summary: 'Save today',
    publishNow: true,
    endAt: '2026-12-10T10:00:00Z',
  }, 'en'));
  assert.ok(validatePromotionInput({
    type: 'OFFER',
    title: 'Happy Hour',
    summary: 'Save today',
    discountLabel: '20% OFF',
    publishNow: true,
  }, 'en'));

  // EVENT requires eventStartAt & eventEndAt > eventStartAt
  assert.ok(validatePromotionInput({
    type: 'EVENT',
    title: 'Cupping Session',
    summary: 'Taste beans',
    eventStartAt: '2026-12-05T10:00:00Z',
    eventEndAt: '2026-12-05T09:00:00Z',
  }, 'en'));

  // PROMOTION rejects OFFER voucher fields
  assert.ok(validatePromotionInput({
    type: 'PROMOTION',
    title: 'Launch',
    summary: 'Details',
    voucherCode: 'FREE10',
  }, 'en'));

  // Forbidden canonical/review field smuggling
  assert.match(
    validatePromotionInput({
      type: 'PROMOTION',
      title: 'Launch',
      summary: 'Details',
      postType: 'REVIEW',
      authorScore: 5,
    }, 'en') ?? '',
    /canonical|review|postType|authorScore/i,
  );
});

test('mapFanpageError translates promotion guard codes into clear vi/en messages', () => {
  assert.match(mapFanpageError({ status: 403, code: 'FANPAGE_NOT_VERIFIED' }, 'manage_promotions', 'en'), /verified/i);
  assert.match(mapFanpageError({ status: 403, code: 'FANPAGE_NOT_VERIFIED' }, 'manage_promotions', 'vi'), /xác minh/i);
  assert.match(mapFanpageError({ status: 403, code: 'PLACE_SCOPE_MISMATCH' }, 'manage_promotions', 'en'), /place/i);
  assert.match(mapFanpageError({ status: 409, code: 'PLACE_CLOSED' }, 'manage_promotions', 'vi'), /đóng cửa|chuyển/i);
  assert.match(mapFanpageError({ status: 409, code: 'PROMOTION_MODERATION_REMOVED' }, 'manage_promotions', 'en'), /moderation|removed/i);
  assert.match(mapFanpageError({ status: 409, code: 'PROMOTION_EXPIRED' }, 'manage_promotions', 'vi'), /hết hạn/i);
  assert.match(mapFanpageError({ status: 403, code: 'CANONICAL_PLACE_FIELD_FORBIDDEN', details: { forbiddenFields: ['address'] } }, 'manage_promotions', 'en'), /address/);
});
