import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test as nodeTest } from 'node:test';
import ts from 'typescript';
import * as googleLoader from '../src/lib/google-maps-loader.ts';
import * as leafletGeocoder from '../src/lib/leaflet-geocoder.ts';
import * as leafletMap from '../src/lib/leaflet-map.ts';
import { createProposalLocationPicker } from '../src/lib/proposal-location-picker.ts';

const test = (name, run) => nodeTest(name, { timeout: 1500 }, run);
const A = { latitude: 10.75, longitude: 106.66 };
const B = { latitude: 10.77, longitude: 106.69 };
const tick = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

function pickerGoogleHarness({ failLoad = false, readySdk = true, geocodeResult = null, reverseAddress = null, suggestions = [] } = {}) {
  const maps = [];
  const markers = [];
  const scripts = [];
  const settings = { failLoad, loadWait: null, geocodeResult, reverseAddress, suggestions };

  class Events {
    listeners = new Map();
    addListener(name, cb) {
      const set = this.listeners.get(name) ?? new Set();
      this.listeners.set(name, set);
      set.add(cb);
      return { remove: () => set.delete(cb) };
    }
    emit(name, event) {
      for (const cb of [...(this.listeners.get(name) ?? [])]) cb(event);
    }
    callback(name) {
      return [...(this.listeners.get(name) ?? [])][0];
    }
    listenerCount() {
      return [...this.listeners.values()].reduce((sum, s) => sum + s.size, 0);
    }
  }

  class FakeMap extends Events {
    constructor(element, options) {
      super();
      this.element = element;
      this.options = options;
      this.center = options.center;
      this.zoom = options.zoom;
      this.panCalls = [];
      maps.push(this);
    }
    getCenter() {
      return { lat: () => this.center.lat, lng: () => this.center.lng };
    }
    getZoom() {
      return this.zoom;
    }
    setZoom(z) {
      this.zoom = z;
    }
    setCenter(center) {
      this.center = center;
    }
    panTo(center) {
      this.panCalls.push(center);
      this.center = center;
    }
    pan(point) {
      this.center = { lat: point.latitude, lng: point.longitude };
    }
  }

  class FakeMarker extends Events {
    constructor(options) {
      super();
      this.map = options.map;
      this.position = options.position ?? null;
      this.gmpDraggable = options.gmpDraggable;
      this.title = options.title;
      markers.push(this);
    }
  }

  class FakeGeocoder {
    geocode(req, cb) {
      if (req.location) {
        if (settings.reverseAddress) {
          cb([{ formatted_address: settings.reverseAddress }], 'OK');
        } else {
          cb([], 'ZERO_RESULTS');
        }
        return;
      }
      if (settings.geocodeResult) {
        cb(
          [
            {
              formatted_address: settings.geocodeResult.formattedAddress,
              geometry: {
                location: {
                  lat: () => settings.geocodeResult.point.latitude,
                  lng: () => settings.geocodeResult.point.longitude,
                },
              },
            },
          ],
          'OK',
        );
      } else {
        cb([], 'ZERO_RESULTS');
      }
    }
  }

  class FakeAutocompleteService {
    getPlacePredictions(req, cb) {
      cb(settings.suggestions, settings.suggestions.length ? 'OK' : 'ZERO_RESULTS');
    }
  }

  const mapsApi = {
    Geocoder: FakeGeocoder,
    places: { AutocompleteService: FakeAutocompleteService },
    importLibrary: async name => {
      if (settings.loadWait) await settings.loadWait;
      if (name === 'maps') return { Map: FakeMap };
      if (name === 'marker') return { AdvancedMarkerElement: FakeMarker };
      return {};
    },
  };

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
            if (settings.failLoad) listeners.get('error')?.();
            else {
              host.google = { maps: mapsApi };
              listeners.get('load')?.();
            }
          });
          return el;
        }
        return { attrs: {}, style: {}, innerHTML: '', setAttribute(k, v) { this.attrs[k] = v; } };
      },
      head: { appendChild() {} },
    },
    setTimeout: () => 1,
    clearTimeout() {},
  };

  function open(value = null, extra = {}) {
    const calls = [];
    const statuses = [];
    const reversed = [];
    const attrs = new Map();
    const element = {
      attrs,
      setAttribute(k, v) { attrs.set(k, v); },
      removeAttribute(k) { attrs.delete(k); },
      replaceChildren() {},
    };
    const picker = createProposalLocationPicker({
      element,
      value,
      apiKey: 'test-key',
      mapId: 'DEMO_MAP_ID',
      host,
      onChange: point => {
        calls.push(point);
        picker.setValue(point);
      },
      onStatus: status => statuses.push(status),
      onReverseGeocode: (addr, pt) => reversed.push({ addr, pt }),
      ...extra,
    });
    return { picker, calls, statuses, reversed, element };
  }

  return { host, maps, markers, scripts, settings, open };
}

