import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';
import * as i18n from '../src/lib/i18n.ts';
import * as contract from '../src/lib/fanpage-contract.ts';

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

function makeStateHarness(initialStates = []) {
  let stateIdx = 0;
  const states = [...initialStates];
  const useState = init => {
    const i = stateIdx++;
    if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
    return [states[i], next => { states[i] = typeof next === 'function' ? next(states[i]) : next; }];
  };
  return {
    reset() {
      stateIdx = 0;
    },
    states,
    react: { useState },
  };
}

function loadComponent(mocks = {}) {
  const source = readFileSync(new URL('../src/components/place-official-fanpage.tsx', import.meta.url), 'utf8');
  const exports = {};
  runInNewContext(
    ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText,
    {
      exports,
      process: { env: {} },
      require: name => {
        if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'fragment' };
        if (name in mocks) return mocks[name];
        return new Proxy({}, { get: (_, key) => key });
      },
    },
  );
  return { source, ...exports };
}

const sampleProfile = {
  fanpageId: 'pg-1',
  fanpageName: 'Roastery Official',
  placeId: 'pl-1',
  officialVerified: true,
  dataSource: 'FANPAGE_SELF_DECLARED',
  openingHours: { mon: '07:30 - 22:00', note: 'Open holidays' },
  galleryImages: [
    { mediaId: 'm-1', url: 'https://cdn.example.com/gallery-1.jpg' },
    { mediaId: 'm-priv', url: '/api/media/private-1' },
    { mediaId: 'm-bad', url: 'javascript:alert(1)' },
  ],
  menuImages: [{ mediaId: 'm-2', url: 'https://cdn.example.com/menu-1.jpg' }],
  catalogImages: [{ mediaId: 'm-3', url: '/api/media/catalog-auth.png' }],
  menuItems: [
    { name: 'Espresso', price: 45000, currency: 'VND', description: 'Double shot', mediaId: 'm-i1', imageUrl: '/api/media/item-private.jpg' },
    { name: 'Pour Over', price: 65000, currency: null, description: null, mediaId: 'm-i2', imageUrl: 'https://cdn.example.com/pourover.jpg' },
    { name: 'Cold Brew', price: 55000, currency: '   ', description: null, mediaId: null, imageUrl: null },
    { name: 'Matcha Latte', price: 60000, currency: 'VND', description: null, mediaId: null, imageUrl: 'javascript:evil()' },
    { name: 'Croissant', price: 40000, currency: 'VND', description: 'Fresh baked', mediaId: null, imageUrl: 'https://cdn.example.com/croissant.jpg' },
  ],
  catalogItems: [
    { name: 'House Beans 250g', price: 180000, currency: 'VND', description: 'Medium roast', mediaId: 'm-c1', imageUrl: '/api/media/cat-item.jpg' },
  ],
  amenities: [
    { id: 'wifi', name: 'Wi-Fi' },
    { id: 'parking', name: 'Bãi đỗ xe' },
  ],
  amenityIds: ['wifi', 'parking'],
  updatedAt: '2026-11-28T07:00:00.000Z',
};

