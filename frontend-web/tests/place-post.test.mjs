import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildPlaceLinkedPost,
  buildSharePatch,
  buildVisibilityPatch,
  parseScoreInput,
  placeAudience,
  placeLinkedErrorMessage,
  validatePlaceLinkedDraft,
  visibilityLabel,
} from '../src/lib/place-post.ts';
import { normalizePostDto, toPost } from '../src/lib/adapters.ts';

const place = { kind: 'place', id: 'place-1', name: 'Café A' };
const proposal = { kind: 'proposal', id: 'proposal-1', name: 'Quán mới' };
const draft = { postType: 'SHARE', target: place, text: '  Ngon ', mediaIds: [], audience: 'Public' };

test('PB-16 AC1: a Post is linked to exactly one Place or one Proposal, never none', () => {
  assert.deepEqual(buildPlaceLinkedPost(draft), { postType: 'SHARE', placeId: 'place-1', visibility: 'PUBLIC', content: 'Ngon' });
  const pending = buildPlaceLinkedPost({ ...draft, target: proposal });
  assert.equal(pending.placeProposalId, 'proposal-1');
  assert.ok(!('placeId' in pending));
  for (const target of [undefined, null, { kind: 'place', id: '', name: 'x' }]) {
    assert.throws(() => buildPlaceLinkedPost({ ...draft, target }), /địa điểm/);
  }
});

test('PB-16 AC2/AC5: SHARE never carries a score; REVIEW requires an integer score 1..5', () => {
  const share = buildPlaceLinkedPost({ ...draft, score: 4 });
  assert.ok(!('review' in share), 'SHARE must not send authorScore');
  assert.deepEqual(buildPlaceLinkedPost({ ...draft, postType: 'REVIEW', score: 4 }).review, { authorScore: 4 });
  for (const score of [undefined, null, 0, 6, 2.5, NaN]) {
    assert.throws(() => buildPlaceLinkedPost({ ...draft, postType: 'REVIEW', score }), /1 đến 5/);
  }
});

test('content or media is required and uploaded media is sent by id', () => {
  assert.throws(() => buildPlaceLinkedPost({ ...draft, text: '   ' }), /nội dung/);
  const media = buildPlaceLinkedPost({ ...draft, text: ' ', mediaIds: ['media-1'] });
  assert.deepEqual(media.mediaIds, ['media-1']);
  assert.ok(!('content' in media));
  assert.throws(() => buildPlaceLinkedPost({ ...draft, mediaIds: ['m', 'm'] }), /tải lên/);
});

test('audience is never widened: only Public stays public, narrower defaults become Friends', () => {
  assert.equal(placeAudience('Public'), 'Public');
  for (const audience of ['Friends', 'Only Me', 'Custom', undefined, null]) assert.equal(placeAudience(audience), 'Friends');
  assert.equal(buildPlaceLinkedPost({ ...draft, audience: 'Only Me' }).visibility, 'FRIENDS');
});

test('backend error codes map to actionable Vietnamese messages', () => {
  assert.match(placeLinkedErrorMessage('REVIEW_COOLDOWN'), /30 ngày/);
  assert.match(placeLinkedErrorMessage('INVALID_REVIEW_SCORE'), /1 đến 5/);
  assert.equal(placeLinkedErrorMessage('SOMETHING_ELSE'), undefined);
  assert.equal(placeLinkedErrorMessage(undefined), undefined);
});

test('adapter reads the place-linked GET shape as well as the legacy entity', () => {
  const typed = { postId: 'p-1', postType: 'REVIEW', author: { id: 'user-1' }, visibility: 'FRIENDS', placeId: 'place-1',
    publishStatus: 'PUBLISHED', publishedAt: '2026-11-23T00:00:00Z', version: 2, content: 'Tuyệt', mediaUrls: [],
    review: { authorScore: 4, attributes: [{ attributeId: 'drink-quality', score: 5 }] } };
  const post = toPost(typed, [{ id: 'user-1', name: 'Diễm', avatar: '', bio: '', location: '' }], 'user-1');
  assert.equal(post.id, 'p-1');
  assert.equal(post.author, 'Diễm');
  assert.equal(post.own, true);
  assert.equal(post.audience, 'Friends');
  assert.equal(post.postType, 'REVIEW');
  assert.equal(post.placeId, 'place-1');
  assert.equal(post.score, 4);
  assert.equal(post.version, 2);
  assert.deepEqual(post.reviewAttributes, [{ attributeId: 'drink-quality', score: 5 }]);
  const legacy = { id: 'old', authorId: 'user-2', content: 'Cũ', privacy: 'PRIVATE' };
  assert.equal(normalizePostDto(legacy), legacy);
  const legacyPost = toPost(legacy, [], 'user-1');
  assert.equal(legacyPost.postType, undefined);
  assert.equal(legacyPost.audience, 'Only Me');
});