test('defaults to HCMC with Google Maps; click, drag, geocodeAddress, and reverse-geocode work cleanly', async () => {
  const h = pickerGoogleHarness({
    geocodeResult: { point: B, formattedAddress: '18B Nguyễn Thị Minh Khai, Quận 1' },
    reverseAddress: '227 Nguyễn Văn Cừ, Quận 5',
    suggestions: [
      {
        place_id: 'place-abc',
        description: '18B Nguyễn Thị Minh Khai, Quận 1',
        structured_formatting: { main_text: '18B Nguyễn Thị Minh Khai', secondary_text: 'Quận 1' },
      },
    ],
  });
  const s = h.open();
  await s.picker.ready;

  assert.deepEqual(h.maps[0].center, {
    lat: googleLoader.HCMC_DEFAULT_CENTER.latitude,
    lng: googleLoader.HCMC_DEFAULT_CENTER.longitude,
  });
  assert.equal(h.markers[0].map, null, 'no pin shown until user selects a location');
  assert.equal(s.statuses.at(-1).phase, 'ready');

  // Click map -> emits A and triggers reverse geocode
  h.maps[0].emit('click', { latLng: { lat: () => A.latitude, lng: () => A.longitude } });
  await tick();
  assert.deepEqual(s.calls, [A]);
  assert.equal(h.markers[0].map, h.maps[0]);
  assert.deepEqual(h.markers[0].position, { lat: A.latitude, lng: A.longitude });
  assert.equal(s.reversed.length, 1);
  assert.equal(s.reversed[0].addr, '227 Nguyễn Văn Cừ, Quận 5');

  // Drag marker -> emits B
  h.markers[0].position = { lat: B.latitude, lng: B.longitude };
  h.markers[0].emit('dragend');
  assert.deepEqual(s.calls, [A, B]);

  // Suggestions + geocodeAddress pans map and drops pin
  const list = await s.picker.getSuggestions('18B Nguyen');
  assert.equal(list.length, 1);
  assert.equal(list[0].placeId, 'place-abc');

  const outcome = await s.picker.geocodeAddress('18B Nguyễn Thị Minh Khai');
  assert.equal(outcome.ok, true);
  assert.equal(h.maps[0].panCalls.length, 1);
  assert.deepEqual(h.maps[0].center, { lat: B.latitude, lng: B.longitude });

  s.picker.dispose();
  assert.equal(h.markers[0].map, null);
  assert.equal(h.maps[0].listenerCount() + h.markers[0].listenerCount(), 0);
});

test('explicit keyboard placeAtCenter places pin at current center; setValue syncs without re-emitting', async () => {
  const h = pickerGoogleHarness();
  const s = h.open();
  await s.picker.ready;

  h.maps[0].pan(B);
  s.picker.placeAtCenter();
  assert.deepEqual(s.calls, [B]);
  assert.deepEqual(h.markers[0].position, { lat: B.latitude, lng: B.longitude });

  s.picker.setValue(A);
  assert.deepEqual(h.markers[0].position, { lat: A.latitude, lng: A.longitude });
  s.picker.setValue(null);
  assert.equal(h.markers[0].map, null);
  assert.equal(s.calls.length, 1);

  s.picker.dispose();
});

