import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CATEGORY_ATTRIBUTES,
  MAX_TYPED_POST_EDITS,
  attributesForCategory,
  buildCreateTypedPostBody,
  buildReviewPatchBody,
  buildSharePatchBody,
  canLegacyEditPost,
  canPostToTarget,
  canUpgradeVisibility,
  extractMediaIdFromUrl,
  getTypedEditEligibility,
  loadRecentPendingProposals,
  mapTypedPostError,
  normalizeAudiencePreference,
  rememberPendingProposal,
  parseTypedPostCreated,
  targetCategoryId,
  validateTypedPostDraft,
  visibilityFromAudience,
} from '../src/lib/place-post-contract.ts';
import { ApiError } from '../src/lib/api-client.ts';

const ACTIVE_PLACE = {
  kind: 'place',
  place: {
    id: 'place-1', name: 'Cà phê Góc Sân', primaryCategoryId: 'cafe', secondaryCategoryIds: [],
    businessStatus: 'ACTIVE', recordStatus: 'ACTIVE',
    location: { address: '227 NVC', latitude: 10.77, longitude: 106.66 },
  },
};
const PENDING_PROPOSAL = {
  kind: 'proposal',
  proposal: {
    id: 'prop-1', status: 'PENDING', name: 'Quán chờ duyệt', primaryCategoryId: 'restaurant-food',
    imageIds: ['media-1'], address: '12 Lê Lợi', latitude: 10.77, longitude: 106.7,
    createdAt: '2026-11-23T00:00:00Z',
  },
};
const draft = (overrides = {}) => ({
  postType: 'SHARE', target: ACTIVE_PLACE, visibility: 'PUBLIC',
  content: 'Ghé quán', mediaIds: [], authorScore: null, attributes: [], ...overrides,
});

test('CATEGORY_ATTRIBUTES defines exactly 4 attributes per MVP category (12 total)', () => {
  assert.equal(CATEGORY_ATTRIBUTES.cafe.length, 4);
  assert.equal(CATEGORY_ATTRIBUTES['restaurant-food'].length, 4);
  assert.equal(CATEGORY_ATTRIBUTES['fashion-store'].length, 4);
  assert.equal(attributesForCategory('cafe')[0].id, 'drink-quality');
  assert.deepEqual(attributesForCategory('unknown'), []);

  const ids = Object.values(CATEGORY_ATTRIBUTES).flat().map(attribute => attribute.id);
  assert.equal(ids.length, 12);
  assert.equal(new Set(ids).size, 12);
  assert.deepEqual(ids, [
    'drink-quality', 'quiet-space', 'study-work-friendly', 'service-quality',
    'food-quality', 'hygiene', 'comfortable-space', 'staff-attitude',
    'style-variety', 'value-for-money', 'fitting-room', 'fashion-staff-attitude',
  ]);
  assert.equal(attributesForCategory('restaurant-food')[0].categoryId, 'restaurant-food');
});