test('PB-17 AC2: client validation reports field-level errors without sending invalid drafts', () => {
  const missingAll = validatePlaceLinkedDraft({ postType: 'REVIEW', target: undefined, text: '  ', hasAttachment: false, score: undefined });
  assert.ok(missingAll.content);
  assert.ok(missingAll.target);
  assert.ok(missingAll.score);

  for (const invalidScore of [0, 6, -1, 3.5, NaN]) {
    const outOfRange = validatePlaceLinkedDraft({ postType: 'REVIEW', target: place, text: 'Ok', hasAttachment: false, score: invalidScore });
    assert.match(outOfRange.score || '', /1 đến 5/);
  }
  assert.equal(parseScoreInput(''), undefined);
  assert.equal(parseScoreInput('6'), 6);

  // SHARE never triggers REVIEW score or attribute errors.
  const validShare = validatePlaceLinkedDraft({ postType: 'SHARE', target: place, text: 'Ok', hasAttachment: false, score: 0 });
  assert.deepEqual(validShare, {});
});

test('PB-17 AC4: PERMISSION_DENIED, PLACE_CLOSED, REVIEW_COOLDOWN and visibility errors include code and details', () => {
  assert.match(placeLinkedErrorMessage('PERMISSION_DENIED') || '', /PERMISSION_DENIED/);
  const tempClosed = placeLinkedErrorMessage('PLACE_CLOSED', { businessStatus: 'TEMPORARILY_CLOSED' }) || '';
  assert.match(tempClosed, /tạm đóng/);
  assert.match(tempClosed, /PLACE_CLOSED/);
  const permClosed = placeLinkedErrorMessage('PLACE_CLOSED', { businessStatus: 'PERMANENTLY_CLOSED' }) || '';
  assert.match(permClosed, /vĩnh viễn/);
  assert.match(permClosed, /PLACE_CLOSED/);
  const cooldown = placeLinkedErrorMessage('REVIEW_COOLDOWN', { retryAt: '2026-12-25T10:00:00Z' }) || '';
  assert.match(cooldown, /REVIEW_COOLDOWN/);
  assert.match(cooldown, /2026/);
  const downgrade = placeLinkedErrorMessage('VISIBILITY_DOWNGRADE_NOT_ALLOWED') || '';
  assert.match(downgrade, /VISIBILITY_DOWNGRADE_NOT_ALLOWED/);
  assert.equal(visibilityLabel('PUBLIC'), 'Công khai');
  assert.equal(visibilityLabel('FRIENDS'), 'Bạn bè');
});

test('PB-17 AC5: VisibilityPatch builder enforces PUBLIC/FRIENDS and positive integer expectedVersion', () => {
  assert.deepEqual(buildVisibilityPatch('PUBLIC', 1), { visibility: 'PUBLIC', expectedVersion: 1 });
  assert.deepEqual(buildVisibilityPatch('FRIENDS', 2), { visibility: 'FRIENDS', expectedVersion: 2 });
  assert.throws(() => buildVisibilityPatch('PRIVATE', 1), /Công khai hoặc Bạn bè/);
  assert.throws(() => buildVisibilityPatch('PUBLIC', 0), /Phiên bản/);
  assert.throws(() => buildVisibilityPatch('PUBLIC', 1.5), /Phiên bản/);
});