test('PlaceOfficialFanpageSection enforces Tailwind-only styling, badge/link, item collapse, and media filtering', () => {
  const harness = makeStateHarness();
  const mod = loadComponent({
    react: harness.react,
    'next/link': { __esModule: true, default: 'a' },
    'lucide-react': new Proxy({}, { get: (_, k) => String(k) }),
    '@/lib/i18n': i18n,
    '@/lib/fanpage-contract': contract,
    '@/components/secure-media': { SecureImage: 'secure-img' },
    '@/components/ui/button': { Button: 'button' },
  });

  assert.equal(/fanpage\.css/.test(mod.source), false, 'Must NOT import fanpage.css');
  assert.equal(/\bfanpage-card\b|\bfanpage-badge\b|\bfanpage-wrap\b/.test(mod.source), false, 'Must NOT use .fanpage-* classes');

  assert.equal(mod.PlaceOfficialFanpageSection({ profile: null, authenticated: false, locale: 'en' }), null);

  // Guest mode: filters out /api/media/ URLs on both photo buckets AND item thumbnails, and rejects unsafe URLs
  harness.reset();
  const guestTree = mod.PlaceOfficialFanpageSection({
    profile: sampleProfile,
    authenticated: false,
    locale: 'en',
  });
  const guestNodes = flatten(guestTree);
  assert.ok(guestNodes.find(n => n.props?.['data-testid'] === 'place-fanpage-profile'));
  const guestText = textOf(guestTree);
  assert.ok(guestText.includes(i18n.translate('en', 'place.officialFanpageBadge')));
  assert.ok(guestText.includes('65,000 VND'), 'Null currency defaults to VND');
  assert.ok(guestText.includes('55,000 VND'), 'Blank currency defaults to VND');
  const guestBadge = guestNodes.find(n => n.props?.['data-testid'] === 'place-fanpage-profile-badge');
  assert.ok(guestBadge, 'Guest renders non-navigating badge instead of bouncing to /login');
  assert.ok(textOf(guestBadge).includes('Roastery Official'));
  assert.equal(guestNodes.find(n => n.type === 'a' && n.props?.href === '/pages/pg-1'), undefined);

  harness.reset();
  const authedTree = mod.PlaceOfficialFanpageSection({
    profile: sampleProfile,
    authenticated: true,
    locale: 'en',
  });
  const authedNodes = flatten(authedTree);
  const pageLink = authedNodes.find(n => n.type === 'a' && n.props?.href === '/pages/pg-1');
  assert.ok(pageLink, 'Authenticated viewer renders link to /pages/{fanpageId}');
  assert.ok(textOf(pageLink).includes('Roastery Official'));

  const guestMediaSrcs = guestNodes
    .filter(n => n.type === 'img' || n.type === 'secure-img')
    .map(n => n.props?.src);
  assert.ok(guestMediaSrcs.includes('https://cdn.example.com/gallery-1.jpg'));
  assert.ok(guestMediaSrcs.includes('https://cdn.example.com/menu-1.jpg'));
  assert.ok(guestMediaSrcs.includes('https://cdn.example.com/pourover.jpg'));
  assert.equal(guestMediaSrcs.some(src => typeof src === 'string' && src.startsWith('/api/media/')), false, 'Guest filters /api/media/ URLs on galleries & item thumbnails');
  assert.equal(guestMediaSrcs.some(src => typeof src === 'string' && src.startsWith('javascript:')), false, 'Filters unsafe URLs');

  // >4 menuItems collapses by default; 5th item hidden until expanded
  assert.equal(textOf(guestTree).includes('Croissant'), false, 'Collapses items beyond 4 by default');
  const expandBtn = guestNodes.find(n => n.type === 'button' && textOf(n).includes('1'));
  assert.ok(expandBtn, 'Shows expand toggle for remaining items');
  expandBtn.props.onClick();

  harness.reset();
  const expandedTree = mod.PlaceOfficialFanpageSection({
    profile: sampleProfile,
    authenticated: true,
    locale: 'en',
  });
  const expandedNodes = flatten(expandedTree);
  assert.ok(textOf(expandedTree).includes('Croissant'), 'Expanded view shows 5th item');

  const authMediaSrcs = expandedNodes
    .filter(n => n.type === 'img' || n.type === 'secure-img')
    .map(n => n.props?.src);
  assert.ok(authMediaSrcs.includes('/api/media/private-1'), 'Authenticated keeps /api/media/ gallery');
  assert.ok(authMediaSrcs.includes('/api/media/item-private.jpg'), 'Authenticated keeps /api/media/ item thumbnail');
  assert.ok(authMediaSrcs.includes('/api/media/cat-item.jpg'), 'Authenticated keeps /api/media/ catalog item thumbnail');
  assert.equal(authMediaSrcs.some(src => typeof src === 'string' && src.startsWith('javascript:')), false, 'Always filters unsafe URLs');
});