test('AC1 & AT-05: SHARE omits review; REVIEW requires integer authorScore 1..5 and target XOR', () => {
  assert.ok(validateTypedPostDraft({
    postType: 'SHARE', target: null, visibility: 'PUBLIC', content: 'Hi', mediaIds: [], authorScore: null, attributes: [],
  })?.target);
  assert.ok(validateTypedPostDraft({
    postType: 'REVIEW', target: ACTIVE_PLACE, visibility: 'PUBLIC', content: 'Good', mediaIds: [], authorScore: null, attributes: [],
  })?.authorScore);
  assert.ok(validateTypedPostDraft({
    postType: 'REVIEW', target: ACTIVE_PLACE, visibility: 'PUBLIC', content: 'Good', mediaIds: [], authorScore: 4.5, attributes: [],
  })?.authorScore);
  assert.ok(validateTypedPostDraft({
    postType: 'SHARE', target: ACTIVE_PLACE, visibility: 'PUBLIC', content: '   ', mediaIds: [], authorScore: null, attributes: [],
  })?.contentOrMedia);
  assert.equal(validateTypedPostDraft(draft({ postType: 'REVIEW', authorScore: 4 })), null);
  assert.ok(validateTypedPostDraft(draft({ visibility: 'PRIVATE' }))?.visibility);
  assert.ok(validateTypedPostDraft(draft({ target: PENDING_PROPOSAL, postType: 'SHARE' })) === null);

  const decided = { kind: 'proposal', proposal: { ...PENDING_PROPOSAL.proposal, status: 'APPROVED', placeId: 'place-9' } };
  assert.ok(validateTypedPostDraft(draft({ target: decided }))?.target);

  const shareBody = buildCreateTypedPostBody({
    postType: 'SHARE', target: ACTIVE_PLACE, visibility: 'FRIENDS', content: 'Ghé quán', mediaIds: [], authorScore: 5, attributes: [{ attributeId: 'drink-quality', score: 5 }],
  });
  assert.equal('review' in shareBody, false);
  assert.deepEqual(shareBody, { postType: 'SHARE', placeId: 'place-1', visibility: 'FRIENDS', content: 'Ghé quán' });

  const reviewBody = buildCreateTypedPostBody({
    postType: 'REVIEW', target: ACTIVE_PLACE, visibility: 'PUBLIC', content: 'Ngon', mediaIds: ['m1'], authorScore: 4,
    attributes: [{ attributeId: 'drink-quality', score: 5 }, { attributeId: 'quiet-space', score: null }],
  });
  assert.deepEqual(reviewBody, {
    postType: 'REVIEW', placeId: 'place-1', visibility: 'PUBLIC', content: 'Ngon', mediaIds: ['m1'],
    review: { authorScore: 4, attributes: [{ attributeId: 'drink-quality', score: 5 }] },
  });

  const proposalBody = buildCreateTypedPostBody(draft({
    target: PENDING_PROPOSAL, postType: 'REVIEW', authorScore: 3, content: '  Bài chờ duyệt  ',
    attributes: [{ attributeId: 'food-quality', score: 4 }],
  }));
  assert.deepEqual(proposalBody, {
    postType: 'REVIEW', placeProposalId: 'prop-1', visibility: 'PUBLIC', content: 'Bài chờ duyệt',
    review: { authorScore: 3, attributes: [{ attributeId: 'food-quality', score: 4 }] },
  });

  const mediaOnly = buildCreateTypedPostBody(draft({ content: '   ', mediaIds: ['m1'] }));
  assert.deepEqual(mediaOnly, { postType: 'SHARE', placeId: 'place-1', visibility: 'PUBLIC', mediaIds: ['m1'] });

  const noAttributes = buildCreateTypedPostBody(draft({
    postType: 'REVIEW', authorScore: 2, attributes: [{ attributeId: 'quiet-space', score: null }],
  }));
  assert.deepEqual(noAttributes.review, { authorScore: 2 });
});

