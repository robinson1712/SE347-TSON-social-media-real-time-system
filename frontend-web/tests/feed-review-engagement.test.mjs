import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import Module, { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';
import { toPost } from '../src/lib/adapters.ts';
import { ApiError } from '../src/lib/api-client.ts';
import { regionStatus } from '../src/lib/load-state.ts';
import { parseReviewRatingSummary, reviewRatingErrorMessage } from '../src/lib/place-post.ts';
import { isSafePlaceCoverImageUrl, resolveVisiblePlaceCoverImageUrl } from '../src/lib/place-search.ts';

const sourceRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../src');
const require = createRequire(import.meta.url);
const modules = new Map();

function loadSource(path) {
  if (path === resolve(sourceRoot, 'components/social-provider.tsx')) {
    return {
      useSocial: () => ({
        people: [],
        self: { id: 'viewer', name: 'Viewer' },
        saved: [],
        friends: [],
        placesById: {
          'place-1': {
            id: 'place-1',
            name: 'Cà Phê Nắng',
            coverImageUrl: 'https://cdn.example/cafe-cover.jpg',
            rating: 4.5,
            reviewCount: 12,
            location: { address: '12 Nguyễn Huệ, Q1' },
          },
        },
      }),
    };
  }
  if (modules.has(path)) return modules.get(path).exports;
  const mod = new Module(path);
  mod.filename = path;
  modules.set(path, mod);
  mod.require = specifier => {
    if (specifier.startsWith('@/') || specifier.startsWith('.')) {
      const base = specifier.startsWith('@/') ? resolve(sourceRoot, specifier.slice(2)) : resolve(dirname(path), specifier);
      const target = [base, `${base}.ts`, `${base}.tsx`].find(candidate => existsSync(candidate));
      if (target) return loadSource(target);
    }
    return require(specifier);
  };
  const { outputText } = ts.transpileModule(readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    fileName: path,
  });
  mod._compile(outputText, path);
  return mod.exports;
}

const { computeReactionSummary } = loadSource(resolve(sourceRoot, 'components/post-card-engagement.tsx'));
const { PostCard } = loadSource(resolve(sourceRoot, 'components/post-card.tsx'));

test('regionStatus distinguishes missing/loading, error, ready, and legacy undefined states', () => {
  assert.equal(regionStatus(undefined, 'feed'), 'ready');
  assert.equal(regionStatus({}, 'feed'), 'loading');
  assert.equal(regionStatus({ feed: { loaded: false, failed: false, retrying: false } }, 'feed'), 'loading');
  assert.equal(regionStatus({ feed: { loaded: false, failed: true, retrying: false } }, 'feed'), 'error');
  assert.equal(regionStatus({ feed: { loaded: true, failed: true, retrying: true } }, 'feed'), 'error');
  assert.equal(regionStatus({ feed: { loaded: true, failed: false, retrying: false } }, 'feed'), 'ready');
});

test('coverImageUrl validation accepts safe HTTP(S)/relative paths and rejects unsafe schemes', () => {
  assert.equal(isSafePlaceCoverImageUrl('https://cdn.example/place.jpg'), true);
  assert.equal(isSafePlaceCoverImageUrl('/api/media/abc/content/cover.png'), true);
  assert.equal(isSafePlaceCoverImageUrl('javascript:alert(1)'), false);
  assert.equal(isSafePlaceCoverImageUrl('data:image/svg+xml;base64,abc'), false);
  assert.equal(isSafePlaceCoverImageUrl('//evil.example/a.jpg'), false);
  assert.equal(resolveVisiblePlaceCoverImageUrl('  https://cdn.example/place.jpg  ', false), 'https://cdn.example/place.jpg');
  assert.equal(resolveVisiblePlaceCoverImageUrl('/api/media/abc/content/cover.png', false), null);
  assert.equal(resolveVisiblePlaceCoverImageUrl('/api/media/abc/content/cover.png', true), '/api/media/abc/content/cover.png');
});

test('parseReviewRatingSummary and reviewRatingErrorMessage handle summary fields and rate-limit/errors', () => {
  const parsed = parseReviewRatingSummary({
    reviewId: 'r-1',
    authorScore: 5,
    communityCount: 8,
    communityAverage: 4.25,
    reviewScore: 4.5,
    myScore: 5,
  });
  assert.deepEqual(parsed, {
    reviewId: 'r-1',
    authorScore: 5,
    communityCount: 8,
    communityAverage: 4.25,
    reviewScore: 4.5,
    myScore: 5,
  });
  assert.equal(parseReviewRatingSummary(null), null);
  assert.match(reviewRatingErrorMessage(new ApiError('Too many requests', 429)), /hơi nhanh|quá nhanh/i);
  assert.match(reviewRatingErrorMessage(new ApiError('Forbidden', 403)), /không có quyền/i);
  assert.match(reviewRatingErrorMessage(new ApiError('Offline', 0, 'NETWORK_OFFLINE')), /kết nối mạng/i);
});

test('computeReactionSummary merges backend counts and adjusts optimistically for viewer reaction', () => {
  const state = {
    postId: 'p-1',
    counts: { LOVE: 3, LIKE: 2 },
    total: 5,
    base: 'LIKE',
    baseLikes: 5,
  };
  const unchanged = computeReactionSummary(state, 'p-1', 'LIKE');
  assert.equal(unchanged.total, 5);
  assert.deepEqual(unchanged.top, ['LOVE', 'LIKE']);

  const switched = computeReactionSummary(state, 'p-1', 'HAHA');
  assert.equal(switched.total, 5);
  assert.deepEqual(switched.top, ['LOVE', 'LIKE', 'HAHA']);

  const removed = computeReactionSummary(state, 'p-1', undefined);
  assert.equal(removed.total, 4);
  assert.equal(computeReactionSummary(state, 'other-post', 'LIKE'), null);
});

test('PostCard renders social feedReason badges and place cover on REVIEW cards', () => {
  for (const [reason, expected] of [
    ['FRIEND_RATED', /Bạn bè đánh giá 5★/],
    ['FRIEND_LIKED', /Bạn bè đã thích/],
    ['DISCOVER', /Từ cộng đồng/],
  ]) {
    const post = toPost(
      {
        id: `p-${reason}`,
        authorId: 'friend-1',
        postType: 'REVIEW',
        placeId: 'place-1',
        content: 'Cà phê rất ngon',
        authorScore: 5,
        feedReason: reason,
        mediaUrls: [],
      },
      [{ id: 'friend-1', name: 'Lan' }],
      'viewer',
    );
    const html = renderToStaticMarkup(React.createElement(PostCard, { post, inFeed: true }));
    assert.match(html, /data-testid="feed-reason"/);
    assert.match(html, expected);
    assert.doesNotMatch(html, /\/assistant/i);
    assert.match(html, /https:\/\/cdn\.example\/cafe-cover\.jpg/);
  }
});
