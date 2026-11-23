import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildPlaceLinkedPost, placeAudience, placeLinkedErrorMessage } from '../src/lib/place-post.ts';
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
    publishStatus: 'PUBLISHED', publishedAt: '2026-11-23T00:00:00Z', content: 'Tuyệt', mediaUrls: [], review: { authorScore: 4 } };
  const post = toPost(typed, [{ id: 'user-1', name: 'Diễm', avatar: '', bio: '', location: '' }], 'user-1');
  assert.equal(post.id, 'p-1');
  assert.equal(post.author, 'Diễm');
  assert.equal(post.own, true);
  assert.equal(post.audience, 'Friends');
  assert.equal(post.postType, 'REVIEW');
  assert.equal(post.placeId, 'place-1');
  assert.equal(post.score, 4);
  const legacy = { id: 'old', authorId: 'user-2', content: 'Cũ', privacy: 'PRIVATE' };
  assert.equal(normalizePostDto(legacy), legacy);
  const legacyPost = toPost(legacy, [], 'user-1');
  assert.equal(legacyPost.postType, undefined);
  assert.equal(legacyPost.audience, 'Only Me');
});