test('Review Focus #1 & #3 & #4: blocks wrong-category attributes, closed places, and migrates Only Me to Friends', () => {
  const wrongCat = validateTypedPostDraft({
    postType: 'REVIEW', target: ACTIVE_PLACE, visibility: 'PUBLIC', content: 'Test', mediaIds: [], authorScore: 4,
    attributes: [{ attributeId: 'food-quality', score: 5 }],
  });
  assert.ok(wrongCat?.attributes);
  assert.ok(validateTypedPostDraft(draft({
    postType: 'REVIEW', authorScore: 4,
    attributes: [{ attributeId: 'drink-quality', score: 5 }, { attributeId: 'drink-quality', score: 4 }],
  }))?.attributes);
  assert.ok(validateTypedPostDraft(draft({
    postType: 'REVIEW', authorScore: 4, attributes: [{ attributeId: 'drink-quality', score: 9 }],
  }))?.attributes);
  assert.equal(validateTypedPostDraft(draft({
    postType: 'REVIEW', authorScore: 4, attributes: [{ attributeId: 'drink-quality', score: 5 }],
  })), null);

  const tempClosed = { kind: 'place', place: { ...ACTIVE_PLACE.place, businessStatus: 'TEMPORARILY_CLOSED' } };
  assert.equal(canPostToTarget(tempClosed, 'SHARE').allowed, true);
  assert.equal(canPostToTarget(tempClosed, 'REVIEW').allowed, false);
  assert.ok(validateTypedPostDraft(draft({ target: tempClosed, postType: 'REVIEW', authorScore: 3 }))?.target);

  const permClosed = { kind: 'place', place: { ...ACTIVE_PLACE.place, businessStatus: 'PERMANENTLY_CLOSED' } };
  assert.equal(canPostToTarget(permClosed, 'SHARE').allowed, false);
  assert.equal(canPostToTarget(permClosed, 'REVIEW').allowed, false);
  assert.ok(validateTypedPostDraft(draft({ target: permClosed }))?.target);

  const relocated = { kind: 'place', place: { ...ACTIVE_PLACE.place, businessStatus: 'RELOCATED' } };
  assert.equal(canPostToTarget(relocated, 'SHARE').allowed, false);

  assert.equal(normalizeAudiencePreference('Only Me'), 'Friends');
  assert.equal(normalizeAudiencePreference('Private'), 'Friends');
  assert.equal(normalizeAudiencePreference('PRIVATE'), 'Friends');
  assert.equal(normalizeAudiencePreference('Public'), 'Public');
  assert.equal(normalizeAudiencePreference('Friends'), 'Friends');
  assert.equal(normalizeAudiencePreference(undefined), 'Public');
  assert.equal(normalizeAudiencePreference(42), 'Public');
  assert.equal(visibilityFromAudience('Public'), 'PUBLIC');
  assert.equal(visibilityFromAudience('Friends'), 'FRIENDS');

  assert.equal(targetCategoryId(ACTIVE_PLACE), 'cafe');
  assert.equal(targetCategoryId(PENDING_PROPOSAL), 'restaurant-food');
  assert.equal(targetCategoryId(null), null);

  const pendingCreated = parseTypedPostCreated({
    postId: 'p-1', postType: 'REVIEW', placeProposalId: 'prop-1', visibility: 'FRIENDS',
    publishStatus: 'PENDING_PLACE', editCount: 0, version: 1,
  });
  assert.equal(pendingCreated?.publishStatus, 'PENDING_PLACE');
  assert.equal(parseTypedPostCreated({
    postId: 'p-1', postType: 'REVIEW', placeId: 'pl-1', placeProposalId: 'prop-1', visibility: 'FRIENDS',
    publishStatus: 'PUBLISHED', editCount: 0, version: 1,
  }), null);
  assert.equal(parseTypedPostCreated({
    postId: 'p-1', postType: 'REVIEW', placeProposalId: 'prop-1', visibility: 'FRIENDS',
    publishStatus: 'PUBLISHED', editCount: 0, version: 1,
  }), null);
  assert.equal(parseTypedPostCreated({
    postId: 'p-2', postType: 'SHARE', placeId: 'pl-1', visibility: 'PUBLIC',
    publishStatus: 'PUBLISHED', editCount: 0, version: 3,
  })?.placeId, 'pl-1');
});

test('AC2 / AT-30: visibility upgrade is one-way and only for the owner of a published FRIENDS post', () => {
  assert.equal(canUpgradeVisibility({ own: true, audience: 'Friends', postType: 'REVIEW', publishStatus: 'PUBLISHED', version: 1 }), true);
  assert.equal(canUpgradeVisibility({ own: true, audience: 'Friends', postType: 'SHARE', publishStatus: 'PUBLISHED', version: 2 }), true);
  assert.equal(canUpgradeVisibility({ own: true, audience: 'Friends', postType: 'REVIEW', publishStatus: 'PUBLISHED' }), false);
  assert.equal(canUpgradeVisibility({ own: true, audience: 'Friends', postType: 'REVIEW', publishStatus: 'PUBLISHED', version: 0 }), false);
  assert.equal(canUpgradeVisibility({ own: true, audience: 'Friends', postType: 'REVIEW', publishStatus: 'PUBLISHED', version: 1.5 }), false);
  assert.equal(canUpgradeVisibility({ own: true, audience: 'Public', postType: 'REVIEW', publishStatus: 'PUBLISHED', version: 1 }), false);
  assert.equal(canUpgradeVisibility({ own: false, audience: 'Friends', postType: 'REVIEW', publishStatus: 'PUBLISHED', version: 1 }), false);
  assert.equal(canUpgradeVisibility({ own: true, audience: 'Friends', postType: 'REVIEW', publishStatus: 'PENDING_PLACE', version: 1 }), false);
});

