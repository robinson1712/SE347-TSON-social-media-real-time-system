import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CANONICAL_AMENITIES_FALLBACK,
  FANPAGE_EVIDENCE_MAX_FILES,
  FANPAGE_IMAGE_MAX_BYTES,
  FANPAGE_PROFILE_MAX_AMENITIES,
  FANPAGE_PROFILE_MAX_IMAGES_PER_SECTION,
  FANPAGE_PROFILE_MAX_ITEMS_PER_SECTION,
  FANPAGE_REPLY_MAX_CHARS,
  FANPAGE_TRANSFER_REASON_MAX_CHARS,
  FORBIDDEN_CANONICAL_PLACE_FIELDS,
  OPENING_HOURS_KEYS,
  isFanpagePlaceConflictError,
  isSafeMediaUrl,
  isVerifiablePlaceStatus,
  mapFanpageError,
  parseAmenityList,
  parseFanpage,
  parseFanpageMediaMetadata,
  parseFanpageOwnerTransferResponse,
  parseFanpagePage,
  parseFanpagePlaceProfile,
  parsePageAdmin,
  parsePageAdminList,
  parseVerification,
  parseVerificationPage,
  requiredEvidenceTypesForCategory,
  validateAddAdminInput,
  validateCreateFanpageInput,
  validateDecisionInput,
  validateFanpageImageFile,
  validateFanpageReplyInput,
  validateOwnerTransferInput,
  validatePlaceProfileInput,
  validateVerificationDraft,
} from '../src/lib/fanpage-contract.ts';

test('BR-15 requiredEvidenceTypesForCategory mirrors Java OR logic across place and business category', () => {
  assert.deepEqual(requiredEvidenceTypesForCategory('cafe', null), ['SPACE', 'MENU']);
  assert.deepEqual(requiredEvidenceTypesForCategory(null, 'Ẩm thực Việt'), ['SPACE', 'MENU']);
  assert.deepEqual(requiredEvidenceTypesForCategory('fashion-store', ''), ['SPACE', 'CATALOG']);
  assert.deepEqual(requiredEvidenceTypesForCategory('general', 'Thời trang nữ'), ['SPACE', 'CATALOG']);
  assert.deepEqual(requiredEvidenceTypesForCategory('cafe', 'fashion'), ['SPACE', 'MENU', 'CATALOG']);
  assert.deepEqual(requiredEvidenceTypesForCategory('bookstore', null), []);
});

test('Review Focus #1 & #5: verification draft blocks RELOCATED/PERMANENTLY_CLOSED, empty or missing BR-15 types, >10 files, and invalid media files', () => {
  assert.equal(isVerifiablePlaceStatus('ACTIVE'), true);
  assert.equal(isVerifiablePlaceStatus('TEMPORARILY_CLOSED'), true);
  assert.equal(isVerifiablePlaceStatus('PERMANENTLY_CLOSED'), false);
  assert.equal(isVerifiablePlaceStatus('RELOCATED'), false);

  assert.match(validateVerificationDraft({ placeId: 'p1', placeBusinessStatus: 'PERMANENTLY_CLOSED', placeCategory: 'cafe', evidence: [{ mediaId: 'm1', type: 'SPACE' }, { mediaId: 'm2', type: 'MENU' }] }, 'en') ?? '', /closed|relocated/i);
  assert.match(validateVerificationDraft({ placeId: 'p1', placeBusinessStatus: 'RELOCATED', placeCategory: 'cafe', evidence: [{ mediaId: 'm1', type: 'SPACE' }, { mediaId: 'm2', type: 'MENU' }] }, 'en') ?? '', /closed|relocated/i);
  assert.match(validateVerificationDraft({ placeId: 'p1', placeBusinessStatus: 'ACTIVE', placeCategory: 'cafe', evidence: [{ mediaId: 'm1', type: 'SPACE' }] }, 'en') ?? '', /MENU/);
  assert.match(validateVerificationDraft({ placeId: 'p1', placeBusinessStatus: 'ACTIVE', placeCategory: 'fashion-store', evidence: [{ mediaId: 'm1', type: 'SPACE' }] }, 'en') ?? '', /CATALOG/);
  assert.ok(validateVerificationDraft({ placeId: 'p1', placeBusinessStatus: 'ACTIVE', placeCategory: 'bookstore', evidence: [] }, 'en'));
  assert.equal(validateVerificationDraft({ placeId: 'p1', placeBusinessStatus: 'ACTIVE', placeCategory: 'cafe', evidence: [{ mediaId: 'm1', type: 'SPACE' }, { mediaId: 'm2', type: 'MENU' }] }, 'vi'), null);

  const tooMany = Array.from({ length: FANPAGE_EVIDENCE_MAX_FILES + 1 }, (_, i) => ({ mediaId: `m${i}`, type: 'SPACE' }));
  assert.ok(validateVerificationDraft({ placeId: 'p1', placeBusinessStatus: 'ACTIVE', placeCategory: 'other', evidence: tooMany }));

  assert.ok(validateFanpageImageFile({ type: 'video/mp4', size: 1024 }, 'en'));
  assert.ok(validateFanpageImageFile({ type: 'image/png', size: 0 }, 'en'));
  assert.ok(validateFanpageImageFile({ type: 'image/png', size: FANPAGE_IMAGE_MAX_BYTES + 1 }, 'en'));
  assert.equal(validateFanpageImageFile({ type: 'image/webp', size: 2048 }, 'vi'), null);
});

