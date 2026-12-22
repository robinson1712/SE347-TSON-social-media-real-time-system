import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';
import * as i18n from '../src/lib/i18n.ts';

const jsx = (type, props) => ({ type, props });
const flatten = tree => Array.isArray(tree) ? tree.flatMap(flatten) : tree && typeof tree === 'object' ? [tree, ...flatten(tree.props?.extra), ...flatten(tree.props?.children)] : [];

function loadSpatialMapRail({ posts = [], placesById = {}, people = [], friends = [], following = [], blocked = [], locale = 'vi' } = {}) {
  let geoCalled = 0;
  const social = {
    self: { id: 'u1', name: 'Nguyễn Minh Quân', avatar: 'share_avatar_circle.png' },
    feedPosts: posts,
    placesById,
    people,
    friends,
    following,
    blocked,
    locale,
    setLocale() {},
    toggleFollow: async () => {},
    setToast() {},
  };
  const exports = {};
  runInNewContext(
    ts.transpileModule(readFileSync(new URL('../src/components/spatial-map-rail.tsx', import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    }).outputText,
    {
      exports,
      navigator: {
        get geolocation() {
          geoCalled += 1;
          return {};
        },
      },
      require: name => {
        if (name === 'react') return { useState: v => [v, () => {}], useMemo: fn => fn(), useRef: v => ({ current: v }) };
        if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'fragment' };
        if (name === 'next/link') return { default: 'a' };
        if (name === './social-provider') return { useSocial: () => social };
        if (name === '@/lib/i18n') return i18n;
        if (name === '@/lib/adapters') return { assetUrl: v => v };
        if (name === '@/lib/social-relationship-contract') return { mapRelationshipError: () => 'err' };
        if (name === './ui/button') return { Button: 'button' };
        return new Proxy({}, { get: (_, key) => key });
      },
    },
  );
  const tree = exports.SpatialMapRail();
  return { exports, nodes: flatten(tree), getGeoCalled: () => geoCalled };
}

const review = (id, placeId, location, authorScore) => ({ id, placeId, location, authorScore, postType: 'REVIEW', author: 'A', text: 'Ok', theme: 'blue', time: 'now', likes: 1, comments: [] });
const byTestId = (nodes, id) => nodes.find(n => n.props?.['data-testid'] === id);

test('deriveSpatialSpots extracts real place-linked posts and hydrated places without fake landmarks or geolocation', () => {
  const { exports, getGeoCalled } = loadSpatialMapRail();
  const emptySpots = exports.deriveSpatialSpots([], 'vi');
  assert.equal(emptySpots.length, 0, 'never fabricates synthetic landmarks when no real backend places exist');
  assert.equal(getGeoCalled(), 0, 'never accesses navigator.geolocation');

  const posts = [
    { id: 'p1', placeId: 'place-cafe-1', location: 'Cà phê Góc Sân', authorScore: 5, postType: 'REVIEW', author: 'A', text: 'Ngon', theme: 'blue', time: 'now', likes: 2, comments: [] },
    { id: 'p2', placeId: 'place-cafe-1', location: 'Cà phê Góc Sân', authorScore: 4, postType: 'REVIEW', author: 'B', text: 'Ổn', theme: 'blue', time: 'now', likes: 1, comments: [] },
  ];
  const merged = exports.deriveSpatialSpots(posts, 'vi');
  assert.equal(merged.length, 1);
  assert.equal(merged[0].id, 'place-cafe-1');
  assert.equal(merged[0].name, 'Cà phê Góc Sân');
  assert.equal(merged[0].reviewCount, 2);
  assert.equal(merged[0].score, 4.5);
  assert.equal(merged[0].area, '', 'never fabricates an area the feed did not supply');
});

test('SpatialMapRail renders honest empty state without synthetic landmarks and links real backend places cleanly', () => {
  const emptyState = loadSpatialMapRail({
    people: [
      { id: 'u1', name: 'Nguyễn Minh Quân', avatar: 'a.png', bio: '', location: '' },
      { id: 'u2', name: 'Trần Nguyễn Phương Anh', avatar: 'b.png', bio: '', location: '' },
    ],
  });
  assert.equal(emptyState.getGeoCalled(), 0);
  assert.ok(emptyState.nodes.some(n => n.props?.['data-testid'] === 'rail-places-empty'), 'renders honest empty state when DB has no places');
  assert.ok(!emptyState.nodes.some(n => typeof n.props?.href === 'string' && n.props.href.startsWith('/places/saigon-')), 'never links synthetic landmark to 404 /places/saigon-*');
  const stackedSpans = emptyState.nodes.filter(n => typeof n.props?.className === 'string' && n.props.className.includes('name-line'));
  assert.equal(stackedSpans.length, 0, 'never splits Vietnamese person names into vertical name-line spans');
  const suggestionName = emptyState.nodes.find(n => n.props?.children === 'Trần Nguyễn Phương Anh');
  assert.ok(suggestionName, 'renders full multi-word Vietnamese name on a single element');

  const withRealPlace = loadSpatialMapRail({
    posts: [
      { id: 'p1', placeId: 'place-1', location: 'Cà phê Góc Sân', authorScore: 5, postType: 'REVIEW', author: 'A', text: 'Ngon', theme: 'blue', time: 'now', likes: 2, comments: [] },
    ],
  });
  assert.ok(withRealPlace.nodes.some(n => n.props?.href === '/places/place-1'), 'links real feed place to /places/place-1');
});