test('maps PB-02 server error codes to clear Vietnamese feedback', () => {
  const message = code => mapTypedPostError(new ApiError('boom', 409, code));
  assert.match(message('REVIEW_COOLDOWN'), /đánh giá/i);
  assert.match(message('PLACE_CLOSED'), /địa điểm/i);
  assert.match(message('PROPOSAL_ALREADY_DECIDED'), /đề xuất/i);
  assert.match(message('INVALID_ATTRIBUTE'), /thuộc tính/i);
  assert.match(message('INVALID_REVIEW_SCORE'), /sao/i);
  assert.match(message('VISIBILITY_DOWNGRADE_NOT_ALLOWED'), /công khai/i);
  assert.match(message('IDEMPOTENCY_KEY_REUSED'), /gửi lại/i);
  const offline = mapTypedPostError(new ApiError('Không có kết nối mạng.', 0, 'NETWORK_OFFLINE'));
  assert.match(offline, /kết nối mạng/i);
  assert.doesNotMatch(offline, /backend/i);
  assert.match(mapTypedPostError(new Error('raw failure')), /raw failure/);
  assert.ok(mapTypedPostError(null).length > 0);
});

// --- SE214-27 deep review fixes -------------------------------------------------

test('Minor #11: rememberPendingProposal ignores anything that is not PENDING', () => {
  const store = (() => { const data = new Map(); return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, String(value)), removeItem: key => data.delete(key) }; })();
  const proposal = { id: 'proposal-1', status: 'PENDING', name: 'Quán', primaryCategoryId: 'cafe', imageIds: ['media-1'], address: 'A', createdAt: '2026-11-23T00:00:00Z' };
  rememberPendingProposal('user-1', proposal, store);
  assert.equal(loadRecentPendingProposals('user-1', store).length, 1);

  rememberPendingProposal('user-1', { ...proposal, id: 'proposal-2', status: 'APPROVED' }, store);
  rememberPendingProposal('user-1', { ...proposal, id: 'proposal-3', status: 'REJECTED' }, store);
  const kept = loadRecentPendingProposals('user-1', store).map(item => item.id);
  assert.deepEqual(Array.from(kept), ['proposal-1'], 'only PENDING proposals are cached for reuse');
});

test('Critical #3: every PB-02 create error code maps to Vietnamese guidance', () => {
  const codes = ['PLACE_NOT_FOUND', 'RESOURCE_NOT_FOUND', 'PERMISSION_DENIED', 'INVALID_POST_PAYLOAD', 'INVALID_PLACE_REFERENCE', 'INVALID_VISIBILITY', 'CONCURRENT_MODIFICATION'];
  for (const code of codes) {
    const message = mapTypedPostError(new ApiError('raw english', 400, code), 'create');
    assert.notEqual(message, 'raw english', `${code} must not leak the raw server message`);
    assert.doesNotMatch(message, /chưa hỗ trợ/i, `${code} is not an unsupported-PATCH error`);
  }
});

test('canLegacyEditPost allows own legacy posts and rejects non-own or typed SHARE/REVIEW posts', () => {
  assert.equal(canLegacyEditPost({ own: true }), true);
  assert.equal(canLegacyEditPost({ own: true, postType: undefined }), true);
  assert.equal(canLegacyEditPost({ own: false }), false);
  assert.equal(canLegacyEditPost({ own: false, postType: undefined }), false);
  assert.equal(canLegacyEditPost({ own: true, postType: 'SHARE' }), false);
  const review = canLegacyEditPost({ own: true, postType: 'REVIEW' });
  assert.equal(review, false);
});

