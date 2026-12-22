import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  AMENITY_SEAM_OPTIONS,
  amenityDisplayName,
  areaDisplayName,
  attributeOptionsForCategory,
  attributeSeamOptionsForCategory,
  buildPlaceSearchPath,
  CANONICAL_AMENITY_OPTIONS,
  CANONICAL_AREA_OPTIONS,
  CANONICAL_PRICE_OPTIONS,
  DEFAULT_PLACE_FILTER_CAPABILITIES,
  hasActivePlaceFilters,
  parseAmenityList,
  parseAreaList,
  PLACE_RATING_THRESHOLDS,
  priceLevelDisplayLabel,
  pruneAttributeIdsForCategory,
  toggleFilterId,
  validatePlaceSearchQuery,
} from '../src/lib/place-filter-contract.ts';

test('buildPlaceSearchPath omits defaults and serializes combined filters with %20 spaces', () => {
  assert.equal(buildPlaceSearchPath({}), '/api/places?page=0&size=12');
  assert.equal(
    buildPlaceSearchPath({ q: '   ', categoryId: 'all', minRating: null, page: 0, size: 12 }),
    '/api/places?page=0&size=12',
  );
  assert.equal(
    buildPlaceSearchPath({ q: '  Cà phê Lê Lợi  ', categoryId: 'cafe', minRating: 4.5, page: 1, size: 12 }),
    '/api/places?q=C%C3%A0%20ph%C3%AA%20L%C3%AA%20L%E1%BB%A3i&categoryId=cafe&minRating=4.5&page=1&size=12',
  );
  assert.deepEqual([...PLACE_RATING_THRESHOLDS], [3, 3.5, 4, 4.5]);
});

test('buildPlaceSearchPath rejects invalid minRating, page, and size bounds', () => {
  for (const bad of [0, 0.99, 5.1, 5.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => buildPlaceSearchPath({ minRating: bad }), RangeError);
  }
  assert.throws(() => buildPlaceSearchPath({ page: -1 }), RangeError);
  assert.throws(() => buildPlaceSearchPath({ size: 0 }), RangeError);
  assert.throws(() => buildPlaceSearchPath({ size: 101 }), RangeError);
});

test('Phase 2 capability flags default to enabled and gate attributeIds, amenityIds, priceLevels, and areaIds on the wire', () => {
  assert.deepEqual(DEFAULT_PLACE_FILTER_CAPABILITIES, {
    attributesEnabled: true,
    amenitiesEnabled: true,
    priceEnabled: true,
    areaEnabled: true,
  });
  const filter = {
    categoryId: 'cafe',
    attributeIds: ['quiet-space', 'quiet-space', 'drink-quality'],
    amenityIds: ['wifi', 'parking', 'wifi'],
  };
  assert.equal(
    buildPlaceSearchPath(filter),
    '/api/places?categoryId=cafe&attributeIds=quiet-space&attributeIds=drink-quality&amenityIds=wifi&amenityIds=parking&page=0&size=12',
  );
  assert.equal(
    buildPlaceSearchPath(filter, { attributesEnabled: false, amenitiesEnabled: false }),
    '/api/places?categoryId=cafe&page=0&size=12',
  );
  assert.ok(AMENITY_SEAM_OPTIONS.some(item => item.id === 'wifi'));
  assert.equal(attributeSeamOptionsForCategory('cafe', 'vi').length, 4);
  assert.equal(attributeSeamOptionsForCategory('all', 'en').length, 12);
});

test('validatePlaceSearchQuery enforces <= 200 Unicode code points and <= 10 unique words', () => {
  assert.equal(validatePlaceSearchQuery('   ', 'vi'), null);
  assert.equal(validatePlaceSearchQuery('1 2 3 4 5 6 7 8 9 10', 'vi'), null);
  assert.equal(validatePlaceSearchQuery('a a b b c c d d e e f g h i j', 'en'), null);
  assert.equal(validatePlaceSearchQuery('😀'.repeat(200), 'vi'), null);

  assert.ok(validatePlaceSearchQuery('1 2 3 4 5 6 7 8 9 10 11', 'vi'));
  assert.ok(validatePlaceSearchQuery('1 2 3 4 5 6 7 8 9 10 11', 'en'));
  assert.ok(validatePlaceSearchQuery('😀'.repeat(201), 'vi'));
  assert.ok(validatePlaceSearchQuery('x'.repeat(201), 'en'));

  assert.equal(hasActivePlaceFilters({}), false);
  assert.equal(hasActivePlaceFilters({ q: '', categoryId: 'all', minRating: null }), false);
  assert.equal(hasActivePlaceFilters({ q: 'cafe' }), true);
  assert.equal(hasActivePlaceFilters({ categoryId: 'cafe' }), true);
  assert.equal(hasActivePlaceFilters({ minRating: 4 }), true);
});