test('#267: rail has no embedded map or action box and orders categories, assistant, places, people', () => {
  const source = readFileSync(new URL('../src/components/spatial-map-rail.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /mini-spots-map|leaflet/i);

  for (const [locale, seeAll] of [['vi', 'Xem tất cả'], ['en', 'See all']]) {
    const { nodes } = loadSpatialMapRail({
      posts: [review('p1', 'place-1', 'Cà phê Góc Sân', 5)],
      people: Array.from({ length: 8 }, (_, i) => ({ id: `s${i}`, name: `Người ${i}`, avatar: '' })),
      locale,
    });
    for (const removed of ['spatial-directions-link', 'spatial-write-review-btn', 'spatial-pin-place-1']) {
      assert.equal(byTestId(nodes, removed), undefined, `${removed} removed`);
    }
    const explore = byTestId(nodes, 'spatial-explore-places-link');
    assert.equal(explore.props.href, '/places');
    assert.equal(explore.props.children, seeAll);
    assert.equal(byTestId(nodes, 'rail-assistant-link').props.href, '/assistant');
    assert.equal(byTestId(nodes, 'rail-place-place-1').props.href, '/places/place-1');
    const hrefs = nodes.map(n => n.props?.href).filter(Boolean);
    const order = ['/places?category=cafe', '/assistant', '/places/place-1', '/friends/suggestions'].map(href => hrefs.indexOf(href));
    assert.ok(order.every((at, i) => at >= 0 && (i === 0 || at > order[i - 1])), `section order ${order}`);
    assert.equal(nodes.filter(n => n.props?.['data-user']).length, 5, 'caps people suggestions at 5');
  }
});

test('#267: featured places cap at 4, rank by score, show area, and skip closed or retired records', () => {
  const place = (name, rating, extra = {}) => ({ name, rating, businessStatus: 'ACTIVE', recordStatus: 'ACTIVE', location: { address: '1 Nguyễn Huệ' }, ...extra });
  const placesById = {
    low: place('Low', 3.1),
    unrated: place('Unrated', null),
    top: place('Top', 4.94, { area: { id: 'quan-1', name: 'Quận 1' } }),
    mid: place('Mid', 4),
    resting: place('Resting', 4.5, { businessStatus: 'TEMPORARILY_CLOSED' }),
    closed: place('Closed', 5, { businessStatus: 'PERMANENTLY_CLOSED' }),
    moved: place('Moved', 5, { businessStatus: 'RELOCATED' }),
    merged: place('Merged', 5, { recordStatus: 'MERGED' }),
  };
  const { exports } = loadSpatialMapRail();
  // Closed place is also linked from a post: it must stay excluded through that path too.
  const spots = exports.deriveSpatialSpots([review('p1', 'closed', 'Closed', 5)], 'vi', placesById);
  assert.deepEqual(Array.from(spots, s => s.id), ['top', 'resting', 'mid', 'low']);
  assert.equal(spots[0].area, 'Quận 1');
  assert.equal(spots[0].score, 4.9);
  assert.equal(spots[1].area, '1 Nguyễn Huệ', 'falls back to the address when the place has no area');
  const unnamed = exports.deriveSpatialSpots([review('p2', 'place-x', '', undefined)], 'en');
  assert.equal(unnamed[0].name, 'Pinned place', 'never shows a raw place ID');
  assert.equal(unnamed[0].score, null);
});

test('C-09: SpatialMapRail prefers authoritative place.rating over feed post average and excludes friends/following from suggestions', () => {
  const rail = loadSpatialMapRail({
    posts: [
      { id: 'p1', placeId: 'pl-auth', location: 'Auth Cafe', authorScore: 2, postType: 'REVIEW', author: 'A', text: 'Ok', theme: 'blue', time: 'now', likes: 1, comments: [] },
    ],
    placesById: {
      'pl-auth': {
        id: 'pl-auth',
        name: 'Auth Cafe',
        primaryCategoryId: 'cafe',
        secondaryCategoryIds: [],
        businessStatus: 'ACTIVE',
        recordStatus: 'ACTIVE',
        rating: 4.7,
        location: { address: '1 Nguyễn Huệ', latitude: 10.77, longitude: 106.7 },
      },
    },
    people: [
      { id: 'u1', name: 'Self', avatar: '', bio: '', location: '' },
      { id: 'u-friend', name: 'Already Friend', avatar: '', bio: '', location: '' },
      { id: 'u-followed', name: 'Already Followed', avatar: '', bio: '', location: '' },
      { id: 'u-stranger', name: 'Fresh Stranger', avatar: '', bio: '', location: '' },
    ],
    friends: ['u-friend'],
    following: ['u-followed'],
  });

  const spots = rail.exports.deriveSpatialSpots(
    [{ id: 'p1', placeId: 'pl-auth', location: 'Auth Cafe', authorScore: 2, postType: 'REVIEW', author: 'A', text: 'Ok', theme: 'blue', time: 'now', likes: 1, comments: [] }],
    'vi',
    {
      'pl-auth': {
        id: 'pl-auth',
        name: 'Auth Cafe',
        primaryCategoryId: 'cafe',
        secondaryCategoryIds: [],
        businessStatus: 'ACTIVE',
        recordStatus: 'ACTIVE',
        rating: 4.7,
        location: { address: '1 Nguyễn Huệ', latitude: 10.77, longitude: 106.7 },
      },
    },
  );
  assert.equal(spots[0]?.score, 4.7, 'authoritative PlaceDetail.rating wins over single-post authorScore');
  const treeJson = JSON.stringify(rail.nodes);
  assert.equal(treeJson.includes('Already Friend'), false, 'friends excluded from suggestions');
  assert.equal(treeJson.includes('Already Followed'), false, 'already-followed excluded from suggestions');
  assert.equal(treeJson.includes('Fresh Stranger'), true, 'unconnected user appears in suggestions');
});
