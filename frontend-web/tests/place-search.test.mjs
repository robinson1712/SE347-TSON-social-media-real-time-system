import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  businessStatusLabel, cleanKeyword, emptyResultMessage, parsePage, placeSearchApiPath, placeSearchHref, uniquePlaces,
} from '../src/lib/place-search.ts';

test('keyword is trimmed, inner spaces collapsed and capped at 200 characters', () => {
  assert.equal(cleanKeyword('  Cà   phê  Sóc  '), 'Cà phê Sóc');
  assert.equal(cleanKeyword(null), '');
  assert.equal(cleanKeyword('   '), '');
  assert.equal([...cleanKeyword('ồ'.repeat(250))].length, 200);
});

test('API path sends q only when present and always pages explicitly', () => {
  assert.equal(placeSearchApiPath('Lê Lợi', 2), '/api/places?page=2&size=10&q=L%C3%AA+L%E1%BB%A3i');
  assert.equal(placeSearchApiPath('', 0), '/api/places?page=0&size=10');
  assert.equal(placeSearchApiPath('100%&x', 0), '/api/places?page=0&size=10&q=100%25%26x');
});

test('page URL is shareable and omits defaults', () => {
  assert.equal(placeSearchHref(''), '/places');
  assert.equal(placeSearchHref('Sóc'), '/places?q=S%C3%B3c');
  assert.equal(placeSearchHref('Sóc', 3), '/places?q=S%C3%B3c&page=3');
});

test('page parameter falls back to the first page for invalid values', () => {
  assert.equal(parsePage('2'), 2);
  for (const value of [undefined, null, '', '-1', '1.5', 'abc']) assert.equal(parsePage(value), 0);
});

test('results keep backend order and drop repeated IDs', () => {
  const items = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'a', name: 'A again' }];
  assert.deepEqual(uniquePlaces(items).map(item => item.id), ['a', 'b']);
});

test('closed branches are labelled and empty states are explicit', () => {
  assert.equal(businessStatusLabel('ACTIVE'), null);
  assert.equal(businessStatusLabel('TEMPORARILY_CLOSED'), 'Tạm đóng cửa');
  assert.equal(businessStatusLabel('PERMANENTLY_CLOSED'), 'Đã đóng cửa vĩnh viễn');
  assert.match(emptyResultMessage('yên tĩnh'), /yên tĩnh/);
  assert.equal(emptyResultMessage(''), 'Chưa có địa điểm nào.');
});

test('PB-26 filters are sent to the API combined and kept in the shareable URL', async () => {
  const { placeSearchApiPath: apiPath, placeSearchHref: href } = await import('../src/lib/place-search.ts');
  const filters = { categoryId: 'cafe', minRating: 4, amenityIds: ['parking', 'wifi'], attributeIds: ['study-work-friendly'] };
  assert.equal(apiPath('', 0, filters),
    '/api/places?page=0&size=10&categoryId=cafe&minRating=4&amenityIds=parking&amenityIds=wifi&attributeIds=study-work-friendly');
  assert.equal(href('Sóc', 2, filters),
    '/places?q=S%C3%B3c&categoryId=cafe&minRating=4&amenityIds=parking&amenityIds=wifi&attributeIds=study-work-friendly&page=2');
  // Attributes without a category are never sent.
  assert.equal(apiPath('', 0, { ...filters, categoryId: '' }), '/api/places?page=0&size=10&minRating=4&amenityIds=parking&amenityIds=wifi');
});

