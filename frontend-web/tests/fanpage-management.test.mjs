import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildSelfDeclaredRequest, normalizeOpeningHours, officialPlacesOf, replyRequest, saveFailureMessage,
} from '../src/lib/fanpage-management.ts';

const verification = (placeId, status) => ({ id: `${placeId}-${status}`, placeId, status, fanpageId: 'page-a' });

test('PB-33 AC1: only APPROVED branches appear as managed; pending and rejected never grant management', () => {
  const pages = [{ id: 'page-a', name: 'Quán A' }, { id: 'page-b', name: 'Quán B' }];
  const places = officialPlacesOf(pages, {
    'page-a': [verification('place-1', 'APPROVED'), verification('place-2', 'PENDING'), verification('place-3', 'REJECTED')],
    'page-b': [verification('place-4', 'CONFLICT')],
  });
  assert.deepEqual(places, [{ pageId: 'page-a', pageName: 'Quán A', placeId: 'place-1' }]);
  assert.deepEqual(officialPlacesOf(pages, {}), []);
});

test('PB-33 AC2: body carries only self-declared fields, never canonical data', () => {
  const body = buildSelfDeclaredRequest({
    openingHours: [{ day: 'MON', open: '08:00', close: '17:00' }],
    menuMediaIds: ['m1'], photoMediaIds: ['p1', 'p2'], amenityIds: ['wifi'],
  });
  assert.deepEqual(Object.keys(body).sort(), ['amenityIds', 'menuMediaIds', 'openingHours', 'photoMediaIds']);
  assert.throws(() => buildSelfDeclaredRequest({ openingHours: [], menuMediaIds: ['m', 'm'], photoMediaIds: [], amenityIds: [] }));
});

test('PB-33 AC2: opening hours follow backend rules (HH:mm, open != close, no duplicate day+open)', () => {
  assert.throws(() => normalizeOpeningHours([{ day: 'MON', open: '8:00', close: '17:00' }]));
  assert.throws(() => normalizeOpeningHours([{ day: 'MON', open: '08:00', close: '08:00' }]));
  assert.throws(() => normalizeOpeningHours([{ day: 'MON', open: '08:00', close: '17:00' }, { day: 'MON', open: '08:00', close: '12:00' }]));
  assert.deepEqual(normalizeOpeningHours([{ day: 'SUN', open: ' 09:30 ', close: '21:00' }]), [{ day: 'SUN', open: '09:30', close: '21:00' }]);
});

test('PB-33 AC3: official reply is trimmed and bounded to 2000 characters', () => {
  assert.deepEqual(replyRequest('  Cảm ơn bạn  '), { content: 'Cảm ơn bạn' });
  assert.throws(() => replyRequest('   '));
  assert.throws(() => replyRequest('x'.repeat(2001)));
});

test('PB-33 AC4/AC5: forbidden and failed saves never read as success', () => {
  assert.match(saveFailureMessage(403, 'PERMISSION_DENIED', 'x'), /không có quyền/);
  assert.match(saveFailureMessage(409, 'PLACE_CLOSED', 'x'), /đóng cửa vĩnh viễn/);
  assert.equal(saveFailureMessage(500, undefined, 'Lỗi máy chủ'), 'Lỗi máy chủ');
});
