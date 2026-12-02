import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ANONYMOUS_AUTHOR, buildSelfDeclaredRequest, draftFromDeclared, draftStorageKey, isSameAsSaved, nonOfficialVerifications,
  normalizeOpeningHours, officialPlacesOf, parseStoredDrafts, replyRequest, reviewAuthor, saveFailureMessage, withOfficialReply,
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

test('PB-33 AC3: FULL REVIEW projection shows the author; only the anonymous projection hides it', () => {
  const full = { postId: 'r1', accessMode: 'FULL', author: { id: 'user-1' }, authorId: 'user-1', permissions: { canViewAuthor: true } };
  assert.deepEqual(reviewAuthor(full), { anonymous: false, id: 'user-1', label: 'user-1' });
  assert.equal(reviewAuthor({ ...full, author: { id: 'user-1', displayName: 'Lan' } }).label, 'Lan');
  assert.equal(reviewAuthor({ postId: 'r2', authorId: 'user-2' }).anonymous, false);
  const anonymous = { postId: 'r3', accessMode: 'ANONYMOUS_READ_ONLY', author: null, authorDisplay: ANONYMOUS_AUTHOR,
    permissions: { canViewAuthor: false } };
  assert.deepEqual(reviewAuthor(anonymous), { anonymous: true, label: ANONYMOUS_AUTHOR });
  assert.equal(reviewAuthor({ ...full, permissions: { canViewAuthor: false } }).anonymous, true);
});

test('PB-33 AC3: saved official reply is attached to that REVIEW only', () => {
  const reply = { fanpageId: 'page-a', content: 'Cảm ơn bạn', createdAt: '2026-11-28T00:00:00Z', updatedAt: '2026-11-28T00:00:00Z' };
  const reviews = [{ postId: 'r1' }, { id: 'r2', postId: 'r2', officialReply: { content: 'cũ' } }];
  const next = withOfficialReply(reviews, 'r2', reply);
  assert.equal(next[0].officialReply, undefined);
  assert.deepEqual(next[1].officialReply, reply);
  assert.equal(reviews[1].officialReply.content, 'cũ');
});

test('PB-33 AC1: PENDING, REJECTED and CONFLICT requests are listed, APPROVED ones are managed instead', () => {
  const items = [verification('p1', 'APPROVED'), verification('p2', 'PENDING'), verification('p3', 'REJECTED'), verification('p4', 'CONFLICT')];
  assert.deepEqual(nonOfficialVerifications(items).map(item => item.status), ['PENDING', 'REJECTED', 'CONFLICT']);
});

const saved = {
  openingHours: [{ day: 'MON', open: '08:00', close: '17:00' }],
  amenities: [{ id: 'wifi', name: 'Wi-Fi' }, { id: 'parking', name: 'Bãi xe' }],
  menuMediaIds: ['m1'], photoMediaIds: ['p1'],
};

test('PB-33 AC5: a draft starts from the saved branch data and is unchanged until edited', () => {
  const draft = draftFromDeclared(saved);
  assert.deepEqual(draft, { openingHours: saved.openingHours, amenityIds: ['wifi', 'parking'], menuMediaIds: ['m1'], photoMediaIds: ['p1'] });
  assert.equal(isSameAsSaved(draft, draftFromDeclared(saved), {}), true);
  // Order of amenities or media does not count as a change; a new photo or an unsent reply does.
  assert.equal(isSameAsSaved({ ...draft, amenityIds: ['parking', 'wifi'] }, draftFromDeclared(saved), {}), true);
  assert.equal(isSameAsSaved({ ...draft, photoMediaIds: ['p1', 'p2'] }, draftFromDeclared(saved), {}), false);
  assert.equal(isSameAsSaved(draft, draftFromDeclared(saved), { r1: 'Cảm ơn' }), false);
  assert.equal(isSameAsSaved(draft, draftFromDeclared(saved), { r1: '   ' }), true);
});

test('PB-33 AC5: stored drafts restore per branch and ignore malformed entries', () => {
  assert.equal(draftStorageKey('acc-1'), 'vibesocial.fanpage-drafts.acc-1');
  assert.deepEqual(parseStoredDrafts(null), {});
  assert.deepEqual(parseStoredDrafts('not json'), {});
  assert.deepEqual(parseStoredDrafts('[1,2]'), {});
  const raw = JSON.stringify({
    'page-a:place-1': { draft: draftFromDeclared(saved), replies: { r1: 'Cảm ơn bạn' } },
    'page-a:place-2': { draft: { openingHours: 'bad', amenityIds: [], menuMediaIds: [], photoMediaIds: [] }, replies: {} },
  });
  const restored = parseStoredDrafts(raw);
  assert.deepEqual(Object.keys(restored), ['page-a:place-1']);
  assert.deepEqual(restored['page-a:place-1'].replies, { r1: 'Cảm ơn bạn' });
  assert.deepEqual(restored['page-a:place-1'].draft.amenityIds, ['wifi', 'parking']);
});
