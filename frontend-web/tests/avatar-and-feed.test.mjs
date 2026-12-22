import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';
import {
  extractMonogramInitials,
  isPlaceholderAvatar,
  monogramAvatarDataUrl,
  resolveAvatarSrc,
} from '../src/lib/avatar.ts';
import * as i18n from '../src/lib/i18n.ts';

function loadFeedHelpers() {
  const exports = {};
  const jsx = (type, props) => ({ type, props });
  runInNewContext(
    ts.transpileModule(readFileSync(new URL('../src/components/feed.tsx', import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    }).outputText,
    {
      exports,
      require: name => {
        if (name === 'react') return { useEffect() {}, useRef: v => ({ current: v }), useState: v => [v, () => {}] };
        if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'fragment' };
        if (name === '@/lib/i18n') return i18n;
        return new Proxy({}, { get: (_, key) => key });
      },
    },
  );
  return exports;
}

test('avatar helpers produce deterministic SVG monogram data URLs and detect placeholders', () => {
  assert.equal(extractMonogramInitials('Nguyễn Minh Quân'), 'NQ');
  assert.equal(extractMonogramInitials('   '), 'VS');
  assert.equal(isPlaceholderAvatar(''), true);
  assert.equal(isPlaceholderAvatar('share_avatar_circle.png'), true);
  assert.equal(isPlaceholderAvatar('http://fixture/media/a.png'), true);
  assert.equal(isPlaceholderAvatar('/api/media/1/content/avatar.png'), false);

  const first = monogramAvatarDataUrl('Nguyễn Minh Quân');
  const second = monogramAvatarDataUrl('Nguyễn Minh Quân');
  assert.equal(first, second, 'deterministic for same display name');
  assert.match(first, /^data:image\/svg\+xml;utf8,/);
  assert.match(resolveAvatarSrc('share_avatar_circle.png', 'An Bình'), /^data:image\/svg\+xml;utf8,/);
});

test('Feed matchesCategory prioritizes hydrated placesById and avoids Vietnamese substring false positives', () => {
  const { matchesCategory, computeBentoSpans } = loadFeedHelpers();

  const chaoPost = {
    id: 'p-chao',
    placeId: 'place-chao',
    author: 'An',
    text: 'Quán cháo sườn nóng hổi và bánh quẩy giòn',
    theme: 'blue',
    time: 'now',
    likes: 3,
    comments: [],
  };
  assert.equal(matchesCategory(chaoPost, 'fashion-store', {}), false, '"cháo" must not match fashion-store');
  assert.equal(matchesCategory(chaoPost, 'restaurant-food', {}), true, '"cháo" matches restaurant-food');

  const realPlacePost = {
    id: 'p-real',
    placeId: 'place-42',
    author: 'Bình',
    text: 'Hôm nay ghé chơi cuối tuần rất vui',
    theme: 'blue',
    time: 'now',
    likes: 1,
    comments: [],
  };
  const placesById = { 'place-42': { primaryCategoryId: 'fashion-store' } };
  assert.equal(matchesCategory(realPlacePost, 'fashion-store', placesById), true, 'matches via placesById.primaryCategoryId');
  assert.equal(matchesCategory(realPlacePost, 'cafe', placesById), false);

  const spans = computeBentoSpans([
    { id: '1', author: 'A', text: 'Short', theme: 'blue', time: 'now', likes: 0, comments: [], postType: 'SHARE' },
    { id: '2', author: 'B', text: 'Slightly longer text', theme: 'blue', time: 'now', likes: 0, comments: [], postType: 'SHARE' },
  ]);
  assert.equal(spans.length, 2);
  assert.ok(spans[0].includes('xl:col-span-6') && spans[1].includes('xl:col-span-6'), 'pairs two non-featured posts across 12 cols');
});