test('dispose removes listeners and ignores stale callbacks or mid-load completion', async () => {
  const h = pickerGoogleHarness();
  const first = h.open(A);
  await first.picker.ready;
  const staleClick = h.maps[0].callback('click');
  const staleDrag = h.markers[0].callback('dragend');
  first.picker.dispose();

  assert.equal(h.maps[0].listenerCount() + h.markers[0].listenerCount(), 0);
  staleClick({ latLng: { lat: () => B.latitude, lng: () => B.longitude } });
  staleDrag();
  first.picker.placeAtCenter();
  assert.deepEqual(first.calls, []);

  let release;
  h.settings.loadWait = new Promise(resolve => { release = resolve; });
  const pending = h.open(B);
  await tick();
  pending.picker.dispose();
  const statusCount = pending.statuses.length;
  release();
  await pending.picker.ready;
  assert.equal(h.maps.length, 1);
  assert.equal(pending.statuses.length, statusCount);
});

test('ignores absent, non-finite, or out-of-range points while preserving 0,0 and boundaries', async () => {
  const h = pickerGoogleHarness();
  const s = h.open();
  await s.picker.ready;

  h.maps[0].emit('click', {});
  for (const lat of [Number.NaN, Number.POSITIVE_INFINITY, 91, -91]) {
    h.maps[0].emit('click', { latLng: { lat: () => lat, lng: () => 0 } });
  }
  assert.deepEqual(s.calls, []);

  for (const point of [{ latitude: 0, longitude: 0 }, { latitude: -90, longitude: 180 }]) {
    h.maps[0].emit('click', { latLng: { lat: () => point.latitude, lng: () => point.longitude } });
  }
  assert.deepEqual(s.calls, [{ latitude: 0, longitude: 0 }, { latitude: -90, longitude: 180 }]);
  s.picker.dispose();
});

function componentHarness(h) {
  const slots = [];
  const pendingLayout = [];
  const pendingEffects = [];
  const sessions = [];
  let cursor = 0;
  let activeElement = null;
  const dom = new Map();

  const effect = queue => (callback, deps) => {
    const index = cursor++;
    const old = slots[index];
    if (!old || deps.some((value, i) => !Object.is(value, old.deps[i]))) {
      slots[index] = { deps, cleanup: old?.cleanup };
      queue.push(() => {
        slots[index].cleanup?.();
        slots[index].cleanup = callback();
      });
    }
  };

  const hooks = {
    useRef: initial => {
      const i = cursor++;
      return (slots[i] ??= { current: initial });
    },
    useState: initial => {
      const i = cursor++;
      if (!(i in slots)) slots[i] = initial;
      return [
        slots[i],
        value => {
          slots[i] = typeof value === 'function' ? value(slots[i]) : value;
        },
      ];
    },
    useId: () => 'picker-description',
    useLayoutEffect: effect(pendingLayout),
    useEffect: effect(pendingEffects),
  };

  const exports = {};
  const jsx = (type, props) => ({ type, props });
  runInNewContext(
    ts.transpileModule(
      readFileSync(new URL('../src/components/proposal-location-picker.tsx', import.meta.url), 'utf8'),
      { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } },
    ).outputText,
    {
      exports,
      process: { env: { NEXT_PUBLIC_GOOGLE_MAPS_API_KEY: 'test-key', NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID: 'map-id' } },
      require: name =>
        name === 'react'
          ? hooks
          : name === 'react/jsx-runtime'
            ? { jsx, jsxs: jsx }
            : name.includes('ui/button')
              ? { Button: 'button' }
              : name.includes('google-maps-loader')
                ? {
                    ...googleLoader,
                    resolveGoogleMapsApiKey: () => h.apiKey ?? 'test-key',
                    resolveGoogleMapsMapId: () => 'map-id',
                  }
                : name.includes('leaflet-geocoder')
                  ? {
                      ...leafletGeocoder,
                      createLeafletGeocoderClient: options =>
                        leafletGeocoder.createLeafletGeocoderClient({
                          ...options,
                          fetchImpl: h.fetchImpl ?? (async () => ({ ok: false, status: 503, async json() { return {}; } })),
                        }),
                    }
                  : name.includes('leaflet-map')
                  ? {
                      ...leafletMap,
                      createLeafletLocationPicker: options => {
                        const session = leafletMap.createLeafletLocationPicker({
                          ...options,
                          loadLeaflet: h.loadLeaflet,
                        });
                        sessions.push(session);
                        return session;
                      },
                    }
                  : {
                      createProposalLocationPicker: options => {
                        const session = createProposalLocationPicker({
                          ...options,
                          host: h.host,
                        });
                        sessions.push(session);
                        return session;
                      },
                    },
    },
  );

  const flatten = tree => [
    tree,
    ...(Array.isArray(tree?.props?.children)
      ? tree.props.children
      : [tree?.props?.children]
    )
      .filter(child => child && typeof child === 'object')
      .flatMap(flatten),
  ];

  return {
    sessions,
    get activeElement() {
      return activeElement;
    },
    render(props) {
      cursor = 0;
      const tree = exports.ProposalLocationPicker(props);
      const rendered = flatten(tree);
      const mounted = new Set();
      for (let index = 0; index < rendered.length; index++) {
        const node = rendered[index];
        const key = node.type + ':' + index;
        if (!dom.has(key)) {
          dom.set(key, {
            replaceChildren() {},
            setAttribute() {},
            removeAttribute() {},
            focus() {
              activeElement = this;
            },
          });
        }
        node.dom = dom.get(key);
        mounted.add(node.dom);
        if (node.props?.ref) node.props.ref.current = node.dom;
      }
      if (!mounted.has(activeElement)) activeElement = null;
      for (const queue of [pendingLayout, pendingEffects]) {
        for (const run of queue.splice(0)) run();
      }
      return flatten(tree);
    },
    close() {
      for (const slot of slots) slot?.cleanup?.();
    },
  };
}

