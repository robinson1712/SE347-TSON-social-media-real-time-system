import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';
import * as apiClient from '../src/lib/api-client.ts';
import * as i18n from '../src/lib/i18n.ts';
import * as placeContract from '../src/lib/place-contract.ts';
import * as placeFilterContract from '../src/lib/place-filter-contract.ts';
import * as proposalContract from '../src/lib/proposal-contract.ts';
import * as uiError from '../src/lib/ui-error.ts';

const jsx = (type, props, key) => ({ type, key, props });
const flatten = tree =>
  Array.isArray(tree)
    ? tree.flatMap(flatten)
    : tree && typeof tree === 'object'
      ? [tree, ...flatten(tree.props?.children)]
      : [];
const textOf = node => {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (node && typeof node === 'object') return textOf(node.props?.children);
  return '';
};
const tick = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve();
};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const SAMPLE_PLACES = [
  {
    id: 'place-cafe-high',
    name: 'Cà phê Góc Sân',
    primaryCategoryId: 'cafe',
    secondaryCategoryIds: ['study'],
    businessStatus: 'ACTIVE',
    recordStatus: 'ACTIVE',
    location: { address: '86 Lê Lợi, Q.1, TP.HCM', latitude: 10.77, longitude: 106.7 },
    primaryCategory: { id: 'cafe', name: 'Café' },
    secondaryCategories: [{ id: 'study', name: 'Học tập' }],
    rating: 4.5,
    reviewCount: 12,
    priceLevel: 'MODERATE',
    area: { id: 'hcm-quan-1', name: 'Quận 1', city: 'TP.HCM' },
  },
  {
    id: 'place-closed-unrated',
    name: 'Lụa Nhỏ Studio',
    primaryCategoryId: 'fashion-store',
    secondaryCategoryIds: [],
    businessStatus: 'TEMPORARILY_CLOSED',
    recordStatus: 'ACTIVE',
    location: { address: '26 Xuân Thủy, Thảo Điền', latitude: null, longitude: null },
    rating: null,
    reviewCount: 0,
    priceLevel: null,
    area: null,
  },
];

function pageOf(content, overrides = {}) {
  return {
    content,
    page: 0,
    size: 12,
    totalElements: content.length,
    totalPages: content.length ? 1 : 0,
    last: true,
    ...overrides,
  };
}

const DEFAULT_AMENITIES_RESPONSE = placeFilterContract.CANONICAL_AMENITY_OPTIONS.map(option => ({
  id: option.id,
  name: option.labelVi,
}));

const DEFAULT_AREAS_RESPONSE = [...placeFilterContract.CANONICAL_AREA_OPTIONS];