test('extractMediaIdFromUrl extracts /api/media/{id}/content/* ids and ignores external/static URLs', () => {
  assert.equal(extractMediaIdFromUrl('/api/media/abc-123/content/media.png'), 'abc-123');
  assert.equal(extractMediaIdFromUrl('/api/media/abc-123/content/pic.jpg?v=1'), 'abc-123');
  assert.equal(extractMediaIdFromUrl('https://cdn.example/pic.jpg'), null);
  assert.equal(extractMediaIdFromUrl('/assets/a.png'), null);
});

test('getTypedEditEligibility enforces ownership, publishStatus, 2-edit limit, and Place closure rules', () => {
  assert.equal(MAX_TYPED_POST_EDITS, 2);
  assert.deepEqual(
    getTypedEditEligibility({ own: true, postType: 'SHARE', publishStatus: 'PUBLISHED', editCount: 0 }, 'ACTIVE', 'ACTIVE'),
    { allowed: true, remainingEdits: 2 },
  );
  assert.deepEqual(
    getTypedEditEligibility({ own: true, postType: 'REVIEW', publishStatus: 'PUBLISHED', editCount: 1 }, 'ACTIVE', 'ACTIVE'),
    { allowed: true, remainingEdits: 1 },
  );
  assert.deepEqual(
    getTypedEditEligibility({ own: true, postType: 'SHARE', publishStatus: 'PUBLISHED' }, 'ACTIVE', 'ACTIVE'),
    { allowed: true, remainingEdits: 2 },
  );
  assert.deepEqual(
    getTypedEditEligibility({ own: true, postType: 'SHARE', publishStatus: 'PUBLISHED', editCount: 2 }, 'ACTIVE', 'ACTIVE'),
    { allowed: false, reasonCode: 'EDIT_LIMIT_REACHED', remainingEdits: 0 },
  );
  assert.deepEqual(
    getTypedEditEligibility({ own: true, postType: 'SHARE', publishStatus: 'PUBLISHED', editCount: 0 }, 'TEMPORARILY_CLOSED', 'ACTIVE'),
    { allowed: true, remainingEdits: 2 },
  );
  assert.deepEqual(
    getTypedEditEligibility({ own: true, postType: 'REVIEW', publishStatus: 'PUBLISHED', editCount: 0 }, 'TEMPORARILY_CLOSED', 'ACTIVE'),
    { allowed: false, reasonCode: 'PLACE_CLOSED', remainingEdits: 2 },
  );
  assert.deepEqual(
    getTypedEditEligibility({ own: true, postType: 'SHARE', publishStatus: 'PUBLISHED', editCount: 0 }, 'PERMANENTLY_CLOSED', 'ACTIVE'),
    { allowed: false, reasonCode: 'PLACE_CLOSED', remainingEdits: 2 },
  );
  assert.deepEqual(
    getTypedEditEligibility({ own: true, postType: 'REVIEW', publishStatus: 'PUBLISHED', editCount: 0 }, 'RELOCATED', 'ACTIVE'),
    { allowed: false, reasonCode: 'PLACE_CLOSED', remainingEdits: 2 },
  );
  assert.deepEqual(
    getTypedEditEligibility({ own: true, postType: 'SHARE', publishStatus: 'PUBLISHED', editCount: 0 }, 'ACTIVE', 'ARCHIVED'),
    { allowed: false, reasonCode: 'PLACE_CLOSED', remainingEdits: 2 },
  );
  assert.equal(getTypedEditEligibility({ own: false, postType: 'SHARE', publishStatus: 'PUBLISHED' }).reasonCode, 'NOT_OWNER');
  assert.equal(getTypedEditEligibility({ own: true, postType: 'SHARE', publishStatus: 'PENDING_PLACE' }).reasonCode, 'NOT_PUBLISHED');
  assert.equal(getTypedEditEligibility({ own: true, publishStatus: 'PUBLISHED' }).reasonCode, 'NOT_TYPED');
});

