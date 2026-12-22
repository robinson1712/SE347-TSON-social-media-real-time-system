import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test as nodeTest } from 'node:test';
import ts from 'typescript';
import * as googleLoader from '../src/lib/google-maps-loader.ts';
import * as leafletMap from '../src/lib/leaflet-map.ts';
import { createGoogleMultiSpotsMap, createPlaceMap } from '../src/lib/place-map.ts';

const test = (name, run) => nodeTest(name, { timeout: 1500 }, run);
const POINT_A = { latitude: 10.7735, longitude: 106.659 };
const POINT_B = { latitude: 10.78, longitude: 106.7 };

const SPOTS = [
  { id: 'spot-1', name: 'Cà phê Góc Sân', latitude: 10.7735, longitude: 106.659, category: 'cafe', score: 4.8 },
  { id: 'spot-2', name: 'Bếp Nhà Sài Gòn', latitude: 10.7798, longitude: 106.7012, category: 'restaurant-food', score: 4.5 },
  { id: 'spot-3', name: 'Tiệm Vải Thảo Điền', latitude: 10.8031, longitude: 106.7335, category: 'fashion-store', score: null },
];

function googleMapsHarness({ failLoad = false, failImport = false, readySdk = true } = {}) {
  const maps = [];
  const markers = [];
  const scripts = [];
  const eventTriggers = [];

  class FakeMap {
    constructor(element, options) {
      this.element = element;
      this.options = options;
      this.center = options.center;
      this.zoom = options.zoom;
      this.panCalls = [];
      this.centerCalls = [];
      this.fitBoundsCalls = [];
      maps.push(this);
    }
    getCenter() {
      return { lat: () => this.center.lat, lng: () => this.center.lng };
    }
    setCenter(center) {
      this.centerCalls.push(center);
      this.center = center;
    }
    panTo(center) {
      this.panCalls.push(center);
      this.center = center;
    }
    setZoom(zoom) {
      this.zoom = zoom;
    }
    fitBounds(bounds, padding) {
      this.fitBoundsCalls.push({ bounds, padding });
    }
    addListener() {
      return { remove() {} };
    }
  }

  class FakeMarker {
    constructor(options) {
      this.listeners = new Map();
      this.map = options.map;
      this.position = options.position;
      this.gmpDraggable = options.gmpDraggable;
      this.title = options.title;
      this.zIndex = options.zIndex;
      this.content = options.content;
      markers.push(this);
    }
    addListener(name, cb) {
      const set = this.listeners.get(name) ?? new Set();
      this.listeners.set(name, set);
      set.add(cb);
      return { remove: () => set.delete(cb) };
    }
    emit(name) {
      for (const cb of [...(this.listeners.get(name) ?? [])]) cb();
    }
    listenerCount() {
      return [...this.listeners.values()].reduce((acc, s) => acc + s.size, 0);
    }
  }

  class FakeBounds {
    points = [];
    extend(pt) {
      this.points.push(pt);
    }
  }

  const mapsApi = {
    LatLngBounds: FakeBounds,
    event: {
      trigger(instance, name) {
        eventTriggers.push({ instance, name });
      },
    },
    importLibrary: async name => {
      if (failImport) throw new Error('importLibrary failed');
      if (name === 'maps') return { Map: FakeMap };
      if (name === 'marker') return { AdvancedMarkerElement: FakeMarker };
      return {};
    },
  };

  let shouldFailLoad = failLoad;
  const host = {
    google: readySdk ? { maps: mapsApi } : undefined,
    document: {
      querySelectorAll: () => [],
      createElement: tag => {
        if (tag === 'script') {
          const listeners = new Map();
          const el = {
            src: '',
            async: false,
            defer: false,
            addEventListener(name, fn) { listeners.set(name, fn); },
            removeEventListener(name) { listeners.delete(name); },
            remove() {},
          };
          scripts.push(el);
          queueMicrotask(() => {
            if (shouldFailLoad) {
              listeners.get('error')?.();
            } else {
              host.google = { maps: mapsApi };
              listeners.get('load')?.();
            }
          });
          return el;
        }
        return {
          attrs: {},
          style: {},
          innerHTML: '',
          setAttribute(k, v) { this.attrs[k] = v; },
        };
      },
      head: { appendChild() {} },
    },
    setTimeout: (fn) => { void fn; return 1; },
    clearTimeout() {},
  };

  const makeElement = () => {
    const attrs = new Map();
    return {
      attrs,
      setAttribute(k, v) { attrs.set(k, v); },
      removeAttribute(k) { attrs.delete(k); },
      getAttribute(k) { return attrs.get(k); },
      replaceChildren() {},
    };
  };

  return {
    host,
    maps,
    markers,
    scripts,
    eventTriggers,
    makeElement,
    setFailLoad(next) {
      shouldFailLoad = next;
    },
  };
}