test('AT-31 & F03: validateAddAdminInput strictly rejects OWNER escalation and blank userId', () => {
  assert.ok(validateAddAdminInput('u2', 'OWNER', 'en'));
  assert.ok(validateAddAdminInput('   ', 'ADMIN', 'vi'));
  assert.equal(validateAddAdminInput('u2', 'ADMIN', 'vi'), null);
  assert.equal(validateAddAdminInput('u2', 'EDITOR', 'en'), null);
});

test('validateCreateFanpageInput & validateDecisionInput enforce required fields', () => {
  assert.ok(validateCreateFanpageInput({ name: '   ' }, 'en'));
  assert.equal(validateCreateFanpageInput({ name: 'Góc Sân Coffee', category: 'cafe' }, 'vi'), null);
  assert.ok(validateDecisionInput('REJECT', '   ', 'en'));
  assert.equal(validateDecisionInput('REJECT', 'Missing signage photo', 'en'), null);
  assert.equal(validateDecisionInput('APPROVE', '', 'vi'), null);
});

test('Review Focus #2: AT-32 409 FANPAGE_PLACE_CONFLICT detected via message even when code is absent', () => {
  const err409 = { status: 409, message: 'FANPAGE_PLACE_CONFLICT: Place already has an active official fanpage' };
  assert.equal(isFanpagePlaceConflictError(err409), true);
  assert.match(mapFanpageError(err409, 'decide_verification', 'vi'), /Official Fanpage/i);
  assert.match(mapFanpageError({ status: 409, code: 'PLACE_CLOSED', message: 'Cannot verify' }, 'submit_verification', 'en'), /closed|relocated/i);
  assert.match(mapFanpageError({ status: 403, message: 'Only page owner may perform this action' }, 'manage_admins', 'en'), /owner/i);
});

test('Strict runtime parsers validate live backend DTO shapes and safe media URLs', () => {
  const page = parseFanpage({ id: 'pg-1', name: 'Cafe', category: 'cafe', description: null, avatarUrl: null, coverUrl: null, ownerId: 'u1', followerCount: 3, verified: true, officialPlaceId: 'pl-1', verifiedAt: '2026-11-25T00:00:00Z', createdAt: '2026-11-25T00:00:00Z' });
  assert.equal(page?.officialPlaceId, 'pl-1');
  assert.equal(parseFanpage({ id: '', name: 'x', ownerId: 'u1' }), null);
  assert.equal(parseFanpagePage({ content: [page], page: 0, size: 20, totalElements: 1, totalPages: 1, last: true })?.content.length, 1);

  const verif = parseVerification({ id: 'v1', fanpageId: 'pg-1', placeId: 'pl-1', applicantId: 'u1', status: 'CONFLICT', evidenceMediaIds: ['m1'], businessCategory: 'cafe', rejectionReason: 'Conflict', createdAt: '2026-11-25T00:00:00Z' });
  assert.equal(verif?.status, 'CONFLICT');
  assert.equal(parseVerificationPage({ content: [verif], page: 0, size: 20, totalElements: 1, totalPages: 1, last: true })?.totalElements, 1);
  assert.equal(parsePageAdmin({ id: 'a1', pageId: 'pg-1', userId: 'u2', role: 'EDITOR', addedAt: '2026-11-25T00:00:00Z' })?.role, 'EDITOR');

  assert.equal(isSafeMediaUrl('https://cdn.example.test/a.png'), true);
  assert.equal(isSafeMediaUrl('/api/media/m1/content/a.png'), true);
  assert.equal(isSafeMediaUrl('javascript:alert(1)'), false);
  assert.equal(isSafeMediaUrl('data:image/svg+xml,<svg/>'), false);
  assert.equal(parseFanpageMediaMetadata({ id: 'm1', url: 'https://cdn.example.test/a.png' })?.id, 'm1');
  assert.equal(parseFanpageMediaMetadata({ id: 'm1', url: 'javascript:alert(1)' }), null);
});

