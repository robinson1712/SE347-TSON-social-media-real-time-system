import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toFeedPage } from '../src/lib/adapters.ts';

const post = id => ({ id, authorId: 'author' });

test('hasNext from the backend decides paging, not the item count', () => {
  const emptyAfterFiltering = toFeedPage({ items: [], page: 1, size: 20, hasNext: true, nextPage: 2 }, 20);
  assert.deepEqual(emptyAfterFiltering, { items: [], hasNext: true });

  const shortButMore = toFeedPage({ items: [post('a')], page: 0, size: 20, hasNext: true, nextPage: 1 }, 20);
  assert.equal(shortButMore.hasNext, true);

  const lastPage = toFeedPage({ items: Array.from({ length: 20 }, (_, i) => post(`p${i}`)), page: 3, size: 20, hasNext: false, nextPage: null }, 20);
  assert.equal(lastPage.hasNext, false);
  assert.equal(lastPage.items.length, 20);
});

test('legacy array responses keep the full-page heuristic', () => {
  assert.equal(toFeedPage(Array.from({ length: 20 }, (_, i) => post(`p${i}`)), 20).hasNext, true);
  assert.equal(toFeedPage([post('a')], 20).hasNext, false);
});

test('missing or malformed responses end the feed safely', () => {
  assert.deepEqual(toFeedPage(null, 20), { items: [], hasNext: false });
  assert.deepEqual(toFeedPage(undefined, 20), { items: [], hasNext: false });
  assert.deepEqual(toFeedPage({ hasNext: true }, 20), { items: [], hasNext: false });
});