for (const value of [A, null]) {
  for (const event of ['click', 'dragend']) {
    test(
      'ProposalLocationPicker reconciles when parent declines ' +
        (value ? 'A' : 'null') +
        ' to B after ' +
        event,
      async () => {
        if (value === null && event === 'dragend') return;
        const h = pickerGoogleHarness();
        const c = componentHarness(h);
        const calls = [];
        const props = { value, onChange: point => calls.push(point) };
        c.render(props);
        await c.sessions[0].ready;
        c.render(props);

        if (event === 'click') {
          h.maps[0].emit('click', { latLng: { lat: () => B.latitude, lng: () => B.longitude } });
        } else {
          h.markers[0].position = { lat: B.latitude, lng: B.longitude };
          h.markers[0].emit('dragend');
        }

        assert.deepEqual(calls, [B]);
        if (value) {
          assert.deepEqual(h.markers[0].position, { lat: value.latitude, lng: value.longitude });
          assert.equal(h.markers[0].map, h.maps[0]);
        } else {
          assert.equal(h.markers[0].map, null);
        }
        const nodes = c.render(props);
        assert.ok(
          nodes.some(node =>
            String(node.props?.children).includes(
              value ? '10.75, 106.66' : 'No pin yet',
            ),
          ),
        );
        c.close();
      },
    );
  }
}

test('ProposalLocationPicker disabled prop locks buttons and map clicks/drags, and unlocks cleanly on re-enable', async () => {
  const h = pickerGoogleHarness();
  const c = componentHarness(h);
  const calls = [];
  const onChange = point => calls.push(point);
  let props = { value: B, onChange, disabled: true };

  let nodes = c.render(props);
  let mapRegion = nodes.find(node => node.props?.role === 'region');
  let centerBtn = nodes.find(node => node.type === 'button' && node.props.children === 'Place pin at map center');
  assert.equal(centerBtn.props.disabled, true);
  assert.equal(mapRegion.props.inert, true);
  assert.equal(mapRegion.props['data-map-provider'], 'google');
  assert.match(mapRegion.props.className, /pointer-events-none/);

  await c.sessions[0].ready;
  nodes = c.render(props);
  assert.equal(h.markers[0].gmpDraggable, false);

  h.maps[0].emit('click', { latLng: { lat: () => A.latitude, lng: () => A.longitude } });
  assert.deepEqual(calls, []);

  props = { value: B, onChange, disabled: false };
  nodes = c.render(props);
  centerBtn = nodes.find(node => node.type === 'button' && node.props.children === 'Place pin at map center');
  assert.equal(centerBtn.props.disabled, false);
  assert.equal(h.markers[0].gmpDraggable, true);

  h.maps[0].emit('click', { latLng: { lat: () => A.latitude, lng: () => A.longitude } });
  assert.deepEqual(calls, [A]);
  c.close();
});