test('parseFanpageMediaMetadata accepts ownerId: null for MediaFileResponse.withoutOwner', () => {
  const withoutOwner = parseFanpageMediaMetadata({
    id: 'm2',
    ownerId: null,
    url: '/api/media/m2/content/evidence.png',
    contentType: 'image/png',
    purpose: 'PAGE',
    sizeBytes: 1024,
    createdAt: '2026-11-25T00:00:00Z',
  });
  assert.deepEqual(withoutOwner, {
    id: 'm2',
    ownerId: null,
    url: '/api/media/m2/content/evidence.png',
    contentType: 'image/png',
    purpose: 'PAGE',
    sizeBytes: 1024,
    createdAt: '2026-11-25T00:00:00Z',
  });
  assert.equal(parseFanpageMediaMetadata({ id: 'm3', ownerId: 'u1', url: 'https://cdn.example.test/b.png' })?.ownerId, 'u1');
  assert.equal(parseFanpageMediaMetadata({ id: 'm4', ownerId: 123, url: 'https://cdn.example.test/c.png' }), null);
});

test('SE214-43 Task 4: CANONICAL_AMENITIES_FALLBACK, amenity parser, admin list, and owner-transfer DTOs', () => {
  assert.deepEqual(
    CANONICAL_AMENITIES_FALLBACK.map(a => a.id),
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
  assert.equal(FORBIDDEN_CANONICAL_PLACE_FIELDS.length, 22);
  assert.deepEqual(OPENING_HOURS_KEYS, ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun', 'note']);

  assert.equal(parseAmenityList(CANONICAL_AMENITIES_FALLBACK)?.length, 10);
  assert.equal(parseAmenityList([{ id: '', name: 'Wi-Fi' }]), null);
  assert.equal(parseAmenityList('bad'), null);

  const admins = parsePageAdminList([
    { id: 'a1', pageId: 'pg-1', userId: 'u1', role: 'OWNER', addedAt: '2026-11-26T00:00:00Z' },
    { id: 'a2', pageId: 'pg-1', userId: 'u2', role: 'EDITOR', addedAt: null },
  ]);
  assert.equal(admins?.length, 2);
  assert.equal(parsePageAdminList([{ id: 'a1', pageId: 'pg-1', userId: 'u1', role: 'SUPER', addedAt: null }]), null);

  const transfer = parseFanpageOwnerTransferResponse({
    pageId: 'pg-1',
    previousOwnerId: 'u1',
    newOwnerId: 'u2',
    previousOwnerNewRole: 'ADMIN',
    transferredBy: 'admin-1',
    reason: null,
    transferredAt: '2026-11-26T10:00:00Z',
  });
  assert.equal(transfer?.newOwnerId, 'u2');
  assert.equal(
    parseFanpageOwnerTransferResponse({
      pageId: 'pg-1',
      previousOwnerId: 'u1',
      newOwnerId: 'u2',
      previousOwnerNewRole: 'OWNER',
      transferredBy: 'admin-1',
      reason: null,
      transferredAt: '2026-11-26T10:00:00Z',
    }),
    null,
  );
});

test('SE214-43 Task 4: parseFanpagePlaceProfile validates full and empty verified profiles and rejects unsafe URLs', () => {
  const emptyVerified = parseFanpagePlaceProfile({
    fanpageId: 'pg-1',
    fanpageName: null,
    placeId: 'pl-1',
    officialVerified: true,
    dataSource: 'FANPAGE_SELF_DECLARED',
    openingHours: {},
    galleryImages: [],
    menuImages: [],
    catalogImages: [],
    menuItems: [],
    catalogItems: [],
    amenities: [],
    amenityIds: [],
    updatedAt: null,
  });
  assert.ok(emptyVerified);
  assert.equal(emptyVerified.fanpageName, null);
  assert.equal(emptyVerified.updatedAt, null);

  const full = parseFanpagePlaceProfile({
    fanpageId: 'pg-1',
    fanpageName: 'Sài Gòn Roastery',
    placeId: 'pl-1',
    officialVerified: true,
    dataSource: 'FANPAGE_SELF_DECLARED',
    openingHours: { mon: '07:00 - 22:00', note: 'Nghỉ lễ' },
    galleryImages: [{ mediaId: 'm-1', url: '/api/media/m-1/content/space.png' }],
    menuImages: [{ mediaId: 'm-2', url: 'https://cdn.example.test/menu.png' }],
    catalogImages: [],
    menuItems: [{ name: 'Cà phê sữa đá', price: 45000, currency: 'VND', description: null, mediaId: null, imageUrl: null }],
    catalogItems: [],
    amenities: [{ id: 'wifi', name: 'Wi-Fi' }],
    amenityIds: ['wifi'],
    updatedAt: '2026-11-26T11:00:00Z',
  });
  assert.equal(full?.menuItems[0]?.name, 'Cà phê sữa đá');

  assert.equal(
    parseFanpagePlaceProfile({
      ...emptyVerified,
      dataSource: 'COMMUNITY',
    }),
    null,
  );
  assert.equal(
    parseFanpagePlaceProfile({
      ...emptyVerified,
      galleryImages: [{ mediaId: 'm-bad', url: 'javascript:alert(1)' }],
    }),
    null,
  );
  assert.equal(
    parseFanpagePlaceProfile({
      ...emptyVerified,
      menuItems: [{ name: 'Drink', price: 10000, currency: 'VND', description: null, mediaId: 'm-bad', imageUrl: 'data:text/html,<svg/>' }],
    }),
    null,
  );
});

test('SE214-43 Task 4: validateOwnerTransferInput, validatePlaceProfileInput, and validateFanpageReplyInput enforce bounds', () => {
  assert.ok(validateOwnerTransferInput({ newOwnerUserId: '  ', demotePreviousOwnerTo: 'ADMIN' }, 'u1', 'en'));
  assert.ok(validateOwnerTransferInput({ newOwnerUserId: 'u1', demotePreviousOwnerTo: 'ADMIN' }, 'u1', 'en'));
  assert.ok(validateOwnerTransferInput({ newOwnerUserId: 'u2', demotePreviousOwnerTo: 'OWNER' }, 'u1', 'en'));
  assert.ok(
    validateOwnerTransferInput(
      { newOwnerUserId: 'u2', demotePreviousOwnerTo: 'ADMIN', reason: 'x'.repeat(FANPAGE_TRANSFER_REASON_MAX_CHARS + 1) },
      'u1',
      'en',
    ),
  );
  assert.equal(
    validateOwnerTransferInput(
      { newOwnerUserId: 'u2', demotePreviousOwnerTo: 'EDITOR', reason: 'x'.repeat(FANPAGE_TRANSFER_REASON_MAX_CHARS) },
      'u1',
      'vi',
    ),
    null,
  );
  assert.equal(validateOwnerTransferInput({ newOwnerUserId: 'u2' }, 'u1', 'vi'), null);

  const validProfile = {
    openingHours: { mon: '07:00 - 22:00' },
    galleryImageIds: ['m1'],
    menuImageIds: [],
    catalogImageIds: [],
    menuItems: [{ name: 'Espresso', price: 40000, currency: 'VND', description: 'Rich' }],
    catalogItems: [],
    amenityIds: ['wifi'],
  };
  assert.equal(validatePlaceProfileInput(validProfile, 'vi'), null);
  assert.ok(validatePlaceProfileInput({ ...validProfile, openingHours: { holiday: 'Closed' } }, 'en'));
  assert.ok(validatePlaceProfileInput({ ...validProfile, openingHours: { mon: 'x'.repeat(121) } }, 'en'));
  assert.ok(
    validatePlaceProfileInput(
      { ...validProfile, galleryImageIds: Array.from({ length: FANPAGE_PROFILE_MAX_IMAGES_PER_SECTION + 1 }, (_, i) => `m${i}`) },
      'en',
    ),
  );
  assert.ok(validatePlaceProfileInput({ ...validProfile, galleryImageIds: ['m1', 'm1'] }, 'en'));
  assert.ok(
    validatePlaceProfileInput(
      { ...validProfile, menuItems: Array.from({ length: FANPAGE_PROFILE_MAX_ITEMS_PER_SECTION + 1 }, (_, i) => ({ name: `Item ${i}` })) },
      'en',
    ),
  );
  assert.ok(validatePlaceProfileInput({ ...validProfile, menuItems: [{ name: '   ' }] }, 'en'));
  assert.ok(validatePlaceProfileInput({ ...validProfile, menuItems: [{ name: 'n'.repeat(121) }] }, 'en'));
  assert.ok(validatePlaceProfileInput({ ...validProfile, menuItems: [{ name: 'Item', price: -1 }] }, 'en'));
  assert.ok(validatePlaceProfileInput({ ...validProfile, menuItems: [{ name: 'Item', currency: 'CURRENCYTOOLONG' }] }, 'en'));
  assert.ok(validatePlaceProfileInput({ ...validProfile, menuItems: [{ name: 'Item', description: 'd'.repeat(501) }] }, 'en'));
  assert.ok(
    validatePlaceProfileInput(
      { ...validProfile, amenityIds: Array.from({ length: FANPAGE_PROFILE_MAX_AMENITIES + 1 }, (_, i) => `a${i}`) },
      'en',
    ),
  );

  assert.ok(validateFanpageReplyInput('   ', 'en'));
  assert.ok(validateFanpageReplyInput('a'.repeat(FANPAGE_REPLY_MAX_CHARS + 1), 'en'));
  assert.equal(validateFanpageReplyInput('a'.repeat(FANPAGE_REPLY_MAX_CHARS), 'vi'), null);
});

test('SE214-43 Task 4: mapFanpageError handles SE214-42 codes and branches 409 PLACE_CLOSED by context', () => {
  const replyClosedEn = mapFanpageError({ status: 409, code: 'PLACE_CLOSED', message: 'closed' }, 'reply_review', 'en');
  const replyClosedVi = mapFanpageError({ status: 409, code: 'PLACE_CLOSED', message: 'closed' }, 'reply_review', 'vi');
  const verifyClosedEn = mapFanpageError({ status: 409, code: 'PLACE_CLOSED', message: 'closed' }, 'submit_verification', 'en');
  assert.match(replyClosedEn, /repl/i);
  assert.doesNotMatch(replyClosedEn, /verified/i);
  assert.match(replyClosedVi, /phản hồi/i);
  assert.match(verifyClosedEn, /verified/i);

  assert.match(mapFanpageError({ status: 403, code: 'OWNER_ESCALATION_FORBIDDEN' }, 'manage_admins', 'en'), /OWNER/);
  assert.match(mapFanpageError({ status: 403, code: 'OWNER_MODIFICATION_FORBIDDEN' }, 'manage_admins', 'en'), /OWNER/);
  assert.match(
    mapFanpageError({ status: 403, code: 'CANONICAL_PLACE_FIELD_FORBIDDEN', details: { forbiddenFields: ['name', 'rating'] } }, 'update_place_profile', 'en'),
    /name, rating/,
  );
  assert.match(mapFanpageError({ status: 403, code: 'FANPAGE_NOT_VERIFIED' }, 'update_place_profile', 'en'), /verified/i);
  const dupMsg = mapFanpageError({ status: 409, code: 'IDEMPOTENCY_KEY_REUSED' }, 'reply_review', 'vi');
  assert.match(dupMsg, /trùng lặp/i);
  assert.doesNotMatch(dupMsg, /Idempotency|BR-15|FANPAGE_PLACE_CONFLICT/i);
  assert.match(mapFanpageError({ status: 422, code: 'INVALID_AMENITY', details: { invalidAmenityIds: ['bad-am'] } }, 'update_place_profile', 'en'), /bad-am/);
  assert.match(mapFanpageError({ status: 422, code: 'INVALID_MEDIA' }, 'update_place_profile', 'vi'), /ảnh/i);
  assert.match(mapFanpageError({ status: 503, code: 'MEDIA_UNAVAILABLE' }, 'update_place_profile', 'en'), /media/i);
  assert.match(mapFanpageError({ status: 403 }, 'owner_transfer', 'en'), /Platform Admin|System ADMIN/i);
  assert.match(mapFanpageError({ status: 403 }, 'update_place_profile', 'vi'), /quản trị viên|verified/i);
  assert.match(mapFanpageError({ status: 403 }, 'reply_review', 'en'), /Official Fanpage|blocked|permission/i);
});