test('PB-26 URL filters are parsed defensively and unknown parameters are ignored', async () => {
  const { parseFilters, hasActiveFilters, EMPTY_PLACE_FILTERS } = await import('../src/lib/place-search.ts');
  assert.deepEqual(parseFilters({}), {
    categoryId: '', minRating: null, amenityIds: [], attributeIds: [], minPriceLevel: null, maxPriceLevel: null, areaId: '',
  });
  assert.equal(hasActiveFilters(EMPTY_PLACE_FILTERS), false);
  assert.deepEqual(parseFilters({ categoryId: 'cafe', minRating: '4.5', amenityIds: ['wifi,parking', 'wifi', 'bad id'],
    attributeIds: 'quiet-space', priceLevel: '2', area: 'q1' }),
  { categoryId: 'cafe', minRating: 4.5, amenityIds: ['parking', 'wifi'], attributeIds: ['quiet-space'],
    minPriceLevel: null, maxPriceLevel: null, areaId: '' });
  for (const minRating of ['0', '6', 'abc', '', 'NaN']) assert.equal(parseFilters({ minRating }).minRating, null);
  assert.deepEqual(parseFilters({ attributeIds: 'quiet-space' }).attributeIds, []);
});

test('PB-26 changing category drops foreign attributes and toggling keeps the other choices', async () => {
  const { withCategory, toggleId } = await import('../src/lib/place-search.ts');
  const filters = { categoryId: 'cafe', minRating: 4, amenityIds: ['wifi'], attributeIds: ['quiet-space', 'staff-attitude'] };
  assert.deepEqual(withCategory(filters, 'fashion-store', ['staff-attitude', 'style-variety']),
    { categoryId: 'fashion-store', minRating: 4, amenityIds: ['wifi'], attributeIds: ['staff-attitude'] });
  assert.deepEqual(withCategory(filters, '').attributeIds, []);
  assert.deepEqual(toggleId(['wifi'], 'parking'), ['parking', 'wifi']);
  assert.deepEqual(toggleId(['parking', 'wifi'], 'wifi'), ['parking']);
});

test('PB-67 price band and area are sent, kept in the shareable URL and parsed back', async () => {
  const { placeSearchApiPath: apiPath, placeSearchHref: href, parseFilters, hasActiveFilters, EMPTY_PLACE_FILTERS } =
    await import('../src/lib/place-search.ts');
  const filters = { ...EMPTY_PLACE_FILTERS, minPriceLevel: 2, maxPriceLevel: 3, areaId: 'district-1' };
  assert.equal(apiPath('', 0, filters), '/api/places?page=0&size=10&minPriceLevel=2&maxPriceLevel=3&areaId=district-1');
  assert.equal(href('', 0, filters), '/places?minPriceLevel=2&maxPriceLevel=3&areaId=district-1');
  assert.equal(hasActiveFilters(filters), true);
  assert.equal(hasActiveFilters({ ...EMPTY_PLACE_FILTERS, areaId: 'district-1' }), true);
  const search = new URL(href('', 0, filters), 'http://localhost').searchParams;
  assert.deepEqual(parseFilters({ minPriceLevel: search.get('minPriceLevel'), maxPriceLevel: search.getAll('maxPriceLevel'),
    areaId: search.get('areaId') }), { ...EMPTY_PLACE_FILTERS, minPriceLevel: 2, maxPriceLevel: 3, areaId: 'district-1' });
});

test('PB-67 price levels outside 1-4, inverted bands and unsafe area IDs are never sent', async () => {
  const { parseFilters } = await import('../src/lib/place-search.ts');
  for (const value of ['0', '5', '2.5', 'abc', '', '-1']) {
    assert.equal(parseFilters({ minPriceLevel: value }).minPriceLevel, null);
  }
  const inverted = parseFilters({ minPriceLevel: '4', maxPriceLevel: '2' });
  assert.equal(inverted.minPriceLevel, null);
  assert.equal(inverted.maxPriceLevel, null);
  assert.equal(parseFilters({ areaId: 'bad area!' }).areaId, '');
  assert.equal(parseFilters({ areaId: ['district-1', 'district-3'] }).areaId, 'district-1');
});

test('PB-26 empty state explains that the filters exclude everything', async () => {
  const { emptyResultMessage: message } = await import('../src/lib/place-search.ts');
  assert.match(message('', true), /bộ lọc/);
});