test('ProposalLocationPicker isolates map stacking context and retries cleanly on transient Google Maps failure', async () => {
  const h = pickerGoogleHarness({ readySdk: false, failLoad: true });
  const c = componentHarness(h);
  const props = { value: B, onChange() {}, locale: 'vi' };

  let nodes = c.render(props);
  const isolated = nodes.find(n => n.props?.style?.isolation === 'isolate' && n.props?.style?.zIndex === 0);
  assert.ok(isolated, 'picker wraps map canvas with isolation: isolate; z-index: 0');
  await c.sessions[0].ready;
  nodes = c.render(props);
  const retry = nodes.find(node => node.type === 'button' && node.props.children === 'Thử tải lại bản đồ');
  assert.ok(retry);
  assert.match(nodes.find(node => node.props?.role === 'alert').props.children, /Google Maps/);
  retry.dom.focus();
  assert.equal(c.activeElement, retry.dom);

  h.settings.failLoad = false;
  retry.props.onClick();
  c.render(props);
  nodes = c.render(props);
  const status = nodes.find(node => node.props?.id === 'picker-description');
  assert.equal(status.props.tabIndex, -1);
  assert.equal(c.activeElement, status.dom);

  await c.sessions[1].ready;
  nodes = c.render(props);
  assert.equal(nodes.find(node => node.props?.role === 'alert'), undefined);
  assert.deepEqual(h.markers.at(-1).position, { lat: B.latitude, lng: B.longitude });
  assert.ok(nodes.some(node => String(node.props?.children).includes('Ghim đã chọn: 10.77, 106.69')));
  c.close();
});

test('Blocker #1: ProposalLocationPicker falls back to Leaflet when apiKey is empty and returns unavailable for geocodeAddress', async () => {
  const fakeLeaflet = {
    map: () => ({
      setView() { return this; },
      getCenter: () => ({ lat: A.latitude, lng: A.longitude }),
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
      getLatLng: () => ({ lat: A.latitude, lng: A.longitude }),
      on() { return this; },
      off() { return this; },
      dragging: { enable() {}, disable() {} },
    }),
  };
  const c = componentHarness({ apiKey: '', loadLeaflet: async () => fakeLeaflet });
  const controlsRef = { current: null };
  const props = { value: null, onChange() {}, locale: 'vi', controlsRef };
  let nodes = c.render(props);
  assert.equal(nodes.find(n => n.props?.['data-testid'] === 'proposal-map-canvas')?.props?.['data-map-provider'], 'leaflet');
  await c.sessions[0].ready;
  nodes = c.render(props);
  assert.equal(nodes.find(n => n.props?.role === 'alert'), undefined);
  assert.equal(nodes.find(n => n.props?.['data-testid'] === 'proposal-map-canvas')?.props?.['data-map-ready'], 'true');
  assert.deepEqual(
    { ...(await controlsRef.current.geocodeAddress('18B Nguyễn Thị Minh Khai')) },
    { ok: false, reason: 'unavailable' },
  );
  assert.deepEqual(Array.from(await controlsRef.current.getSuggestions('18B')), []);
  c.close();
});

