import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';
import * as i18n from '../src/lib/i18n.ts';
import * as contract from '../src/lib/fanpage-contract.ts';
import * as placeContract from '../src/lib/place-contract.ts';

const jsx = (type, props) => ({ type, props });
const flatten = tree =>
  Array.isArray(tree)
    ? tree.flatMap(flatten)
    : tree && typeof tree === 'object'
      ? [tree, ...flatten(tree.props?.children)]
      : [];

const textOf = node =>
  flatten(node)
    .flatMap(n => {
      const c = n.props?.children;
      if (typeof c === 'string' || typeof c === 'number') return [String(c)];
      if (Array.isArray(c)) return c.filter(x => typeof x === 'string' || typeof x === 'number').map(String);
      return [];
    })
    .join(' ');

function loadTsx(relativePath, mocks = {}) {
  const exports = {};
  runInNewContext(
    ts.transpileModule(readFileSync(new URL(relativePath, import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText,
    {
      exports,
      URL: { createObjectURL: () => 'blob:mock-preview', revokeObjectURL() {} },
      process: { env: {} },
      require: name => {
        if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'fragment' };
        if (name.endsWith('.css')) return {};
        if (name in mocks) return mocks[name];
        return new Proxy({}, { get: (_, key) => key });
      },
    },
  );
  return exports;
}

function makeEffectHarness(initialStates = []) {
  let stateIdx = 0;
  let effectIdx = 0;
  const states = [...initialStates];
  const prevDeps = [];
  const cleanups = [];
  const pendingEffects = [];

  const useState = init => {
    const i = stateIdx++;
    if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
    const setter = next => {
      states[i] = typeof next === 'function' ? next(states[i]) : next;
    };
    return [states[i], setter];
  };

  const useEffect = (cb, deps) => {
    const i = effectIdx++;
    const prev = prevDeps[i];
    const changed =
      !prev ||
      !deps ||
      prev.length !== deps.length ||
      deps.some((d, j) => !Object.is(d, prev[j]));
    if (changed) {
      prevDeps[i] = deps ? [...deps] : undefined;
      pendingEffects.push({ i, cb });
    }
  };

  return {
    reset() {
      stateIdx = 0;
      effectIdx = 0;
    },
    states,
    async flushEffects() {
      while (pendingEffects.length > 0) {
        const { i, cb } = pendingEffects.shift();
        if (typeof cleanups[i] === 'function') cleanups[i]();
        cleanups[i] = cb();
      }
      await new Promise(resolve => setTimeout(resolve, 15));
    },
    react: {
      useState,
      useEffect,
      useRef: v => ({ current: v }),
      useCallback: fn => fn,
      useMemo: fn => fn(),
    },
  };
}

const samplePage = {
  id: 'pg-1',
  name: 'Sài Gòn Roastery',
  category: 'cafe',
  description: 'Specialty coffee',
  avatarUrl: null,
  coverUrl: null,
  ownerId: 'u1',
  followerCount: 10,
  verified: true,
  officialPlaceId: 'place-cafe-1',
  verifiedAt: '2026-11-25T00:00:00Z',
  createdAt: '2026-11-25T00:00:00Z',
};

const samplePlace = {
  id: 'place-cafe-1',
  name: 'Roastery Flagship',
  primaryCategoryId: 'cafe',
  secondaryCategoryIds: [],
  businessStatus: 'ACTIVE',
  recordStatus: 'ACTIVE',
  location: { address: '12 Nguyễn Huệ, Quận 1', latitude: 10.774, longitude: 106.703 },
};

const sampleProfile = {
  fanpageId: 'pg-1',
  fanpageName: 'Sài Gòn Roastery',
  placeId: 'place-cafe-1',
  officialVerified: true,
  dataSource: 'FANPAGE_SELF_DECLARED',
  openingHours: { mon: '07:00 - 22:00', note: 'Cuối tuần mở muộn' },
  galleryImages: [
    { mediaId: 'm-gal-1', url: '/api/media/m-gal-1/content/space.png' },
    { mediaId: 'm-gal-2', url: 'https://cdn.example.test/public-space.jpg' },
  ],
  menuImages: [{ mediaId: 'm-menu-1', url: 'https://cdn.example.test/menu.jpg' }],
  catalogImages: [],
  menuItems: [
    {
      name: 'Cà phê sữa đá',
      price: 45000,
      currency: 'VND',
      description: 'Đậm vị',
      mediaId: 'm-item-1',
      imageUrl: '/api/media/m-item-1/content/cf.png',
    },
    {
      name: 'Cold Brew',
      price: 55000,
      currency: 'VND',
      description: null,
      mediaId: null,
      imageUrl: 'https://cdn.example.test/coldbrew.jpg',
    },
  ],
  catalogItems: [
    {
      name: 'Hạt Arabica 250g',
      price: 180000,
      currency: 'VND',
      description: null,
      mediaId: 'm-cat-1',
      imageUrl: '/api/media/m-cat-1/content/beans.png',
    },
  ],
  amenities: [
    { id: 'wifi', name: 'Wi-Fi' },
    { id: 'outdoor-seating', name: 'Chỗ ngồi ngoài trời' },
  ],
  amenityIds: ['wifi', 'outdoor-seating'],
  updatedAt: '2026-11-26T09:00:00Z',
};

test('BR-18 & BR-28: FanpageInfoPanel separates canonical Place data (localized status) from live self-declared profile, falls back on amenities error, and filters guest /api/media/', async () => {
  let fetchCalled = false;
  const origFetch = globalThis.fetch;
  globalThis.fetch = () => {
    fetchCalled = true;
    throw new Error('Must not fetch /rating');
  };
  try {
    const mountPanel = ({
      locale = 'vi',
      authenticated = true,
      amenitiesShouldFail = false,
      profileResult = sampleProfile,
    } = {}) => {
      const harness = makeEffectHarness();
      let currentLocale = locale;
      const mod = loadTsx('../src/components/fanpage-info-panel.tsx', {
        react: harness.react,
        'next/link': { __esModule: true, default: 'a' },
        'lucide-react': new Proxy({}, { get: (_, k) => String(k) }),
        './social-provider': {
          useSocial: () => ({
            ...(authenticated ? { session: { accountId: 'u1' }, self: { id: 'u1' } } : {}),
            locale: currentLocale,
            setLocale() {},
          }),
        },
        './secure-media': { SecureImage: 'SecureImage' },
        '@/components/ui/button': { Button: 'button' },
        '@/components/ui/input': { Input: 'input' },
        '@/lib/i18n': i18n,
        '@/lib/fanpage-contract': contract,
        '@/lib/fanpage-api': {
          getFanpagePlaceProfile: async () => profileResult,
          updateFanpagePlaceProfile: async (_id, input) => ({ ...profileResult, ...input }),
          listAmenities: async () => {
            if (amenitiesShouldFail) throw new Error('amenities down');
            return contract.CANONICAL_AMENITIES_FALLBACK;
          },
          uploadFanpageMedia: async () => ({ id: 'm-new', url: '/api/media/m-new/content/a.png' }),
        },
        '@/lib/place-contract': placeContract,
      });
      const render = async props => {
        harness.reset();
        mod.FanpageInfoPanel(props);
        await harness.flushEffects();
        harness.reset();
        const tree = mod.FanpageInfoPanel(props);
        return { tree, nodes: flatten(tree) };
      };
      return { render, setLocale: next => { currentLocale = next; } };
    };

    const panel = mountPanel({ locale: 'vi', authenticated: true, amenitiesShouldFail: true });
    const viView = await panel.render({ page: samplePage, officialPlace: samplePlace, isOwner: false, isManager: false });
    const canonical = viView.nodes.find(n => n.props?.['data-testid'] === 'fanpage-canonical-info');
    const selfDeclared = viView.nodes.find(n => n.props?.['data-testid'] === 'fanpage-self-declared-info');
    assert.ok(canonical);
    assert.ok(selfDeclared);
    const canonicalText = textOf(canonical);
    assert.match(canonicalText, /Roastery Flagship/);
    assert.match(canonicalText, /Cà phê/);
    assert.match(canonicalText, /12 Nguyễn Huệ/);
    assert.match(canonicalText, /Đang hoạt động/);
    assert.match(canonicalText, /Cần Admin duyệt khi thay đổi/);

    const selfText = textOf(selfDeclared);
    assert.match(selfText, /Tách biệt hoàn toàn với đánh giá cộng đồng/);
    assert.match(selfText, /07:00 - 22:00/);
    assert.match(selfText, /Wi-Fi/);
    assert.match(selfText, /Cà phê sữa đá/);
    assert.match(selfText, /Hạt Arabica 250g/);
    assert.doesNotMatch(selfText, /PlaceRating|PlaceAttributeSummary|\/rating/i);
    assert.equal(viView.nodes.some(n => n.props?.['data-testid'] === 'fanpage-profile-edit-btn'), false, 'non-manager has no Edit button');
    assert.equal(viView.nodes.some(n => n.type === 'SecureImage' && n.props?.src === '/api/media/m-gal-1/content/space.png'), true);
    assert.equal(viView.nodes.some(n => n.type === 'SecureImage' && n.props?.src === '/api/media/m-item-1/content/cf.png'), true);
    assert.equal(viView.nodes.some(n => n.type === 'SecureImage' && n.props?.src === '/api/media/m-cat-1/content/beans.png'), true);

    panel.setLocale('en');
    const enView = await panel.render({
      page: samplePage,
      officialPlace: { ...samplePlace, businessStatus: 'TEMPORARILY_CLOSED' },
      isOwner: false,
      isManager: false,
    });
    assert.match(textOf(enView.tree), /Café/);
    assert.match(textOf(enView.tree), /Temporarily closed/);
    assert.match(textOf(enView.tree), /Requires Admin approval/);
    assert.match(textOf(enView.tree), /Strictly separated from community ratings/);

    // Guest (!authenticated) filters /api/media/... across galleries AND menuItems/catalogItems thumbnails
    const guestPanel = mountPanel({ locale: 'en', authenticated: false });
    const guestView = await guestPanel.render({ page: samplePage, officialPlace: samplePlace, isOwner: false, isManager: false });
    assert.equal(guestView.nodes.some(n => n.type === 'SecureImage'), false, 'guest must not render /api/media SecureImage nodes');
    assert.equal(guestView.nodes.some(n => n.type === 'img' && n.props?.src === 'https://cdn.example.test/public-space.jpg'), true);
    assert.equal(guestView.nodes.some(n => n.type === 'img' && n.props?.src === 'https://cdn.example.test/coldbrew.jpg'), true);
    assert.equal(fetchCalled, false);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('SE214-43 Task 8: FanpageInfoPanel load-state guard hides Edit on GET error, handles unverified notice, and submits full 7-field PUT snapshot', async () => {
  let profileCalls = 0;
  let failGet = true;
  const putPayloads = [];
  const uploadCalls = [];

  const harness = makeEffectHarness();
  const mod = loadTsx('../src/components/fanpage-info-panel.tsx', {
    react: harness.react,
    'next/link': { __esModule: true, default: 'a' },
    'lucide-react': new Proxy({}, { get: (_, k) => String(k) }),
    './social-provider': { useSocial: () => ({ session: { accountId: 'u2' }, self: { id: 'u2' }, locale: 'en', setLocale() {} }) },
    './secure-media': { SecureImage: 'SecureImage' },
    '@/components/ui/button': { Button: 'button' },
    '@/components/ui/input': { Input: 'input' },
    '@/lib/i18n': i18n,
    '@/lib/fanpage-contract': contract,
    '@/lib/fanpage-api': {
      getFanpagePlaceProfile: async () => {
        profileCalls++;
        if (failGet) throw { status: 503, message: 'Temporary error' };
        return sampleProfile;
      },
      updateFanpagePlaceProfile: async (id, input) => {
        putPayloads.push({ id, input });
        return {
          ...sampleProfile,
          openingHours: input.openingHours,
          amenityIds: input.amenityIds,
          amenities: input.amenityIds.map(aid => ({ id: aid, name: aid })),
          updatedAt: '2026-11-26T12:00:00Z',
        };
      },
      listAmenities: async () => contract.CANONICAL_AMENITIES_FALLBACK,
      uploadFanpageMedia: async (file, purpose) => {
        uploadCalls.push({ file, purpose });
        return { id: 'm-up-1', url: '/api/media/m-up-1/content/new.png' };
      },
    },
    '@/lib/place-contract': placeContract,
  });

  const render = async props => {
    harness.reset();
    mod.FanpageInfoPanel(props);
    await harness.flushEffects();
    harness.reset();
    const tree = mod.FanpageInfoPanel(props);
    return { tree, nodes: flatten(tree) };
  };

  // 1. Unverified fanpage shows status notice and hides Edit button
  const unverifiedView = await render({
    page: { ...samplePage, verified: false, officialPlaceId: null },
    officialPlace: null,
    isOwner: true,
    isManager: true,
  });
  assert.ok(unverifiedView.nodes.some(n => n.props?.role === 'status'));
  assert.equal(unverifiedView.nodes.some(n => n.props?.['data-testid'] === 'fanpage-profile-edit-btn'), false);
  assert.equal(profileCalls, 0);

  // 2. GET error hides Edit button and shows role="alert" + Retry
  const errView = await render({ page: samplePage, officialPlace: samplePlace, isOwner: false, isManager: true });
  assert.equal(profileCalls, 1);
  assert.ok(errView.nodes.some(n => n.props?.role === 'alert'));
  assert.equal(errView.nodes.some(n => n.props?.['data-testid'] === 'fanpage-profile-edit-btn'), false, 'Edit button must be hidden when GET fails');
  const retryBtn = errView.nodes.find(n => n.props?.['data-testid'] === 'fanpage-profile-retry');
  assert.ok(retryBtn);

  // 3. Retry succeeds -> Edit button appears -> edit hours, toggle amenity, upload photo, add item, Save
  failGet = false;
  retryBtn.props.onClick();
  let readyView = await render({ page: samplePage, officialPlace: samplePlace, isOwner: false, isManager: true });
  assert.equal(profileCalls, 2);
  const editBtn = readyView.nodes.find(n => n.props?.['data-testid'] === 'fanpage-profile-edit-btn');
  assert.ok(editBtn);

  editBtn.props.onClick();
  readyView = await render({ page: samplePage, officialPlace: samplePlace, isOwner: false, isManager: true });
  const monInput = readyView.nodes.find(n => n.props?.['data-testid'] === 'fanpage-hours-input-mon');
  assert.ok(monInput);
  monInput.props.onChange({ target: { value: '08:00 - 21:00' } });

  const parkingBtn = readyView.nodes.find(n => n.props?.['data-amenity-id'] === 'parking');
  assert.ok(parkingBtn);
  assert.equal(parkingBtn.props['aria-pressed'], false);
  parkingBtn.props.onClick();

  const galleryInput = readyView.nodes.find(n => n.props?.['data-testid'] === 'fanpage-gallery-upload');
  assert.ok(galleryInput);
  await galleryInput.props.onChange({
    target: { files: [{ type: 'image/png', size: 512, name: 'room.png' }], value: 'x' },
  });
  assert.equal(uploadCalls.length, 1);
  assert.equal(uploadCalls[0].purpose, 'PAGE');

  readyView = await render({ page: samplePage, officialPlace: samplePlace, isOwner: false, isManager: true });
  const addMenuBtn = readyView.nodes.find(n => n.props?.['data-testid'] === 'fanpage-add-menu-item');
  assert.ok(addMenuBtn);
  addMenuBtn.props.onClick();
  readyView = await render({ page: samplePage, officialPlace: samplePlace, isOwner: false, isManager: true });
  const newItemName = readyView.nodes.find(n => n.props?.['data-testid'] === 'fanpage-menu-item-name-2');
  assert.ok(newItemName);
  newItemName.props.onChange({ target: { value: 'Matcha Latte' } });
  readyView = await render({ page: samplePage, officialPlace: samplePlace, isOwner: false, isManager: true });

  const form = readyView.nodes.find(n => n.props?.['data-form'] === 'fanpage-place-profile');
  assert.ok(form);
  await form.props.onSubmit({ preventDefault() {} });
  assert.equal(putPayloads.length, 1);
  assert.deepEqual(Object.keys(putPayloads[0].input).sort(), [
    'amenityIds',
    'catalogImageIds',
    'catalogItems',
    'galleryImageIds',
    'menuImageIds',
    'menuItems',
    'openingHours',
  ]);
  assert.equal(putPayloads[0].input.openingHours.mon, '08:00 - 21:00');
  assert.equal(putPayloads[0].input.amenityIds.includes('parking'), true);
  assert.equal(putPayloads[0].input.galleryImageIds.includes('m-up-1'), true);
  assert.equal(putPayloads[0].input.menuItems.some(i => i.name === 'Matcha Latte'), true);
  for (const canonicalKey of contract.FORBIDDEN_CANONICAL_PLACE_FIELDS) {
    assert.equal(canonicalKey in putPayloads[0].input, false);
  }
});

test('BR-15 & Review Focus #1/#5: FanpageVerificationPanel enforces OWNER guard, closed/relocated block, category checklist, and file validation', async () => {
  let submitCalls = 0;
  let uploadCalls = 0;

  const renderPanel = ({ isOwner, states = [], locale = 'vi' }) => {
    const harness = makeEffectHarness(states);
    const mod = loadTsx('../src/components/fanpage-verification-panel.tsx', {
      react: harness.react,
      'lucide-react': new Proxy({}, { get: (_, k) => String(k) }),
      './social-provider': { useSocial: () => ({ locale, setLocale() {} }) },
      '@/lib/i18n': i18n,
      '@/lib/fanpage-contract': contract,
      '@/lib/place-contract': placeContract,
      '@/lib/fanpage-api': {
        searchPlaces: async () => ({ content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, last: true }),
        listMyVerifications: async () => ({ content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, last: true }),
        uploadFanpageMedia: async () => {
          uploadCalls++;
          return { id: 'm-1', url: '/api/media/m-1/content/a.png' };
        },
        submitPageVerification: async () => {
          submitCalls++;
          return { id: 'v-1' };
        },
      },
      '@/components/ui/button': { Button: 'button' },
      '@/components/ui/input': { Input: 'input' },
      '@/components/ui/textarea': { Textarea: 'textarea' },
    });
    harness.reset();
    const tree = mod.FanpageVerificationPanel({ page: samplePage, isOwner });
    return { tree, nodes: flatten(tree), harness };
  };

  // 1. Non-owner sees OWNER-only read-only notice and no submit form
  const nonOwner = renderPanel({ isOwner: false });
  assert.match(textOf(nonOwner.tree), /Chỉ chủ sở hữu \(OWNER\)/);
  assert.equal(nonOwner.nodes.some(n => n.props?.['data-form'] === 'fanpage-verification'), false);

  // State order:
  // 0: history, 1: places, 2: placeQuery, 3: selectedPlace, 4: businessCategory,
  // 5: evidenceType, 6: evidenceItems, 7: businessRegistration, 8: contactPhone,
  // 9: contactEmail, 10: note, 11: submitting, 12: error, 13: notice

  // 2. RELOCATED Place shows inline alert warning and blocks submission
  const relocatedPlace = { ...samplePlace, id: 'pl-rel', businessStatus: 'RELOCATED' };
  const relocated = renderPanel({
    isOwner: true,
    states: [[], [relocatedPlace], '', relocatedPlace, '', 'SPACE', [{ localId: 'e1', type: 'SPACE', file: null, previewUrl: 'blob:1', mediaId: 'm1' }, { localId: 'e2', type: 'MENU', file: null, previewUrl: 'blob:2', mediaId: 'm2' }], '', '', '', '', false, '', ''],
  });
  assert.ok(relocated.nodes.some(n => n.props?.role === 'alert'), 'RELOCATED place renders inline alert');
  const relocatedForm = relocated.nodes.find(n => n.props?.['data-form'] === 'fanpage-verification');
  await relocatedForm.props.onSubmit({ preventDefault() {} });
  assert.equal(submitCalls, 0, 'RELOCATED place cannot be submitted');

  // 3. Cafe Place shows SPACE + MENU checklist; fashion-store shows SPACE + CATALOG; missing required type blocked
  const cafeState = renderPanel({
    isOwner: true,
    locale: 'en',
    states: [[], [samplePlace], '', samplePlace, '', 'SPACE', [{ localId: 'e1', type: 'SPACE', file: null, previewUrl: 'blob:1', mediaId: 'm1' }], '', '', '', '', false, '', ''],
  });
  assert.match(textOf(cafeState.tree), /space/i);
  assert.match(textOf(cafeState.tree), /menu/i);
  assert.doesNotMatch(textOf(cafeState.tree), /\(pl-1\)/);
  const cafeForm = cafeState.nodes.find(n => n.props?.['data-form'] === 'fanpage-verification');
  await cafeForm.props.onSubmit({ preventDefault() {} });
  assert.equal(submitCalls, 0, 'missing MENU blocks submitPageVerification');
  assert.match(String(cafeState.harness.states[12]), /menu/i);

  const fashionPlace = { ...samplePlace, id: 'pl-fash', primaryCategoryId: 'fashion-store' };
  const fashionState = renderPanel({
    isOwner: true,
    locale: 'en',
    states: [[], [fashionPlace], '', fashionPlace, '', 'SPACE', [], '', '', '', '', false, '', ''],
  });
  assert.match(textOf(fashionState.tree), /space/i);
  assert.match(textOf(fashionState.tree), /catalog/i);

  // 4. Invalid media files (non-image, 0-byte, >10 MB) show alert without uploading
  const fileInput = fashionState.nodes.find(n => n.props?.type === 'file');
  assert.ok(fileInput, 'evidence file input exists');
  await fileInput.props.onChange({
    target: { files: [{ type: 'video/mp4', size: 1000, name: 'clip.mp4' }], value: 'x' },
  });
  assert.ok(String(fashionState.harness.states[12]).length > 0);
  await fileInput.props.onChange({
    target: { files: [{ type: 'image/png', size: 0, name: 'empty.png' }], value: 'x' },
  });
  assert.ok(String(fashionState.harness.states[12]).length > 0);
  await fileInput.props.onChange({
    target: { files: [{ type: 'image/png', size: contract.FANPAGE_IMAGE_MAX_BYTES + 1, name: 'big.png' }], value: 'x' },
  });
  assert.ok(String(fashionState.harness.states[12]).length > 0);
  assert.equal(uploadCalls, 0, 'invalid files never call uploadFanpageMedia');
});

test('Finding #2: pressing Enter in #fanpage-verify-place-search triggers searchPlaces and never submits verification form', async () => {
  const searchQueries = [];
  let submitCalls = 0;

  const harness = makeEffectHarness([
    [], // 0: history
    [samplePlace], // 1: places
    'Roastery', // 2: placeQuery
    samplePlace, // 3: selectedPlace
    '', // 4: businessCategory
    'SPACE', // 5: evidenceType
    [
      { localId: 'e1', type: 'SPACE', file: null, previewUrl: 'blob:1', mediaId: 'm1' },
      { localId: 'e2', type: 'MENU', file: null, previewUrl: 'blob:2', mediaId: 'm2' },
    ], // 6: evidenceItems
    '', // 7: businessRegistration
    '', // 8: contactPhone
    '', // 9: contactEmail
    '', // 10: note
    false, // 11: submitting
    '', // 12: error
    '', // 13: notice
  ]);

  const mod = loadTsx('../src/components/fanpage-verification-panel.tsx', {
    react: harness.react,
    'lucide-react': new Proxy({}, { get: (_, k) => String(k) }),
    './social-provider': { useSocial: () => ({ locale: 'en', setLocale() {} }) },
    '@/lib/i18n': i18n,
    '@/lib/fanpage-contract': contract,
    '@/lib/place-contract': placeContract,
    '@/lib/fanpage-api': {
      searchPlaces: async query => {
        searchQueries.push(query);
        return { content: [samplePlace], page: 0, size: 20, totalElements: 1, totalPages: 1, last: true };
      },
      listMyVerifications: async () => ({ content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, last: true }),
      uploadFanpageMedia: async () => ({ id: 'm-1', url: '/api/media/m-1/content/a.png' }),
      submitPageVerification: async () => {
        submitCalls++;
        return { id: 'v-1' };
      },
    },
    '@/components/ui/button': { Button: 'button' },
    '@/components/ui/input': { Input: 'input' },
    '@/components/ui/textarea': { Textarea: 'textarea' },
  });

  harness.reset();
  const tree = mod.FanpageVerificationPanel({ page: samplePage, isOwner: true });
  const allNodes = flatten(tree);
  const searchInput = allNodes.find(n => n.props?.id === 'fanpage-verify-place-search');
  assert.ok(searchInput, '#fanpage-verify-place-search input exists');

  // Must not be nested inside <form data-form="fanpage-verification">
  const verificationForm = allNodes.find(n => n.props?.['data-form'] === 'fanpage-verification');
  assert.ok(verificationForm, 'verification form exists');
  const formNodes = flatten(verificationForm);
  assert.equal(
    formNodes.some(n => n.props?.id === 'fanpage-verify-place-search'),
    false,
    'place search input must live outside the verification submit form',
  );

  // Must define onKeyDown that intercepts Enter, calls searchPlaces, and never submits
  assert.equal(typeof searchInput.props.onKeyDown, 'function', 'place search input handles onKeyDown');
  let enterPrevented = false;
  searchInput.props.onKeyDown({
    key: 'Enter',
    preventDefault() {
      enterPrevented = true;
    },
  });
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(enterPrevented, true, 'Enter must call preventDefault()');
  assert.deepEqual(searchQueries, ['Roastery'], 'Enter must invoke searchPlaces with current query');
  assert.equal(submitCalls, 0, 'Enter in place search must never invoke submitPageVerification');

  // Non-Enter key should not trigger preventDefault or extra search
  let otherPrevented = false;
  searchInput.props.onKeyDown({
    key: 'a',
    preventDefault() {
      otherPrevented = true;
    },
  });
  assert.equal(otherPrevented, false);
  assert.equal(searchQueries.length, 1);
});