test('AT-42 & AT-46: createPlaceMap renders non-draggable Google Maps marker at exact coordinates with mapId', async () => {
  const h = googleMapsHarness();
  const statuses = [];
  const element = h.makeElement();
  const session = createPlaceMap({
    element,
    point: POINT_A,
    title: 'Cà phê Góc Sân',
    locale: 'vi',
    apiKey: 'test-key',
    mapId: 'custom-map-id',
    host: h.host,
    onStatus: s => statuses.push(s),
  });

  assert.equal(statuses[0].phase, 'loading');
  await session.ready;

  assert.equal(statuses.at(-1).phase, 'ready');
  assert.equal(h.maps.length, 1);
  assert.equal(h.maps[0].options.mapId, 'custom-map-id');
  assert.deepEqual(h.maps[0].center, { lat: POINT_A.latitude, lng: POINT_A.longitude });
  assert.equal(h.markers.length, 1);
  assert.equal(h.markers[0].gmpDraggable, false);
  assert.equal(h.markers[0].title, 'Cà phê Góc Sân');
  assert.deepEqual(h.markers[0].position, { lat: POINT_A.latitude, lng: POINT_A.longitude });
  assert.equal(element.getAttribute('data-marker-lat'), String(POINT_A.latitude));
  assert.equal(element.getAttribute('data-marker-lng'), String(POINT_A.longitude));

  session.dispose();
  assert.equal(h.markers[0].map, null);
  assert.equal(element.getAttribute('data-marker-lat'), undefined);
});

test('createPlaceMap update() with identical coordinates never re-centers; changing coordinates or title updates smoothly', async () => {
  const h = googleMapsHarness();
  const element = h.makeElement();
  const session = createPlaceMap({
    element,
    point: POINT_A,
    title: 'Cà phê Góc Sân',
    apiKey: 'test-key',
    mapId: 'DEMO_MAP_ID',
    host: h.host,
    onStatus: () => {},
  });
  await session.ready;
  assert.equal(h.maps[0].panCalls.length + h.maps[0].centerCalls.length, 0);

  session.update({ latitude: POINT_A.latitude, longitude: POINT_A.longitude }, 'Cà phê Góc Sân');
  assert.equal(h.maps[0].panCalls.length + h.maps[0].centerCalls.length, 0);

  session.update({ latitude: POINT_A.latitude, longitude: POINT_A.longitude }, 'Tên Mới');
  assert.equal(h.maps[0].panCalls.length + h.maps[0].centerCalls.length, 0);
  assert.equal(h.markers[0].title, 'Tên Mới');

  session.update(POINT_B, 'Tên Mới');
  assert.equal(h.maps[0].panCalls.length, 1);
  assert.deepEqual(h.maps[0].center, { lat: POINT_B.latitude, lng: POINT_B.longitude });
  assert.deepEqual(h.markers[0].position, { lat: POINT_B.latitude, lng: POINT_B.longitude });
  assert.equal(element.getAttribute('data-marker-lat'), String(POINT_B.latitude));

  session.dispose();
});

test('AT-45: createPlaceMap degrades cleanly when apiKey is missing or gm_authFailure fires (non-retryable)', async () => {
  const hMissing = googleMapsHarness({ readySdk: false });
  const statusesMissing = [];
  const sMissing = createPlaceMap({
    element: hMissing.makeElement(),
    point: POINT_A,
    title: 'Cafe',
    locale: 'vi',
    apiKey: '  ',
    host: hMissing.host,
    onStatus: s => statusesMissing.push(s),
  });
  await sMissing.ready;
  assert.equal(statusesMissing.at(-1).phase, 'error');
  assert.equal(statusesMissing.at(-1).retryable, false);
  assert.match(statusesMissing.at(-1).message, /Google Maps chưa được cấu hình/);
  assert.equal(hMissing.scripts.length, 0);
  sMissing.dispose();

  const hAuth = googleMapsHarness();
  const statusesAuth = [];
  const sAuth = createPlaceMap({
    element: hAuth.makeElement(),
    point: POINT_A,
    title: 'Cafe',
    locale: 'en',
    apiKey: 'bad-key',
    host: hAuth.host,
    onStatus: s => statusesAuth.push(s),
  });
  await sAuth.ready;
  hAuth.host.gm_authFailure();
  assert.equal(statusesAuth.at(-1).phase, 'error');
  assert.equal(statusesAuth.at(-1).retryable, false);
  assert.match(statusesAuth.at(-1).message, /authentication failed/i);
  assert.equal(hAuth.markers[0].map, null);
  sAuth.dispose();
});

