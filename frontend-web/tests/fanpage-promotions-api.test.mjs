import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFanpageApi } from '../src/lib/fanpage-api.ts';

function samplePromo(overrides = {}) {
  return {
    id: 'promo-1',
    fanpageId: 'fp-1',
    fanpageName: 'Sài Gòn Roastery',
    placeId: 'pl-1',
    type: 'OFFER',
    title: 'Giảm 20%',
    summary: 'Áp dụng cuối tuần',
    audience: 'PUBLIC',
    status: 'ACTIVE',
    media: [],
    startAt: '2026-12-01T08:00:00Z',
    endAt: '2026-12-10T22:00:00Z',
    ctaLabel: null,
    ctaUrl: null,
    discountLabel: 'Giảm 20%',
    voucherCode: 'WKND20',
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
    version: 1,
    ...overrides,
  };
}

test('promotion API helpers invoke exact endpoints, headers, and parsers', async () => {
  const calls = [];
  const client = {
    async request(path, options) {
      calls.push({ path, options });
      if (path.startsWith('/api/moderation/reports')) {
        return { id: 'rep-99', targetType: 'FANPAGE_PROMOTION', targetId: 'promo-1', status: 'PENDING' };
      }
      if (options?.method === 'DELETE') {
        return null;
      }
      if (path.includes('/api/places/') || (path.endsWith('/promotions') || path.includes('/promotions?')) && !options?.method) {
        if (path.startsWith('/api/promotions/')) {
          return samplePromo();
        }
        return {
          content: [samplePromo()],
          page: 0,
          size: 20,
          totalElements: 1,
          totalPages: 1,
          last: true,
        };
      }
      return samplePromo();
    },
  };

  const fanpageApi = createFanpageApi(client);

  const pageList = await fanpageApi.listFanpagePromotions('fp-1', { type: 'OFFER', status: 'ACTIVE', page: 0, size: 10 });
  assert.equal(pageList.totalElements, 1);
  assert.equal(calls.at(-1).path, '/api/pages/fp-1/promotions?type=OFFER&status=ACTIVE&page=0&size=10');

  const placeList = await fanpageApi.listPlacePromotions('pl-1', { anonymous: true });
  assert.equal(placeList.content[0].voucherCode, 'WKND20');
  assert.equal(calls.at(-1).path, '/api/places/pl-1/promotions?page=0&size=20');
  assert.equal(calls.at(-1).options.anonymous, true);

  const detail = await fanpageApi.getFanpagePromotion('promo-1');
  assert.equal(detail.id, 'promo-1');
  assert.equal(calls.at(-1).path, '/api/promotions/promo-1');

  const created = await fanpageApi.createFanpagePromotion(
    'fp-1',
    {
      type: 'OFFER',
      title: 'Giảm 20%',
      summary: 'Áp dụng cuối tuần',
      discountLabel: 'Giảm 20%',
      endAt: '2026-12-10T22:00:00Z',
      publishNow: true,
    },
    'idem-promo-1',
  );
  assert.equal(created.id, 'promo-1');
  assert.equal(calls.at(-1).path, '/api/pages/fp-1/promotions');
  assert.equal(calls.at(-1).options.method, 'POST');
  assert.equal(calls.at(-1).options.headers['Idempotency-Key'], 'idem-promo-1');

  await fanpageApi.updateFanpagePromotion('fp-1', 'promo-1', { title: 'Updated' });
  assert.equal(calls.at(-1).path, '/api/pages/fp-1/promotions/promo-1');
  assert.equal(calls.at(-1).options.method, 'PATCH');

  await fanpageApi.transitionFanpagePromotionStatus('fp-1', 'promo-1', 'PAUSE');
  assert.equal(calls.at(-1).path, '/api/pages/fp-1/promotions/promo-1/status');
  assert.equal(calls.at(-1).options.method, 'POST');
  assert.deepEqual(calls.at(-1).options.body, { action: 'PAUSE' });

  await fanpageApi.deleteFanpagePromotion('fp-1', 'promo-1');
  assert.equal(calls.at(-1).path, '/api/pages/fp-1/promotions/promo-1');
  assert.equal(calls.at(-1).options.method, 'DELETE');

  await fanpageApi.reportFanpagePromotion('promo-1', 'MISINFORMATION', 'Expired voucher still shown');
  assert.equal(calls.at(-1).path, '/api/moderation/reports');
  assert.equal(calls.at(-1).options.method, 'POST');
  assert.deepEqual(calls.at(-1).options.body, {
    targetType: 'FANPAGE_PROMOTION',
    targetId: 'promo-1',
    reason: 'MISINFORMATION',
    description: 'Expired voucher still shown',
  });
});