test('buildSharePatchBody enforces strict allowlist, no-op detection, blank-content guard, and external URL safety', () => {
  // No-op (order-insensitive media set)
  assert.deepEqual(
    buildSharePatchBody({
      expectedVersion: 2,
      initialContent: 'Hello',
      nextContent: '  Hello  ',
      initialMediaIds: ['m1', 'm2'],
      nextMediaIds: ['m2', 'm1'],
    }),
    { body: null },
  );

  // Content-only edit omits mediaIds
  const contentOnly = buildSharePatchBody({
    expectedVersion: 2,
    initialContent: 'Old',
    nextContent: 'New text',
    initialMediaIds: ['m1'],
    nextMediaIds: ['m1'],
  });
  assert.deepEqual(contentOnly, { body: { expectedVersion: 2, content: 'New text' } });
  assert.equal('mediaIds' in contentOnly.body, false);
  assert.equal('postType' in contentOnly.body, false);
  assert.equal('placeId' in contentOnly.body, false);
  assert.equal('visibility' in contentOnly.body, false);
  assert.equal('review' in contentOnly.body, false);

  // Media-only edit omits content
  const mediaOnly = buildSharePatchBody({
    expectedVersion: 3,
    initialContent: 'Keep',
    nextContent: 'Keep',
    initialMediaIds: ['m1'],
    nextMediaIds: ['m1', 'm2'],
  });
  assert.deepEqual(mediaOnly, { body: { expectedVersion: 3, mediaIds: ['m1', 'm2'] } });
  assert.equal('content' in mediaOnly.body, false);

  // Clearing non-blank initialContent to blank is rejected even if media remains
  const clearedText = buildSharePatchBody({
    expectedVersion: 2,
    initialContent: 'Existing text',
    nextContent: '   ',
    initialMediaIds: ['m1'],
    nextMediaIds: ['m1'],
  });
  assert.equal(clearedText.body, null);
  assert.ok(clearedText.error);

  // Media-only SHARE (initialContent '') allows omitting content when mediaIds >= 1
  const mediaOnlyShareEdit = buildSharePatchBody({
    expectedVersion: 2,
    initialContent: '',
    nextContent: '',
    initialMediaIds: ['m1'],
    nextMediaIds: ['m2'],
  });
  assert.deepEqual(mediaOnlyShareEdit, { body: { expectedVersion: 2, mediaIds: ['m2'] } });

  // Media-only SHARE rejecting removal of all media when content is blank
  const emptyAll = buildSharePatchBody({
    expectedVersion: 2,
    initialContent: '',
    nextContent: '',
    initialMediaIds: ['m1'],
    nextMediaIds: [],
  });
  assert.equal(emptyAll.body, null);
  assert.ok(emptyAll.error);

  // Legacy external URLs: preserved on content-only edit
  const extContentOnly = buildSharePatchBody({
    expectedVersion: 2,
    initialContent: 'Old',
    nextContent: 'Updated',
    initialMediaIds: [],
    nextMediaIds: [],
    initialExternalUrls: ['https://cdn.example/a.jpg'],
    nextExternalUrls: ['https://cdn.example/a.jpg'],
  });
  assert.deepEqual(extContentOnly, { body: { expectedVersion: 2, content: 'Updated' } });

  // Rejects mutating mediaIds while keeping any external URLs
  const extMixed = buildSharePatchBody({
    expectedVersion: 2,
    initialContent: 'Old',
    nextContent: 'Old',
    initialMediaIds: [],
    nextMediaIds: ['m-new'],
    initialExternalUrls: ['https://cdn.example/a.jpg'],
    nextExternalUrls: ['https://cdn.example/a.jpg'],
  });
  assert.equal(extMixed.body, null);
  assert.ok(extMixed.error);

  // Allows media replacement once all legacy external URLs are removed
  const extReplaced = buildSharePatchBody({
    expectedVersion: 2,
    initialContent: 'Old',
    nextContent: 'Old',
    initialMediaIds: [],
    nextMediaIds: ['m-new'],
    initialExternalUrls: ['https://cdn.example/a.jpg'],
    nextExternalUrls: [],
  });
  assert.deepEqual(extReplaced, { body: { expectedVersion: 2, mediaIds: ['m-new'] } });

  // Rejects > 20 mediaIds
  const tooMany = buildSharePatchBody({
    expectedVersion: 2,
    initialContent: 'Old',
    nextContent: 'Old',
    initialMediaIds: [],
    nextMediaIds: Array.from({ length: 21 }, (_, i) => `m-${i}`),
  });
  assert.equal(tooMany.body, null);
  assert.ok(tooMany.error);
});