test('CANONICAL_AMENITY_OPTIONS exposes all 10 canonical amenities and parseAmenityList validates server payloads', () => {
  assert.deepEqual(
    CANONICAL_AMENITY_OPTIONS.map(a => a.id),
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
  assert.deepEqual(AMENITY_SEAM_OPTIONS, CANONICAL_AMENITY_OPTIONS);

  assert.deepEqual(
    parseAmenityList([
      { id: ' WiFi ', name: ' Wi-Fi miễn phí ' },
      { id: 'wifi', name: 'Duplicate WiFi' },
      { id: 'parking', name: 'Chỗ đỗ xe' },
    ]),
    [
      { id: 'wifi', name: 'Wi-Fi miễn phí' },
      { id: 'parking', name: 'Chỗ đỗ xe' },
    ],
  );

  for (const bad of [null, undefined, {}, [], 'wifi', [{ id: '', name: 'Wi-Fi' }], [{ id: 'wifi', name: '   ' }], [{ id: 'wifi' }]]) {
    assert.equal(parseAmenityList(bad), null);
  }
});

test('amenityDisplayName, attributeOptionsForCategory, pruning, toggleFilterId, and active filter whitespace guards work', () => {
  assert.equal(amenityDisplayName('fitting-room', 'Phòng thử đồ', 'en'), 'Fitting room');
  assert.equal(amenityDisplayName('fitting-room', 'Phòng thử đồ server', 'vi'), 'Phòng thử đồ server');
  assert.equal(amenityDisplayName('parking', undefined, 'vi'), 'Chỗ đỗ xe');
  assert.equal(amenityDisplayName('custom-amenity', undefined, 'en'), 'custom-amenity');

  assert.equal(attributeOptionsForCategory('cafe', 'vi').length, 4);
  const fashionEn = attributeOptionsForCategory('fashion-store', 'en');
  assert.equal(fashionEn.find(a => a.id === 'fitting-room')?.label, 'Fitting room experience');

  const allVi = attributeSeamOptionsForCategory('all', 'vi');
  const allEn = attributeSeamOptionsForCategory('all', 'en');
  assert.equal(allVi.length, 12);
  assert.equal(allVi.find(a => a.id === 'staff-attitude')?.label, 'Thái độ nhân viên (Ẩm thực)');
  assert.equal(allVi.find(a => a.id === 'fashion-staff-attitude')?.label, 'Thái độ nhân viên (Thời trang)');
  assert.equal(allEn.find(a => a.id === 'staff-attitude')?.label, 'Staff attitude (Food)');
  assert.equal(allEn.find(a => a.id === 'fashion-staff-attitude')?.label, 'Staff attitude (Fashion)');

  assert.deepEqual(pruneAttributeIdsForCategory(['drink-quality', 'food-quality'], 'all'), ['drink-quality', 'food-quality']);
  assert.deepEqual(pruneAttributeIdsForCategory(['drink-quality', 'food-quality'], 'unknown'), ['drink-quality', 'food-quality']);
  assert.deepEqual(pruneAttributeIdsForCategory(['drink-quality', 'food-quality', 'quiet-space'], 'cafe'), [
    'drink-quality',
    'quiet-space',
  ]);

  assert.deepEqual(toggleFilterId(['wifi'], 'parking'), ['wifi', 'parking']);
  assert.deepEqual(toggleFilterId(['wifi', 'parking'], 'wifi'), ['parking']);

  assert.equal(hasActivePlaceFilters({ attributeIds: ['drink-quality'] }), true);
  assert.equal(hasActivePlaceFilters({ amenityIds: ['wifi'] }), true);
  assert.equal(hasActivePlaceFilters({ attributeIds: ['   '], amenityIds: [''] }), false);
});

test('buildPlaceSearchPath normalizes amenityIds before dedup and gates max-20 check on capability flags', () => {
  const path = buildPlaceSearchPath(
    { amenityIds: ['WiFi', 'parking', 'wifi'] },
    { attributesEnabled: true, amenitiesEnabled: true },
  );
  assert.equal(path, '/api/places?amenityIds=wifi&amenityIds=parking&page=0&size=12');

  const twentyOneAttrs = Array.from({ length: 21 }, (_, i) => `attr-${i + 1}`);
  const twentyOneAmenities = Array.from({ length: 21 }, (_, i) => `amenity-${i + 1}`);
  assert.throws(
    () => buildPlaceSearchPath({ attributeIds: twentyOneAttrs }, { attributesEnabled: true, amenitiesEnabled: false }),
    RangeError,
  );
  assert.throws(
    () => buildPlaceSearchPath({ amenityIds: twentyOneAmenities }, { attributesEnabled: false, amenitiesEnabled: true }),
    RangeError,
  );
  assert.equal(
    buildPlaceSearchPath(
      { attributeIds: twentyOneAttrs, amenityIds: twentyOneAmenities },
      { attributesEnabled: false, amenitiesEnabled: false },
    ),
    '/api/places?page=0&size=12',
  );
});

test('SE214-77 canonical price/area catalogs, parseAreaList, localization, and buildPlaceSearchPath validation work', () => {
  assert.equal(CANONICAL_PRICE_OPTIONS.length, 4);
  assert.equal(CANONICAL_AREA_OPTIONS.length, 13);
  assert.equal(CANONICAL_AREA_OPTIONS[0].id, 'hcm-quan-1');
  assert.equal(CANONICAL_AREA_OPTIONS[12].id, 'dn-hai-chau');

  assert.deepEqual(
    parseAreaList([
      { id: ' HCM-Quan-1 ', name: ' Quận 1 ', city: ' TP.HCM ' },
      { id: 'hcm-quan-1', name: 'Duplicate', city: 'TP.HCM' },
      { id: 'dl-da-lat', name: 'TP. Đà Lạt', city: 'Lâm Đồng' },
    ]),
    [
      { id: 'hcm-quan-1', name: 'Quận 1', city: 'TP.HCM' },
      { id: 'dl-da-lat', name: 'TP. Đà Lạt', city: 'Lâm Đồng' },
    ],
  );
  for (const bad of [null, undefined, {}, [], 'hcm-quan-1', [{ id: '', name: 'Q1', city: 'HCM' }], [{ id: 'a', name: 'Q1', city: ' ' }]]) {
    assert.equal(parseAreaList(bad), null);
  }

  assert.equal(areaDisplayName({ id: 'hcm-quan-1', name: 'Quận 1', city: 'TP.HCM' }, 'vi'), 'Quận 1 · TP.HCM');
  assert.equal(areaDisplayName({ id: 'hcm-quan-1', name: 'Quận 1', city: 'TP.HCM' }, 'en'), 'District 1 · HCMC');
  assert.equal(priceLevelDisplayLabel('UPSCALE', 'en'), '$$$ · Upscale (150k–500k)');
  assert.equal(priceLevelDisplayLabel('BUDGET', 'vi'), '$ · Bình dân (< 50k)');

  assert.equal(hasActivePlaceFilters({ priceLevels: ['BUDGET'] }), true);
  assert.equal(hasActivePlaceFilters({ areaIds: ['hcm-quan-1'] }), true);
  assert.equal(hasActivePlaceFilters({ priceLevels: ['   '], areaIds: [''] }), false);

  assert.equal(
    buildPlaceSearchPath({
      priceLevels: ['budget', 'MODERATE', 'BUDGET'],
      areaIds: ['HCM-Quan-1', 'dl-da-lat', 'hcm-quan-1'],
    }),
    '/api/places?priceLevels=BUDGET&priceLevels=MODERATE&areaIds=hcm-quan-1&areaIds=dl-da-lat&page=0&size=12',
  );
  assert.equal(
    buildPlaceSearchPath(
      { priceLevels: ['BUDGET'], areaIds: ['hcm-quan-1'] },
      { attributesEnabled: true, amenitiesEnabled: true, priceEnabled: false, areaEnabled: false },
    ),
    '/api/places?page=0&size=12',
  );

  assert.throws(() => buildPlaceSearchPath({ priceLevels: ['CHEAP'] }), RangeError);
  assert.throws(() => buildPlaceSearchPath({ priceLevels: Array.from({ length: 21 }, () => 'BUDGET') }), RangeError);
  assert.throws(() => buildPlaceSearchPath({ areaIds: Array.from({ length: 21 }, (_, i) => `area-${i + 1}`) }), RangeError);
});