test('B-07: createGoogleMultiSpotsMap updates markers in-place on name/score ticks without recreating the map', async () => {
  const h = googleMapsHarness();
  const selected = [];
  const statuses = [];
  const session = createGoogleMultiSpotsMap({
    element: h.makeElement(),
    spots: SPOTS,
    activePlaceId: 'spot-1',
    apiKey: 'test-key',
    mapId: 'DEMO_MAP_ID',
    host: h.host,
    onSelectSpot: id => selected.push(id),
    onStatus: st => statuses.push(st),
  });

  await session.ready;
  assert.equal(statuses.at(-1).phase, 'ready');
  assert.equal(h.maps.length, 1);
  assert.equal(h.markers.length, 3);
  assert.equal(h.maps[0].fitBoundsCalls.length, 1);
  assert.equal(h.markers[0].zIndex, 500);
  assert.equal(h.markers[1].zIndex, 100);

  // Sync updated name & score ticks -> must NOT recreate map or markers or re-fit bounds!
  session.syncSpots([
    { ...SPOTS[0], name: 'Cà phê Góc Sân Updated', score: 4.9 },
    { ...SPOTS[1], score: 4.7 },
    SPOTS[2],
  ]);
  assert.equal(h.maps.length, 1, 'map instance must never be recreated on name/score tick');
  assert.equal(h.markers.length, 3, 'existing markers updated in-place without recreating');
  assert.equal(h.maps[0].fitBoundsCalls.length, 1, 'bounds not refit when coordinates unchanged');
  assert.match(h.markers[0].title, /Cà phê Góc Sân Updated.*4\.9/);

  // Clicking marker 2 emits its spot id
  h.markers[1].emit('click');
  assert.deepEqual(selected, ['spot-2']);

  // Switching active spot pans smoothly and updates zIndex in-place
  session.setActive('spot-2');
  assert.equal(h.maps.length, 1);
  assert.equal(h.markers[0].zIndex, 100);
  assert.equal(h.markers[1].zIndex, 500);
  assert.equal(h.maps[0].panCalls.length, 1);
  assert.deepEqual(h.maps[0].center, { lat: SPOTS[1].latitude, lng: SPOTS[1].longitude });

  session.dispose();
  assert.equal(h.markers.every(m => m.map === null && m.listenerCount() === 0), true);
});