test('buildReviewPatchBody never emits mediaIds, handles attribute clearing, blank-content guard, and no-op', () => {
  // No-op including unrated null rows
  assert.deepEqual(
    buildReviewPatchBody({
      expectedVersion: 2,
      initialContent: 'Nice',
      nextContent: ' Nice ',
      initialAuthorScore: 4,
      nextAuthorScore: 4,
      initialAttributes: [],
      nextAttributes: [{ attributeId: 'drink-quality', score: null }],
      categoryId: 'cafe',
    }),
    { body: null },
  );

  // Score + attributes edit never emits mediaIds or immutable fields
  const edited = buildReviewPatchBody({
    expectedVersion: 2,
    initialContent: 'Nice',
    nextContent: 'Much better',
    initialAuthorScore: 4,
    nextAuthorScore: 5,
    initialAttributes: [{ attributeId: 'drink-quality', score: 4 }],
    nextAttributes: [{ attributeId: 'drink-quality', score: 5 }, { attributeId: 'quiet-space', score: null }],
    categoryId: 'cafe',
  });
  assert.deepEqual(edited, {
    body: {
      expectedVersion: 2,
      content: 'Much better',
      authorScore: 5,
      attributes: [{ attributeId: 'drink-quality', score: 5 }],
    },
  });
  assert.equal('mediaIds' in edited.body, false);
  assert.equal('postType' in edited.body, false);
  assert.equal('placeId' in edited.body, false);
  assert.equal('visibility' in edited.body, false);

  // Clearing previously saved attributes emits attributes: []
  const clearedAttrs = buildReviewPatchBody({
    expectedVersion: 2,
    initialContent: 'Nice',
    nextContent: 'Nice',
    initialAuthorScore: 4,
    nextAuthorScore: 4,
    initialAttributes: [{ attributeId: 'drink-quality', score: 4 }],
    nextAttributes: [{ attributeId: 'drink-quality', score: null }],
    categoryId: 'cafe',
  });
  assert.deepEqual(clearedAttrs, { body: { expectedVersion: 2, attributes: [] } });

  // Rejects clearing non-empty initialContent to blank
  const clearedContent = buildReviewPatchBody({
    expectedVersion: 2,
    initialContent: 'Has text',
    nextContent: '  ',
    initialAuthorScore: 4,
    nextAuthorScore: 5,
    initialAttributes: [],
    nextAttributes: [],
    categoryId: 'cafe',
  });
  assert.equal(clearedContent.body, null);
  assert.ok(clearedContent.error);

  // Allows unchanged blank initialContent when score changes
  const blankInitialScoreChange = buildReviewPatchBody({
    expectedVersion: 2,
    initialContent: '',
    nextContent: '',
    initialAuthorScore: 3,
    nextAuthorScore: 5,
    initialAttributes: [],
    nextAttributes: [],
    categoryId: 'cafe',
  });
  assert.deepEqual(blankInitialScoreChange, { body: { expectedVersion: 2, authorScore: 5 } });

  // Rejects wrong-category attributes
  const wrongCat = buildReviewPatchBody({
    expectedVersion: 2,
    initialContent: 'Nice',
    nextContent: 'Nice',
    initialAuthorScore: 4,
    nextAuthorScore: 4,
    initialAttributes: [],
    nextAttributes: [{ attributeId: 'food-quality', score: 5 }],
    categoryId: 'cafe',
  });
  assert.equal(wrongCat.body, null);
  assert.ok(wrongCat.error);

  // Rejects > 12 attributes
  const tooManyAttrs = buildReviewPatchBody({
    expectedVersion: 2,
    initialContent: 'Nice',
    nextContent: 'Nice',
    initialAuthorScore: 4,
    nextAuthorScore: 4,
    initialAttributes: [],
    nextAttributes: Array.from({ length: 13 }, (_, i) => ({ attributeId: `attr-${i}`, score: 4 })),
    categoryId: null,
  });
  assert.equal(tooManyAttrs.body, null);
  assert.ok(tooManyAttrs.error);
});