test('PB-17 AC6: optional REVIEW attributes omit unrated/removed entries and never synthesize score 3', () => {
  // Partial ratings + unrated suggested attribute -> only rated attribute is sent, never score 3.
  const partial = buildPlaceLinkedPost({
    ...draft,
    postType: 'REVIEW',
    score: 4,
    attributes: [
      { attributeId: 'drink-quality', score: 5 },
      { attributeId: 'quiet-space', score: null },
      { attributeId: 'service-quality', score: undefined },
    ],
  });
  assert.deepEqual(partial.review, {
    authorScore: 4,
    attributes: [{ attributeId: 'drink-quality', score: 5 }],
  });

  // All attributes unrated or removed -> attributes field omitted completely (no 3s).
  const noneRated = buildPlaceLinkedPost({
    ...draft,
    postType: 'REVIEW',
    score: 5,
    attributes: [{ attributeId: 'drink-quality', score: null }],
  });
  assert.deepEqual(noneRated.review, { authorScore: 5 });
  assert.ok(!('attributes' in noneRated.review));

  // SHARE ignores any attributes lingering in draft.
  const shareWithLeftovers = buildPlaceLinkedPost({
    ...draft,
    postType: 'SHARE',
    score: 4,
    attributes: [{ attributeId: 'drink-quality', score: 5 }],
  });
  assert.ok(!('review' in shareWithLeftovers));

  // Invalid explicit attribute score is rejected.
  assert.throws(() => buildPlaceLinkedPost({
    ...draft,
    postType: 'REVIEW',
    score: 4,
    attributes: [{ attributeId: 'drink-quality', score: 6 }],
  }), /1 đến 5/);
});

test('PB-20 AC1/AC5: legacy PRIVATE and CUSTOM posts keep original privacy without Place coercion', () => {
  const legacyPrivate = { id: 'legacy-priv', authorId: 'user-1', content: 'Riêng tư cũ', privacy: 'PRIVATE' };
  const legacyCustom = { id: 'legacy-cust', authorId: 'user-1', content: 'Tùy chỉnh cũ', privacy: 'CUSTOM', customAudienceUserIds: ['user-3'] };

  const mappedPrivate = toPost(legacyPrivate, [], 'user-1');
  assert.equal(mappedPrivate.placeId, undefined);
  assert.equal(mappedPrivate.postType, undefined);
  assert.equal(mappedPrivate.audience, 'Only Me');
  assert.equal(visibilityLabel(mappedPrivate.audience), 'Chỉ mình tôi');

  const mappedCustom = toPost(legacyCustom, [], 'user-1');
  assert.equal(mappedCustom.placeId, undefined);
  assert.equal(mappedCustom.postType, undefined);
  assert.equal(mappedCustom.audience, 'Custom');
  assert.equal(visibilityLabel(mappedCustom.audience), 'Tùy chỉnh');

  // normalizePostDto extracts authorId cleanly from PlaceLinkedPostDto (used by addComment).
  const typedRead = {
    postId: 'typed-1', postType: 'SHARE', visibility: 'PUBLIC', placeId: 'place-1',
    publishStatus: 'PUBLISHED', publishedAt: '2026-11-24T10:00:00Z', version: 1,
    author: { id: 'user-9' }, content: 'Chia sẻ', mediaUrls: [],
  };
  assert.equal(normalizePostDto(typedRead).authorId, 'user-9');
  assert.equal(normalizePostDto(typedRead).version, 1);
});

test('PB-50 AC4: PLACE_CLOSED on a comment/reaction (no businessStatus) explains the closure instead of a fake success', () => {
  const message = placeLinkedErrorMessage('PLACE_CLOSED', undefined) || '';
  assert.match(message, /đóng cửa/);
  assert.match(message, /PLACE_CLOSED/);
  assert.doesNotMatch(message, /thành công/);
});

test('PB-53: SHARE edit sends only expectedVersion and trimmed content, and explains the edit limit', () => {
  assert.deepEqual(buildSharePatch('  Sửa lại  ', 2), { expectedVersion: 2, content: 'Sửa lại' });
  assert.throws(() => buildSharePatch('   ', 1));
  assert.throws(() => buildSharePatch('x', 0));
  assert.equal('placeId' in buildSharePatch('x', 1), false);
  assert.match(placeLinkedErrorMessage('SHARE_EDIT_LIMIT_REACHED') || '', /2 lượt sửa/);
});

test('PB-22: REVIEW edit limit has its own message', () => {
  assert.match(placeLinkedErrorMessage('REVIEW_EDIT_LIMIT_REACHED') || '', /2 lượt sửa chung/);
});
