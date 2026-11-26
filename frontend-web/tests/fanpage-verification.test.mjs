import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildVerificationRequest, missingEvidence, rejectReason, requiredEvidence, statusLabels } from '../src/lib/fanpage-verification.ts';

test('PB-31 AC5: sector evidence — café/food need space + menu, fashion needs space + catalog', () => {
  assert.deepEqual(requiredEvidence('cafe'), ['SPACE', 'MENU']);
  assert.deepEqual(requiredEvidence('restaurant-food'), ['SPACE', 'MENU']);
  assert.deepEqual(requiredEvidence('fashion-store'), ['SPACE', 'CATALOG']);
  assert.deepEqual(requiredEvidence('gym'), []);
  assert.deepEqual(missingEvidence(['SPACE', 'CATALOG'], ['SPACE', 'MENU']), ['CATALOG']);
});

test('PB-31 AC1: request carries exactly one placeId and rejects duplicate photos', () => {
  assert.deepEqual(buildVerificationRequest(' place-a ', [{ kind: 'SPACE', mediaId: 'm1' }]),
    { placeId: 'place-a', evidence: [{ kind: 'SPACE', mediaId: 'm1' }] });
  assert.throws(() => buildVerificationRequest('  ', []));
  assert.throws(() => buildVerificationRequest('p', [{ kind: 'SPACE', mediaId: 'm' }, { kind: 'MENU', mediaId: 'm' }]));
});

test('PB-31 AC2/AC4: rejection needs a reason; pending and conflict never read as official', () => {
  assert.throws(() => rejectReason('   '));
  assert.equal(rejectReason(' thiếu menu '), 'thiếu menu');
  assert.match(statusLabels.PENDING, /chưa có quyền Official/);
  assert.match(statusLabels.CONFLICT, /đã có Fanpage chính thức/);
});