test('canUpgradeVisibility blocks PERMANENTLY_CLOSED and RELOCATED places while allowing ACTIVE and TEMPORARILY_CLOSED', () => {
  const base = { own: true, audience: 'Friends', postType: 'SHARE', publishStatus: 'PUBLISHED', version: 2 };
  assert.equal(canUpgradeVisibility(base, 'ACTIVE'), true);
  assert.equal(canUpgradeVisibility(base, 'TEMPORARILY_CLOSED'), true);
  assert.equal(canUpgradeVisibility(base, null), true);
  assert.equal(canUpgradeVisibility(base, 'PERMANENTLY_CLOSED'), false);
  assert.equal(canUpgradeVisibility(base, 'RELOCATED'), false);
});

test('mapTypedPostError translates Sprint 2 edit, rating, and closure codes in vi and en', () => {
  const codes = [
    'SHARE_EDIT_LIMIT_REACHED',
    'REVIEW_EDIT_LIMIT_REACHED',
    'IMMUTABLE_FIELD',
    'SELF_RATING_NOT_ALLOWED',
    'REVIEW_NOT_RATEABLE',
    'CONCURRENT_MODIFICATION',
  ];
  for (const code of codes) {
    const vi = mapTypedPostError(new ApiError('raw', 409, code), 'edit', 'vi');
    const en = mapTypedPostError(new ApiError('raw', 409, code), 'edit', 'en');
    assert.notEqual(vi, 'raw');
    assert.notEqual(en, 'raw');
    assert.notEqual(vi, en);
  }
  for (const ctx of ['create', 'visibility', 'edit', 'rating', 'interact']) {
    const vi = mapTypedPostError(new ApiError('raw', 409, 'PLACE_CLOSED'), ctx, 'vi');
    const en = mapTypedPostError(new ApiError('raw', 409, 'PLACE_CLOSED'), ctx, 'en');
    assert.notEqual(vi, 'raw');
    assert.notEqual(en, 'raw');
    assert.notEqual(vi, en);
  }
});

test('PR108-1 & PR108-4: canPostToTarget blocks MERGED/ARCHIVED recordStatus and getTypedEditEligibility allows omitted publishStatus', () => {
  const mergedPlace = { kind: 'place', place: { ...ACTIVE_PLACE.place, businessStatus: 'ACTIVE', recordStatus: 'MERGED' } };
  assert.equal(canPostToTarget(mergedPlace, 'SHARE').allowed, false);
  assert.equal(canPostToTarget(mergedPlace, 'REVIEW').allowed, false);
  assert.ok(validateTypedPostDraft(draft({ target: mergedPlace }))?.target);

  const archivedTempPlace = { kind: 'place', place: { ...ACTIVE_PLACE.place, businessStatus: 'TEMPORARILY_CLOSED', recordStatus: 'ARCHIVED' } };
  assert.equal(canPostToTarget(archivedTempPlace, 'SHARE').allowed, false);

  assert.deepEqual(
    getTypedEditEligibility({ own: true, postType: 'SHARE', editCount: 1 }, 'ACTIVE', 'ACTIVE'),
    { allowed: true, remainingEdits: 1 },
  );
  for (const status of ['PENDING_PLACE', 'PUBLISHING', 'DISCARDED', 'DELETED']) {
    assert.equal(
      getTypedEditEligibility({ own: true, postType: 'SHARE', publishStatus: status }, 'ACTIVE', 'ACTIVE').reasonCode,
      'NOT_PUBLISHED',
    );
  }
});
