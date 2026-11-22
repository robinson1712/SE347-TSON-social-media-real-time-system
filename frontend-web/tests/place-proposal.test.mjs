import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildPlaceProposal } from '../src/lib/place-proposal.ts';

const form = { name: '  Café A ', category: 'cafe', address: ' 268 Lý Thường Kiệt ', imageIds: ['image-1'] };

test('proposal sends the final pin in the PB-12 wire fields without rounding', () => {
  const first = { latitude: 10.7, longitude: 106.6 };
  const last = { latitude: 10.77351234, longitude: 106.65987654 };
  assert.notDeepEqual(buildPlaceProposal({ ...form, pin: first }), buildPlaceProposal({ ...form, pin: last }));
  assert.deepEqual(buildPlaceProposal({ ...form, pin: last }), {
    name: 'Café A', primaryCategoryId: 'cafe', imageIds: ['image-1'], address: '268 Lý Thường Kiệt', ...last,
  });
});

test('address fallback omits both coordinate fields and still requires an image', () => {
  const body = buildPlaceProposal({ ...form, pin: null });
  assert.equal(body.address, '268 Lý Thường Kiệt');
  assert.ok(!('latitude' in body) && !('longitude' in body));
  assert.throws(() => buildPlaceProposal({ ...form, pin: null, address: ' ' }), /địa chỉ/);
  assert.throws(() => buildPlaceProposal({ ...form, pin: null, imageIds: [] }), /ảnh/);
});

test('invalid coordinates cannot turn into nulls or an address-only request', () => {
  for (const pin of [{ latitude: 91, longitude: 0 }, { latitude: 0, longitude: 181 },
    { latitude: NaN, longitude: 106.6 }, { latitude: 106.6, longitude: 10.7 },
    { latitude: 0, longitude: Infinity }]) {
    assert.throws(() => buildPlaceProposal({ ...form, pin }), /Tọa độ/);
  }
});