test('PlaceMap component renders no-coordinates message without initializing Google Maps when point is null', () => {
  const created = [];
  const slots = [];
  let cursor = 0;
  const jsx = (type, props) => ({ type, props });
  const exports = {};
  runInNewContext(
    ts.transpileModule(readFileSync(new URL('../src/components/place-map.tsx', import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    }).outputText,
    {
      exports,
      process: { env: { NEXT_PUBLIC_GOOGLE_MAPS_API_KEY: 'test-key' } },
      require: name => name === 'react'
        ? {
          useRef: v => (slots[cursor++] ??= { current: v }),
          useState: v => {
            const i = cursor++;
            if (!(i in slots)) slots[i] = v;
            return [slots[i], x => { slots[i] = typeof x === 'function' ? x(slots[i]) : x; }];
          },
          useId: () => 'place-map-status',
          useEffect: cb => cb(),
          useLayoutEffect: cb => cb(),
        }
        : name === 'react/jsx-runtime' ? { jsx, jsxs: jsx }
          : name.includes('ui/button') ? { Button: 'button' }
            : name.includes('google-maps-loader') ? googleLoader
              : { createPlaceMap: opts => { created.push(opts); return { ready: Promise.resolve(), update() {}, dispose() {} }; } },
    },
  );
  const tree = exports.PlaceMap({ point: null, placeName: 'No Pin Cafe' });
  assert.equal(created.length, 0);
  assert.match(JSON.stringify(tree), /chưa có tọa độ/i);
});

test('PlaceMap component isolates z-index, shows loading skeleton, and recovers cleanly via retry on transient load error', async () => {
  const h = googleMapsHarness({ readySdk: false, failLoad: true });
  const slots = [];
  const pendingLayout = [];
  const pendingEffects = [];
  const sessions = [];
  const statusChanges = [];
  let cursor = 0;
  const jsx = (type, props) => ({ type, props });
  const flatten = tree => Array.isArray(tree) ? tree.flatMap(flatten) : tree && typeof tree === 'object' ? [tree, ...flatten(tree.props?.children)] : [];
  const queueEffect = queue => (cb, deps) => {
    const i = cursor++, prev = slots[i];
    if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) {
      slots[i] = { deps, cleanup: prev?.cleanup };
      queue.push(() => { slots[i].cleanup?.(); slots[i].cleanup = cb(); });
    }
  };
  const exports = {};
  runInNewContext(
    ts.transpileModule(readFileSync(new URL('../src/components/place-map.tsx', import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    }).outputText,
    {
      exports,
      process: { env: { NEXT_PUBLIC_GOOGLE_MAPS_API_KEY: 'test-key', NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID: 'map-id-1' } },
      require: name => name === 'react'
        ? {
          useRef: v => (slots[cursor++] ??= { current: v }),
          useState: v => {
            const i = cursor++;
            if (!(i in slots)) slots[i] = v;
            return [slots[i], x => { slots[i] = typeof x === 'function' ? x(slots[i]) : x; }];
          },
          useId: () => 'place-map-status',
          useLayoutEffect: queueEffect(pendingLayout),
          useEffect: queueEffect(pendingEffects),
        }
        : name === 'react/jsx-runtime' ? { jsx, jsxs: jsx }
          : name.includes('ui/button') ? { Button: 'button' }
            : name.includes('google-maps-loader')
              ? {
                ...googleLoader,
                resolveGoogleMapsApiKey: () => 'test-key',
                resolveGoogleMapsMapId: () => 'map-id-1',
              }
              : name.includes('leaflet-map')
                ? leafletMap
                : {
                  createPlaceMap: opts => {
                    const s = createPlaceMap({ ...opts, host: h.host });
                    sessions.push(s);
                    return s;
                  },
                },
    },
  );
  const render = () => {
    cursor = 0;
    const tree = exports.PlaceMap({
      point: POINT_A,
      placeName: 'Cà phê Góc Sân',
      locale: 'vi',
      onStatusChange: next => statusChanges.push(next),
    });
    const nodes = flatten(tree);
    for (const node of nodes) {
      if (node.props?.ref && !node.props.ref.current) {
        node.props.ref.current = { replaceChildren() {}, focus() {}, setAttribute() {}, removeAttribute() {} };
      }
    }
    for (const q of [pendingLayout, pendingEffects]) for (const fn of q.splice(0)) fn();
    return nodes;
  };

  let nodes = render();
  const isolatedWrapper = nodes.find(n => n.props?.style?.isolation === 'isolate' && n.props?.style?.zIndex === 0);
  assert.ok(isolatedWrapper, 'map wrapper enforces isolation: isolate; z-index: 0');
  assert.ok(nodes.find(n => n.props?.['data-testid'] === 'place-map-skeleton'), 'renders loading skeleton initially');
  const canvas = nodes.find(n => n.props?.['data-testid'] === 'place-map-canvas');
  assert.equal(canvas?.props?.['data-map-provider'], 'google');

  await sessions[0].ready;
  nodes = render();
  const alertNode = nodes.find(n => n.props?.role === 'alert');
  assert.ok(alertNode);
  assert.match(alertNode.props.children, /Google Maps/);
  const retryBtn = nodes.find(n => n.type === 'button' && n.props?.children === 'Thử tải lại bản đồ');
  assert.ok(retryBtn);

  h.setFailLoad(false);
  retryBtn.props.onClick();
  render();
  await sessions[1].ready;
  nodes = render();
  assert.equal(nodes.find(n => n.props?.role === 'alert'), undefined);
  assert.equal(nodes.find(n => n.props?.['data-testid'] === 'place-map-skeleton'), undefined);
  assert.equal(statusChanges.at(-1)?.phase, 'ready');
  assert.deepEqual(h.markers.at(-1).position, { lat: POINT_A.latitude, lng: POINT_A.longitude });
  for (const slot of slots) slot?.cleanup?.();
});

test('Blocker #1: PlaceMap automatically falls back to Leaflet when NEXT_PUBLIC_GOOGLE_MAPS_API_KEY is empty', async () => {
  const slots = [];
  const pendingLayout = [];
  const pendingEffects = [];
  const sessions = [];
  let cursor = 0;
  const jsx = (type, props) => ({ type, props });
  const flatten = tree => [
    tree,
    ...(Array.isArray(tree?.props?.children) ? tree.props.children : [tree?.props?.children])
      .filter(c => c && typeof c === 'object')
      .flatMap(flatten),
  ];
  const queueEffect = queue => (cb, deps) => {
    const i = cursor++, prev = slots[i];
    if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) {
      slots[i] = { deps, cleanup: prev?.cleanup };
      queue.push(() => { slots[i].cleanup?.(); slots[i].cleanup = cb(); });
    }
  };
  const fakeLeaflet = {
    map: () => ({
      setView() { return this; },
      getCenter: () => ({ lat: POINT_A.latitude, lng: POINT_A.longitude }),
      on() { return this; },
      off() { return this; },
      remove() { return this; },
    }),
    tileLayer: () => ({ addTo() { return this; }, on() { return this; }, off() { return this; } }),
    divIcon: opts => opts,
    marker: () => ({
      addTo() { return this; },
      remove() { return this; },
      setLatLng() { return this; },
      getLatLng: () => ({ lat: POINT_A.latitude, lng: POINT_A.longitude }),
      bindTooltip() { return this; },
      setTooltipContent() { return this; },
      on() { return this; },
      off() { return this; },
    }),
  };
  const exports = {};
  runInNewContext(
    ts.transpileModule(readFileSync(new URL('../src/components/place-map.tsx', import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    }).outputText,
    {
      exports,
      process: { env: {} },
      require: name => name === 'react'
        ? {
          useRef: v => (slots[cursor++] ??= { current: v }),
          useState: v => {
            const i = cursor++;
            if (!(i in slots)) slots[i] = v;
            return [slots[i], x => { slots[i] = typeof x === 'function' ? x(slots[i]) : x; }];
          },
          useId: () => 'place-map-status',
          useLayoutEffect: queueEffect(pendingLayout),
          useEffect: queueEffect(pendingEffects),
        }
        : name === 'react/jsx-runtime' ? { jsx, jsxs: jsx }
          : name.includes('ui/button') ? { Button: 'button' }
            : name.includes('google-maps-loader')
              ? { ...googleLoader, resolveGoogleMapsApiKey: () => '', resolveGoogleMapsMapId: () => 'DEMO_MAP_ID' }
              : name.includes('leaflet-map')
                ? {
                  ...leafletMap,
                  createLeafletPlaceMap: opts => {
                    const s = leafletMap.createLeafletPlaceMap({ ...opts, loadLeaflet: async () => fakeLeaflet });
                    sessions.push(s);
                    return s;
                  },
                }
                : { createPlaceMap: () => { throw new Error('Google Maps must not run when apiKey is empty'); } },
    },
  );
  const render = () => {
    cursor = 0;
    const tree = exports.PlaceMap({ point: POINT_A, placeName: 'Cà phê Góc Sân', locale: 'vi' });
    const nodes = flatten(tree);
    for (const node of nodes) {
      if (node.props?.ref && !node.props.ref.current) {
        node.props.ref.current = { replaceChildren() {}, focus() {}, setAttribute() {}, removeAttribute() {} };
      }
    }
    for (const q of [pendingLayout, pendingEffects]) for (const fn of q.splice(0)) fn();
    return nodes;
  };
  let nodes = render();
  assert.equal(nodes.find(n => n.props?.['data-testid'] === 'place-map-canvas')?.props?.['data-map-provider'], 'leaflet');
  await sessions[0].ready;
  nodes = render();
  assert.equal(nodes.find(n => n.props?.role === 'alert'), undefined);
  assert.equal(nodes.find(n => n.props?.['data-testid'] === 'place-map-canvas')?.props?.['data-map-ready'], 'true');
  for (const slot of slots) slot?.cleanup?.();
});