test('#265: Leaflet fallback geocodes Vietnamese addresses via /geocode, pans & pins map, blocks gibberish via zero_results, and reverse-geocodes map clicks', async () => {
  const flyCalls = [];
  const placedMarkers = [];
  const clickHandlers = [];
  const fakeLeaflet = {
    map: () => ({
      setView(center, zoom) { flyCalls.push({ center, zoom }); return this; },
      flyTo(center, zoom) { flyCalls.push({ center, zoom }); return this; },
      getZoom: () => 13,
      getCenter: () => ({ lat: A.latitude, lng: A.longitude }),
      on(type, fn) { if (type === 'click') clickHandlers.push(fn); return this; },
      off() { return this; },
      remove() { return this; },
    }),
    tileLayer: () => ({ addTo() { return this; }, on() { return this; }, off() { return this; } }),
    divIcon: opts => opts,
    marker: latlng => {
      const m = {
        latlng,
        addTo() { placedMarkers.push(m); return m; },
        remove() { return m; },
        setLatLng(next) { m.latlng = next; return m; },
        getLatLng: () => ({ lat: m.latlng[0], lng: m.latlng[1] }),
        on() { return m; },
        off() { return m; },
        dragging: { enable() {}, disable() {} },
      };
      return m;
    },
  };
  const fakeFetch = async url => {
    const parsed = new URL(String(url), 'http://localhost');
    const mode = parsed.searchParams.get('mode');
    const q = parsed.searchParams.get('q') || '';
    if (mode === 'reverse') {
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            status: 'OK',
            items: [{
              placeId: 'osm:W:rev',
              description: '15 Lý Tự Trọng, Quận 1, TP.HCM',
              mainText: '15 Lý Tự Trọng',
              secondaryText: 'Quận 1, TP.HCM',
              point: A,
            }],
          };
        },
      };
    }
    if (q.includes('Không Tồn Tại')) {
      return { ok: true, status: 200, async json() { return { status: 'ZERO_RESULTS', items: [] }; } };
    }
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          status: 'OK',
          items: [{
            placeId: 'osm:W:227',
            description: '227 Nguyễn Văn Cừ, Quận 5, TP.HCM',
            mainText: '227 Nguyễn Văn Cừ',
            secondaryText: 'Quận 5, TP.HCM',
            point: B,
          }],
        };
      },
    };
  };

  const c = componentHarness({ apiKey: '', loadLeaflet: async () => fakeLeaflet, fetchImpl: fakeFetch });
  const controlsRef = { current: null };
  const changes = [];
  const reversed = [];
  const props = {
    value: null,
    onChange: pt => changes.push(pt),
    onReverseGeocode: (addr, pt) => reversed.push({ addr, pt }),
    locale: 'vi',
    controlsRef,
  };
  c.render(props);
  await c.sessions[0].ready;
  c.render(props);

  // 1. Autocomplete suggestions + selectPrediction drops pin and zooms to 16
  const list = await controlsRef.current.getSuggestions('227 Nguyễn Văn Cừ');
  assert.equal(list.length, 1);
  assert.equal(list[0].mainText, '227 Nguyễn Văn Cừ');

  const picked = await controlsRef.current.selectPrediction(list[0].placeId);
  assert.equal(picked.ok, true);
  assert.deepEqual(changes.at(-1), B);
  assert.deepEqual(placedMarkers[0].latlng, [B.latitude, B.longitude]);
  assert.equal(flyCalls.at(-1).zoom, 16);

  // 2. Gibberish address returns zero_results (so form blocks submit)
  const missing = await controlsRef.current.geocodeAddress('99999 Đường Không Tồn Tại');
  assert.deepEqual(missing, { ok: false, reason: 'zero_results' });

  // 3. Clicking Leaflet map reverse-geocodes and notifies parent
  clickHandlers[0]({ latlng: { lat: A.latitude, lng: A.longitude } });
  await tick();
  assert.deepEqual(reversed.at(-1), { addr: '15 Lý Tự Trọng, Quận 1, TP.HCM', pt: A });

  c.close();
});

test('#272: pin guidance mentions address search on both map providers', async () => {
  for (const apiKey of ['test-key', '']) {
    const c = componentHarness({ apiKey, loadLeaflet: async () => ({}) });
    const nodes = c.render({ value: null, onChange() {}, locale: 'en' });
    assert.ok(JSON.stringify(nodes).includes('Search an address above or click the map'), `apiKey=${apiKey || 'none'}`);
    c.close();
  }
});
