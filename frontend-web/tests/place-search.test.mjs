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