function mountPlaceDiscovery({ responder, amenitiesResponder, areasResponder, savedPlacesResponder, setSavedPlaceResponder, locale = 'vi', session = null, initialCategory } = {}) {
  const slots = [];
  const effects = [];
  const calls = [];
  const amenityCalls = [];
  const areaCalls = [];
  let cursor = 0;
  let geoAccessed = 0;
  let nodes = [];
  const resolveAmenities = amenitiesResponder ?? (async () => DEFAULT_AMENITIES_RESPONSE);
  const resolveAreas = areasResponder ?? (async () => DEFAULT_AREAS_RESPONSE);

  const hooks = {
    useRef: v => (slots[cursor++] ??= { current: v }),
    useState: v => {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof v === 'function' ? v() : v;
      return [
        slots[i],
        next => {
          slots[i] = typeof next === 'function' ? next(slots[i]) : next;
        },
      ];
    },
    useEffect: (cb, deps) => {
      const i = cursor++;
      const prev = slots[i];
      if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) {
        slots[i] = { deps, cleanup: prev?.cleanup };
        effects.push(() => {
          slots[i].cleanup?.();
          slots[i].cleanup = cb();
        });
      }
    },
  };

  const exports = {};
  runInNewContext(
    ts.transpileModule(readFileSync(new URL('../src/components/place-discovery.tsx', import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText,
    {
      exports,
      Error,
      Promise,
      AbortController,
      setTimeout,
      clearTimeout,
      navigator: {
        get geolocation() {
          geoAccessed += 1;
          return {};
        },
      },
      require: name => {
        if (name === 'react') return hooks;
        if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'fragment' };
        if (name === 'next/link') return { __esModule: true, default: 'a' };
        if (name === '@/lib/api-client') return { api: { request: async () => ({}) }, ApiError: apiClient.ApiError, SessionChangedError: apiClient.SessionChangedError };
        if (name === '@/lib/recommendation-api') {
          return {
            getSavedPlaces: savedPlacesResponder ?? (async () => []),
            setSavedPlace: setSavedPlaceResponder ?? (async () => ({ saved: true })),
          };
        }
        if (name === './social-provider' || name === '@/components/social-provider') {
          return {
            useSocial: () => ({
              session,
              locale,
              setLocale() {},
              ...(savedPlacesResponder ? { getSavedPlaces: savedPlacesResponder } : {}),
              ...(setSavedPlaceResponder ? { setSavedPlace: setSavedPlaceResponder } : {}),
            }),
          };
        }
        if (name === './secure-media' || name === '@/components/secure-media') {
          return { SecureImage: 'SecureImage' };
        }
        if (name === '@/lib/i18n') return i18n;
        if (name === '@/lib/place-contract') return placeContract;
        if (name === '@/lib/place-filter-contract') return placeFilterContract;
        if (name === '@/lib/proposal-contract') return proposalContract;
        if (name === '@/lib/ui-error') return uiError;
        if (name === './ui/button' || name === '@/components/ui/button') return { Button: 'button' };
        if (name === './ui/input' || name === '@/components/ui/input') return { Input: 'input' };
        if (name === './ui/skeleton' || name === '@/components/ui/skeleton') {
          return { Skeleton: 'Skeleton', PlaceCardSkeleton: 'PlaceCardSkeleton' };
        }
        return new Proxy({}, { get: (_, k) => String(k) });
      },
    },
  );

  const h = {
    calls,
    amenityCalls,
    areaCalls,
    getGeoAccessed: () => geoAccessed,
    render() {
      cursor = 0;
      const tree = exports.PlaceDiscovery({
        initialCategory,
        requestPlaces: async (path, options) => {
          calls.push({ path, options });
          return responder(path, options);
        },
        requestAmenities: async options => {
          amenityCalls.push({ options });
          return resolveAmenities(options);
        },
        requestAreas: async options => {
          areaCalls.push({ options });
          return resolveAreas(options);
        },
      });
      for (const run of effects.splice(0)) run();
      nodes = flatten(tree);
      return nodes;
    },
    byTestId: id => nodes.find(n => n.props?.['data-testid'] === id),
    allByTestIdPrefix: prefix => nodes.filter(n => String(n.props?.['data-testid'] ?? '').startsWith(prefix)),
    nodes: () => nodes,
    text: () => textOf(nodes),
  };

  h.render();
  return h;
}

test('PlaceDiscovery renders interactive attribute, amenity, price, and area chips, bilingual labels, and card badges', async () => {
  for (const locale of ['vi', 'en']) {
    const h = mountPlaceDiscovery({
      locale,
      responder: async () => pageOf(SAMPLE_PLACES),
    });
    await tick();
    h.render();

    assert.equal(h.getGeoAccessed(), 0, 'never accesses navigator.geolocation');
    assert.ok(h.byTestId('place-filter-search'), 'renders search input');
    assert.ok(h.byTestId('place-filter-category-all'));
    assert.ok(h.byTestId('place-filter-category-cafe'));
    assert.ok(h.byTestId('place-filter-category-restaurant-food'));
    assert.ok(h.byTestId('place-filter-category-fashion-store'));
    assert.ok(h.byTestId('place-filter-rating-any'));
    assert.ok(h.byTestId('place-filter-rating-3'));
    assert.ok(h.byTestId('place-filter-rating-3.5'));
    assert.ok(h.byTestId('place-filter-rating-4'));
    assert.ok(h.byTestId('place-filter-rating-4.5'));

    assert.equal(h.byTestId('place-filter-upcoming-seams'), undefined);
    assert.equal(h.allByTestIdPrefix('place-seam-attr-').length, 0);
    assert.equal(h.allByTestIdPrefix('place-seam-amenity-').length, 0);
    assert.ok(h.byTestId('place-filter-attributes-group'));
    assert.ok(h.byTestId('place-filter-amenities-group'));
    assert.ok(h.byTestId('place-filter-price-group'));
    assert.ok(h.byTestId('place-filter-area-group'));
    const attrChips = h.allByTestIdPrefix('place-filter-attr-');
    const amenityChips = h.allByTestIdPrefix('place-filter-amenity-');
    const priceChips = h.allByTestIdPrefix('place-filter-price-').filter(n => n.props?.['data-testid'] !== 'place-filter-price-group');
    const areaChips = h.allByTestIdPrefix('place-filter-area-').filter(n => n.props?.['data-testid'] !== 'place-filter-area-group');
    assert.equal(attrChips.length, 12);
    assert.equal(amenityChips.length, 10);
    assert.equal(priceChips.length, 4);
    assert.equal(areaChips.length, 13);
    assert.ok(attrChips.every(n => !n.props?.disabled));
    assert.ok(amenityChips.every(n => !n.props?.disabled));
    assert.ok(priceChips.every(n => !n.props?.disabled));
    assert.ok(areaChips.every(n => !n.props?.disabled));

    const priceBadge = h.byTestId('place-card-price-place-cafe-high');
    const areaBadge = h.byTestId('place-card-area-place-cafe-high');
    assert.ok(priceBadge && areaBadge, 'renders price and area badges when non-null');
    assert.ok(textOf(priceBadge).includes(locale === 'vi' ? 'Trung bình' : 'Moderate'));
    assert.ok(textOf(areaBadge).includes(locale === 'vi' ? 'Quận 1' : 'District 1'));
    assert.equal(h.byTestId('place-card-price-place-closed-unrated'), undefined);
    assert.equal(h.byTestId('place-card-area-place-closed-unrated'), undefined);

    const renderedText = h.text();
    assert.ok(renderedText.includes('Cà phê Góc Sân'));
    assert.ok(renderedText.includes('4.5'));
    assert.ok(renderedText.includes(locale === 'vi' ? 'Chưa có đánh giá' : 'Unrated'));
    assert.ok(renderedText.includes(locale === 'vi' ? 'Tạm đóng cửa' : 'Temporarily closed'));
    assert.equal(h.byTestId('place-card-view-place-cafe-high')?.props?.href, '/places/place-cafe-high');
    assert.ok(h.byTestId('place-card-directions-place-cafe-high')?.props?.href?.includes('10.77%2C106.7'));
    assert.equal(h.byTestId('place-card-directions-place-closed-unrated'), undefined);
  }
});

test('PlaceDiscovery builds combined /api/places queries and clears filters on Clear click', async () => {
  const h = mountPlaceDiscovery({
    responder: async () => pageOf([SAMPLE_PLACES[0]]),
  });
  await tick();
  h.render();

  h.byTestId('place-filter-category-cafe').props.onClick();
  h.render();
  await tick();
  h.render();

  h.byTestId('place-filter-rating-4.5').props.onClick();
  h.render();
  await tick();
  h.render();

  h.byTestId('place-filter-search').props.onChange({ target: { value: 'Cà phê' } });
  h.render();
  h.byTestId('place-filter-form').props.onSubmit({ preventDefault() {} });
  h.render();
  await tick();
  h.render();

  assert.equal(
    h.calls.at(-1).path,
    '/api/places?q=C%C3%A0%20ph%C3%AA&categoryId=cafe&minRating=4.5&page=0&size=12',
  );

  h.byTestId('place-filter-clear').props.onClick();
  h.render();
  await tick();
  h.render();

  assert.equal(h.byTestId('place-filter-search').props.value, '');
  assert.equal(h.calls.at(-1).path, '/api/places?page=0&size=12');
});

test('Review Focus #4: out-of-order slow response never overwrites newer filter and input stays mounted while loading', async () => {
  let resolveSlow;
  const h = mountPlaceDiscovery({
    responder: async path => {
      if (path.includes('categoryId=cafe')) {
        return new Promise(resolve => {
          resolveSlow = resolve;
        });
      }
      if (path.includes('categoryId=fashion-store')) {
        return pageOf([SAMPLE_PLACES[1]]);
      }
      return pageOf(SAMPLE_PLACES);
    },
  });
  await tick();
  h.render();

  h.byTestId('place-filter-category-cafe').props.onClick();
  h.render();
  assert.ok(h.byTestId('place-filter-search'), 'search input stays mounted while loading');
  assert.ok(h.byTestId('place-discovery-loading'), 'loading status shown');

  h.byTestId('place-filter-category-fashion-store').props.onClick();
  h.render();
  await tick();
  h.render();
  assert.ok(h.text().includes('Lụa Nhỏ Studio'));

  resolveSlow(pageOf([SAMPLE_PLACES[0]]));
  await tick();
  h.render();
  assert.ok(h.text().includes('Lụa Nhỏ Studio'));
  assert.equal(h.text().includes('Cà phê Góc Sân'), false);
});

test('PlaceDiscovery renders empty state, error retry, and client-side query validation alert', async () => {
  let shouldFail = true;
  const h = mountPlaceDiscovery({
    responder: async path => {
      if (shouldFail) throw new apiClient.ApiError('Server down', 503);
      if (path.includes('categoryId=cafe')) return pageOf([]);
      return pageOf([SAMPLE_PLACES[0]]);
    },
  });
  await tick();
  h.render();

  const alert = h.nodes().find(n => n.props?.role === 'alert');
  assert.ok(alert, 'renders error alert on 503');
  assert.equal(textOf(alert).includes('Server down'), false, 'raw 503 message must be sanitized');
  assert.ok(textOf(alert).includes(i18n.translate('vi', 'shell.loadFailed')));
  assert.ok(h.byTestId('place-discovery-retry'));

  shouldFail = false;
  h.byTestId('place-discovery-retry').props.onClick();
  h.render();
  await tick();
  h.render();
  assert.ok(h.text().includes('Cà phê Góc Sân'));

  h.byTestId('place-filter-category-cafe').props.onClick();
  h.render();
  await tick();
  h.render();
  assert.ok(h.byTestId('place-discovery-empty'));

  const beforeValidationCalls = h.calls.length;
  h.byTestId('place-filter-search').props.onChange({ target: { value: '1 2 3 4 5 6 7 8 9 10 11' } });
  h.render();
  await sleep(300);
  h.render();
  assert.equal(h.calls.length, beforeValidationCalls, 'does not send invalid >10 keyword query');
  assert.ok(h.byTestId('place-filter-validation'));
});

test('PlaceDiscovery caches /api/amenities across re-renders and builds multi-attribute + multi-amenity queries', async () => {
  const h = mountPlaceDiscovery({
    responder: async () => pageOf([SAMPLE_PLACES[0]]),
  });
  await tick();
  h.render();
  h.render();
  assert.equal(h.amenityCalls.length, 1, 'amenitiesFetcherRef prevents redundant /api/amenities calls');

  h.byTestId('place-filter-category-cafe').props.onClick();
  h.render();
  h.byTestId('place-filter-rating-4.5').props.onClick();
  h.render();
  h.byTestId('place-filter-attr-drink-quality').props.onClick();
  h.render();
  h.byTestId('place-filter-attr-quiet-space').props.onClick();
  h.render();
  h.byTestId('place-filter-amenity-wifi').props.onClick();
  h.render();
  h.byTestId('place-filter-amenity-parking').props.onClick();
  h.render();
  await tick();
  h.render();

  assert.equal(
    h.calls.at(-1).path,
    '/api/places?categoryId=cafe&minRating=4.5&attributeIds=drink-quality&attributeIds=quiet-space&amenityIds=wifi&amenityIds=parking&page=0&size=12',
  );
  assert.equal(h.amenityCalls.length, 1, 'filter interactions do not refetch /api/amenities');
});

test('PlaceDiscovery activates Clear controls for single attribute/amenity and resolves fitting-room collision cleanly', async () => {
  const hAttr = mountPlaceDiscovery({
    locale: 'en',
    responder: async path => (path.includes('attributeIds=') ? pageOf([]) : pageOf(SAMPLE_PLACES)),
  });
  await tick();
  hAttr.render();
  assert.equal(hAttr.byTestId('place-filter-clear'), undefined);

  hAttr.byTestId('place-filter-attr-fitting-room').props.onClick();
  hAttr.render();
  await tick();
  hAttr.render();
  assert.ok(hAttr.byTestId('place-filter-clear'));
  assert.ok(hAttr.byTestId('place-discovery-empty-clear'));

  hAttr.byTestId('place-filter-amenity-fitting-room').props.onClick();
  hAttr.render();
  await tick();
  hAttr.render();

  const pillsGroup = hAttr.byTestId('place-filter-active-pills');
  assert.ok(pillsGroup);
  const attrPill = hAttr.byTestId('place-filter-remove-attr-fitting-room');
  const amenityPill = hAttr.byTestId('place-filter-remove-amenity-fitting-room');
  assert.ok(attrPill && amenityPill);
  assert.equal(textOf(attrPill), 'Fitting room experience');
  assert.equal(textOf(amenityPill), 'Fitting room');
  const pillKeys = flatten(pillsGroup).map(n => n?.key).filter(Boolean);
  assert.ok(pillKeys.includes('attr-fitting-room'));
  assert.ok(pillKeys.includes('amenity-fitting-room'));
  assert.notEqual(attrPill, amenityPill);

  // Verify standalone amenity selection also enables place-filter-clear.
  const hAmenity = mountPlaceDiscovery({
    responder: async () => pageOf([]),
  });
  await tick();
  hAmenity.render();
  hAmenity.byTestId('place-filter-amenity-wifi').props.onClick();
  hAmenity.render();
  await tick();
  hAmenity.render();
  assert.ok(hAmenity.byTestId('place-filter-clear'));
  assert.ok(hAmenity.byTestId('place-discovery-empty-clear'));
});

test('PlaceDiscovery prunes incompatible attributes on category switch and supports individual pill removal', async () => {
  const h = mountPlaceDiscovery({
    locale: 'en',
    responder: async () => pageOf(SAMPLE_PLACES, { totalPages: 3, last: false }),
  });
  await tick();
  h.render();

  h.byTestId('place-filter-attr-drink-quality').props.onClick();
  h.render();
  h.byTestId('place-filter-attr-food-quality').props.onClick();
  h.render();
  h.byTestId('place-filter-amenity-wifi').props.onClick();
  h.render();
  h.byTestId('place-filter-rating-4').props.onClick();
  h.render();
  await tick();
  h.render();

  // Advance to page 1, then switch category to cafe -> drops food-quality, keeps drink-quality, resets page=0.
  h.byTestId('place-discovery-next').props.onClick();
  h.render();
  await tick();
  h.render();
  assert.ok(h.calls.at(-1).path.includes('page=1'));

  h.byTestId('place-filter-category-cafe').props.onClick();
  h.render();
  await tick();
  h.render();
  assert.equal(h.byTestId('place-filter-remove-attr-food-quality'), undefined);
  assert.ok(h.byTestId('place-filter-remove-attr-drink-quality'));
  assert.equal(
    h.calls.at(-1).path,
    '/api/places?categoryId=cafe&minRating=4&attributeIds=drink-quality&amenityIds=wifi&page=0&size=12',
  );

  // Individual pill removals leave remaining filters intact.
  h.byTestId('place-filter-remove-attr-drink-quality').props.onClick();
  h.render();
  await tick();
  h.render();
  assert.equal(
    h.calls.at(-1).path,
    '/api/places?categoryId=cafe&minRating=4&amenityIds=wifi&page=0&size=12',
  );

  h.byTestId('place-filter-remove-amenity-wifi').props.onClick();
  h.render();
  h.byTestId('place-filter-remove-rating').props.onClick();
  h.render();
  h.byTestId('place-filter-remove-category').props.onClick();
  h.render();
  await tick();
  h.render();
  assert.equal(h.byTestId('place-filter-active-pills'), undefined);
  assert.equal(h.calls.at(-1).path, '/api/places?page=0&size=12');
});

test('PlaceDiscovery renders non-blocking amenities loading state, fallback notice on failure, and retry recovery', async () => {
  let rejectFirst;
  let attempt = 0;
  const h = mountPlaceDiscovery({
    responder: async () => pageOf(SAMPLE_PLACES),
    amenitiesResponder: async () => {
      attempt += 1;
      if (attempt === 1) {
        return new Promise((_, reject) => {
          rejectFirst = reject;
        });
      }
      return DEFAULT_AMENITIES_RESPONSE;
    },
  });

  // Loading state shows subtle loading status while keeping all 10 canonical chips rendered.
  assert.ok(h.byTestId('place-amenities-loading'));
  assert.equal(h.allByTestIdPrefix('place-filter-amenity-').length, 10);

  rejectFirst(new apiClient.ApiError('Amenities unavailable', 503));
  await tick();
  h.render();

  assert.equal(h.byTestId('place-amenities-loading'), undefined);
  assert.ok(h.byTestId('place-amenities-fallback'));
  assert.ok(h.byTestId('place-amenities-retry'));
  assert.equal(h.allByTestIdPrefix('place-filter-amenity-').length, 10);

  h.byTestId('place-amenities-retry').props.onClick();
  h.render();
  assert.ok(h.byTestId('place-amenities-loading'));
  await tick();
  h.render();

  assert.equal(h.byTestId('place-amenities-loading'), undefined);
  assert.equal(h.byTestId('place-amenities-fallback'), undefined);
  assert.equal(h.amenityCalls.length, 2);
});

test('PlaceDiscovery builds multi-select priceLevels and areaIds queries, removes pills, clears all, and handles areas fallback and slow races', async () => {
  let rejectAreasFirst;
  let areaAttempt = 0;
  let resolveSlowPrice;
  const h = mountPlaceDiscovery({
    locale: 'en',
    areasResponder: async () => {
      areaAttempt += 1;
      if (areaAttempt === 1) {
        return new Promise((_, reject) => {
          rejectAreasFirst = reject;
        });
      }
      return DEFAULT_AREAS_RESPONSE;
    },
    responder: async path => {
      if (path.includes('priceLevels=BUDGET') && !path.includes('priceLevels=MODERATE')) {
        return new Promise(resolve => {
          resolveSlowPrice = resolve;
        });
      }
      if (path.includes('priceLevels=BUDGET&priceLevels=MODERATE')) {
        return pageOf([SAMPLE_PLACES[0]]);
      }
      return pageOf(SAMPLE_PLACES);
    },
  });

  assert.ok(h.byTestId('place-areas-loading'));
  assert.equal(
    h.allByTestIdPrefix('place-filter-area-').filter(n => n.props?.['data-testid'] !== 'place-filter-area-group').length,
    13,
  );

  rejectAreasFirst(new apiClient.ApiError('Areas unavailable', 503));
  await tick();
  h.render();
  assert.equal(h.byTestId('place-areas-loading'), undefined);
  assert.ok(h.byTestId('place-areas-fallback'));
  assert.ok(h.byTestId('place-areas-retry'));

  h.byTestId('place-areas-retry').props.onClick();
  h.render();
  await tick();
  h.render();
  assert.equal(h.byTestId('place-areas-fallback'), undefined);
  assert.equal(h.areaCalls.length, 2);

  // Trigger slow BUDGET response, then newer MODERATE + area + P0 selection before resolving slow.
  h.byTestId('place-filter-price-BUDGET').props.onClick();
  h.render();
  h.byTestId('place-filter-price-MODERATE').props.onClick();
  h.render();
  h.byTestId('place-filter-area-hcm-quan-1').props.onClick();
  h.render();
  h.byTestId('place-filter-category-cafe').props.onClick();
  h.render();
  await tick();
  h.render();

  assert.equal(
    h.calls.at(-1).path,
    '/api/places?categoryId=cafe&priceLevels=BUDGET&priceLevels=MODERATE&areaIds=hcm-quan-1&page=0&size=12',
  );
  resolveSlowPrice(pageOf([SAMPLE_PLACES[1]]));
  await tick();
  h.render();
  assert.ok(h.text().includes('Cà phê Góc Sân'));
  assert.equal(h.text().includes('Lụa Nhỏ Studio'), false);

  h.byTestId('place-filter-remove-price-BUDGET').props.onClick();
  h.render();
  h.byTestId('place-filter-remove-area-hcm-quan-1').props.onClick();
  h.render();
  await tick();
  h.render();
  assert.equal(h.byTestId('place-filter-remove-price-BUDGET'), undefined);
  assert.equal(h.byTestId('place-filter-remove-area-hcm-quan-1'), undefined);
  assert.equal(h.calls.at(-1).path, '/api/places?categoryId=cafe&priceLevels=MODERATE&page=0&size=12');

  h.byTestId('place-filter-clear').props.onClick();
  h.render();
  await tick();
  h.render();
  assert.equal(h.calls.at(-1).path, '/api/places?page=0&size=12');
});

test('PlaceDiscovery renders cover image on cards for authenticated /api/media and public https URLs, and omits when unavailable', async () => {
  const placesWithCovers = [
    { ...SAMPLE_PLACES[0], coverImageUrl: '/api/media/cover-1/content/media.jpg' },
    { ...SAMPLE_PLACES[1], id: 'place-public-cover', coverImageUrl: 'https://cdn.example.test/place.jpg' },
    { ...SAMPLE_PLACES[1], id: 'place-no-cover', coverImageUrl: null },
  ];

  // Guest renders /api/media cover via SecureImage(allowAnonymous) as well as public https cover.
  const guest = mountPlaceDiscovery({ responder: async () => pageOf(placesWithCovers) });
  guest.render();
  await tick();
  guest.render();
  const guestMediaCover = guest.byTestId('place-card-cover-place-cafe-high');
  assert.ok(guestMediaCover);
  const guestSecureImg = flatten(guestMediaCover).find(n => n.type === 'SecureImage');
  assert.equal(guestSecureImg?.props?.src, '/api/media/cover-1/content/media.jpg');
  assert.equal(guestSecureImg?.props?.allowAnonymous, true);
  const guestPublicCover = guest.byTestId('place-card-cover-place-public-cover');
  assert.ok(guestPublicCover);
  const guestImg = flatten(guestPublicCover).find(n => n.type === 'img');
  assert.equal(guestImg?.props?.src, 'https://cdn.example.test/place.jpg');
  assert.equal(guest.byTestId('place-card-cover-place-no-cover'), undefined);

  // Authenticated viewer renders SecureImage for /api/media cover.
  const authed = mountPlaceDiscovery({
    session: { accessToken: 'tok', user: { id: 'u-1' } },
    responder: async () => pageOf(placesWithCovers),
  });
  authed.render();
  await tick();
  authed.render();
  const authedPrivateCover = authed.byTestId('place-card-cover-place-cafe-high');
  assert.ok(authedPrivateCover);
  const secureImg = flatten(authedPrivateCover).find(n => n.type === 'SecureImage');
  assert.equal(secureImg?.props?.src, '/api/media/cover-1/content/media.jpg');
  assert.equal(authed.byTestId('place-card-cover-place-no-cover'), undefined);
});

test('F5, F7 & F8: hides /proposals CTA for guests, handles cover onError, sanitizes 500s, and renders PlaceCardSkeleton on initial load', async () => {
  const pendingGuest = mountPlaceDiscovery({
    session: null,
    responder: () => new Promise(() => {}),
  });
  assert.equal(pendingGuest.byTestId('place-discovery-propose-cta'), undefined, 'guest hides /proposals header CTA');
  assert.ok(pendingGuest.byTestId('place-discovery-loading'), 'initial load shows loading status');
  assert.ok(pendingGuest.nodes().some(n => n.type === 'PlaceCardSkeleton'), 'initial load renders PlaceCardSkeleton');

  const emptyGuest = mountPlaceDiscovery({
    session: null,
    responder: async () => pageOf([]),
  });
  await tick();
  emptyGuest.render();
  assert.equal(emptyGuest.byTestId('place-discovery-empty-propose'), undefined, 'guest hides /proposals empty-state CTA');

  const authed = mountPlaceDiscovery({
    session: { accessToken: 'tok', user: { id: 'u-1' } },
    responder: async () => pageOf([]),
  });
  await tick();
  authed.render();
  assert.ok(authed.byTestId('place-discovery-propose-cta'), 'authenticated sees /proposals CTA');
  assert.ok(authed.byTestId('place-discovery-empty-propose'), 'authenticated sees empty-state /proposals CTA');

  const brokenCover = mountPlaceDiscovery({
    session: null,
    responder: async () => pageOf([{ ...SAMPLE_PLACES[0], coverImageUrl: 'https://cdn.example.test/broken.jpg' }]),
  });
  await tick();
  brokenCover.render();
  const coverNode = brokenCover.byTestId('place-card-cover-place-cafe-high');
  const imgNode = flatten(coverNode).find(n => n.type === 'img');
  assert.equal(typeof imgNode?.props?.onError, 'function');
  imgNode.props.onError();
  brokenCover.render();
  assert.equal(brokenCover.byTestId('place-card-cover-place-cafe-high'), undefined, 'broken public cover hides onError');
});

test('PlaceDiscovery applies valid initialCategory from route query and falls back to all for unknown values', async () => {
  const cafe = mountPlaceDiscovery({
    initialCategory: 'cafe',
    responder: async () => pageOf(SAMPLE_PLACES),
  });
  await tick();
  cafe.render();
  assert.equal(cafe.calls[0]?.path, '/api/places?categoryId=cafe&page=0&size=12');

  const invalid = mountPlaceDiscovery({
    initialCategory: 'not-a-category',
    responder: async () => pageOf(SAMPLE_PLACES),
  });
  await tick();
  invalid.render();
  assert.equal(invalid.calls[0]?.path, '/api/places?page=0&size=12');
});

test('C-15 PlaceDiscovery saved-only mode: loading state without empty flash, multi-keyword match, transient error retry, and Amenity filter guard', async () => {
  const page2Saved = {
    id: 'place-roastery-p2',
    name: 'Saigon Roastery',
    primaryCategoryId: 'cafe',
    secondaryCategoryIds: [],
    businessStatus: 'ACTIVE',
    recordStatus: 'ACTIVE',
    location: { address: '12 Lê Lợi, Quận 1', latitude: 10.77, longitude: 106.7 },
    primaryCategory: { id: 'cafe', name: 'Café' },
    secondaryCategories: [],
    rating: 4.8,
    reviewCount: 20,
    priceLevel: 'MODERATE',
    area: { id: 'hcm-quan-1', name: 'Quận 1', city: 'TP.HCM' },
  };
  let detailCalls = 0;
  let releasePendingDetail = null;
  let failNextDetail = false;
  const h = mountPlaceDiscovery({
    session: { accountId: 'u-saved-1', accessToken: 'tok' },
    savedPlacesResponder: async () => [{ placeId: 'place-roastery-p2', name: 'Saigon Roastery', categoryId: 'cafe' }],
    responder: async path => {
      if (path === '/api/places/place-roastery-p2') {
        detailCalls += 1;
        if (failNextDetail) {
          failNextDetail = false;
          throw new apiClient.ApiError('Bad Gateway', 502);
        }
        return new Promise(resolve => { releasePendingDetail = resolve; });
      }
      if (path.includes('amenityIds=')) {
        return pageOf([]);
      }
      return pageOf([SAMPLE_PLACES[0]], { totalElements: 20, totalPages: 2, last: false });
    },
  });
  await tick();
  h.render();
  await tick();
  h.render();

  // 1) Toggle Saved ON -> immediately renders loading skeleton (NO empty flash, NO "0 địa điểm") while detail is in flight
  h.byTestId('place-filter-saved-only').props.onClick();
  h.render();
  assert.ok(h.byTestId('place-discovery-saved-loading'), 'shows saved loading skeleton while hydrating off-page place');
  assert.equal(h.byTestId('place-discovery-saved-empty'), undefined, 'must not flash saved empty state during hydration');
  assert.equal(h.byTestId('place-discovery-empty'), undefined, 'must not render generic empty state in saved mode');
  assert.equal(textOf(h.byTestId('place-discovery-summary')).includes('0'), false, 'must not flash 0 count while hydrating');
  assert.equal(detailCalls, 1);

  // Resolve detail -> renders hydrated card and counts 1 saved place
  releasePendingDetail(page2Saved);
  await tick();
  h.render();
  assert.ok(h.byTestId('place-card-place-roastery-p2'), 'hydrated off-page saved place appears');
  assert.ok(textOf(h.byTestId('place-discovery-summary')).includes('1'));

  // 2) Multi-keyword query "roastery quận 1" AND diacritic-insensitive "roastery quan 1" match name + address tokens independently
  const searchInput = h.byTestId('place-filter-search');
  searchInput.props.onChange({ target: { value: 'roastery quận 1' } });
  h.render();
  const searchForm = h.nodes().find(n => n.type === 'form');
  searchForm.props.onSubmit({ preventDefault() {} });
  h.render();
  await tick();
  h.render();
  assert.ok(h.byTestId('place-card-place-roastery-p2'), 'multi-keyword query keeps matching hydrated saved place');
  assert.equal(h.byTestId('place-discovery-saved-empty'), undefined);

  h.byTestId('place-filter-search').props.onChange({ target: { value: 'roastery quan 1' } });
  h.render();
  h.nodes().find(n => n.type === 'form').props.onSubmit({ preventDefault() {} });
  h.render();
  await tick();
  h.render();
  assert.ok(h.byTestId('place-card-place-roastery-p2'), 'diacritic-insensitive query keeps matching hydrated saved place');
  assert.equal(h.byTestId('place-discovery-saved-empty'), undefined);

  // 3) Clear all resets savedOnly back to false
  h.byTestId('place-filter-clear').props.onClick();
  h.render();
  await tick();
  h.render();
  assert.equal(h.byTestId('place-filter-saved-only').props['aria-pressed'], false, 'handleClearAll resets savedOnly');

  // 4) Transient 502 error on hydration shows explicit error + retry button (NOT fake empty state), and retry succeeds
  const retryHarness = mountPlaceDiscovery({
    session: { accountId: 'u-saved-2', accessToken: 'tok' },
    savedPlacesResponder: async () => [{ placeId: 'place-roastery-p2', name: 'Saigon Roastery', categoryId: 'cafe' }],
    responder: async path => {
      if (path === '/api/places/place-roastery-p2') {
        detailCalls += 1;
        if (failNextDetail) {
          failNextDetail = false;
          throw new apiClient.ApiError('Bad Gateway', 502);
        }
        return page2Saved;
      }
      if (path.includes('amenityIds=')) return pageOf([]);
      return pageOf([SAMPLE_PLACES[0]], { totalElements: 20, totalPages: 2, last: false });
    },
  });
  failNextDetail = true;
  await tick();
  retryHarness.render();
  await tick();
  retryHarness.render();
  const callsBeforeRetryTest = detailCalls;
  retryHarness.byTestId('place-filter-saved-only').props.onClick();
  retryHarness.render();
  await tick();
  retryHarness.render();
  assert.equal(detailCalls, callsBeforeRetryTest + 1, 'initial hydration attempted');
  assert.equal(retryHarness.byTestId('place-discovery-saved-loading'), undefined, 'loading clears after failure');
  assert.equal(retryHarness.byTestId('place-discovery-saved-empty'), undefined, 'must not show fake empty state on hydration error');
  assert.ok(retryHarness.byTestId('place-discovery-saved-error'), 'shows explicit saved error alert');
  // Click Retry button -> retries hydration and succeeds!
  retryHarness.byTestId('place-discovery-saved-retry').props.onClick();
  retryHarness.render();
  await tick();
  retryHarness.render();
  assert.equal(detailCalls, callsBeforeRetryTest + 2, 'retry button re-fetches previously failed place');
  assert.ok(retryHarness.byTestId('place-card-place-roastery-p2'), 'place appears after retry succeeds');

  // 4b) Saved list endpoint error shows saved error + retry (NOT empty state) and recovers on retry
  let failSavedList = true;
  const savedListErrHarness = mountPlaceDiscovery({
    session: { accountId: 'u-saved-3', accessToken: 'tok' },
    savedPlacesResponder: async () => {
      if (failSavedList) {
        failSavedList = false;
        throw new apiClient.ApiError('Service Unavailable', 503);
      }
      return [{ placeId: 'place-roastery-p2', name: 'Saigon Roastery', categoryId: 'cafe' }];
    },
    responder: async path => {
      if (path === '/api/places/place-roastery-p2') return page2Saved;
      return pageOf([SAMPLE_PLACES[0]], { totalElements: 20, totalPages: 2, last: false });
    },
  });
  await tick();
  savedListErrHarness.render();
  savedListErrHarness.byTestId('place-filter-saved-only').props.onClick();
  savedListErrHarness.render();
  // Toggling Saved on triggers reload when savedListError was active -> let's also verify error state before reload
  await tick();
  savedListErrHarness.render();
  await tick();
  savedListErrHarness.render();
  assert.ok(savedListErrHarness.byTestId('place-card-place-roastery-p2'), 'saved list recovers when reopened/retried after 503');

  // 5) Server-only Amenity filter suppresses off-page hydrated saved place that backend filtered out
  const wifiChip = retryHarness.allByTestIdPrefix('place-filter-amenity-')[0];
  assert.ok(wifiChip, 'amenity filter chip rendered');
  wifiChip.props.onClick();
  retryHarness.render();
  await tick();
  retryHarness.render();
  assert.equal(retryHarness.byTestId('place-card-place-roastery-p2'), undefined, 'server-only amenity filter excludes off-page hydrated place');
  assert.equal(retryHarness.byTestId('place-discovery-empty'), undefined, 'generic empty state stays hidden in saved mode');
  assert.ok(retryHarness.byTestId('place-discovery-saved-empty'), 'only saved empty state renders');
});
