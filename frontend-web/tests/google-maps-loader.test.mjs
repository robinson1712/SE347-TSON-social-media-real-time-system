import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MAPS_AUTH_MESSAGE,
  MAPS_MISSING_KEY_MESSAGE,
  extractGeoPoint,
  fetchPlaceSuggestions,
  geocodeAddress,
  geocodePlaceId,
  isGoogleMapsAuthFailed,
  loadGoogleMaps,
  reverseGeocodePoint,
  watchGoogleMapsAuth,
} from '../src/lib/google-maps-loader.ts';

test('shared loader fans out gm_authFailure across multiple consumers and restores previous handler', () => {
  const events = [];
  const prevHandler = () => events.push('prev');
  const host = {
    gm_authFailure: prevHandler,
    document: { querySelectorAll: () => [], createElement: () => ({}), head: { appendChild() {} } },
    setTimeout: () => 1,
    clearTimeout() {},
  };
  const unsub1 = watchGoogleMapsAuth(host, () => events.push('c1'));
  const unsub2 = watchGoogleMapsAuth(host, () => events.push('c2'));
  assert.equal(isGoogleMapsAuthFailed(host), false);
  host.gm_authFailure();
  assert.equal(isGoogleMapsAuthFailed(host), true);
  assert.deepEqual(events, ['c1', 'c2', 'prev']);
  unsub1();
  assert.notEqual(host.gm_authFailure, prevHandler);
  unsub2();
  assert.equal(host.gm_authFailure, prevHandler);
});

test('loadGoogleMaps rejects empty apiKey with missing key message when SDK absent and rejects after sticky auth failure', async () => {
  const host = {
    document: { querySelectorAll: () => [], createElement: () => ({}), head: { appendChild() {} } },
    setTimeout: () => 1,
    clearTimeout() {},
  };
  await assert.rejects(() => loadGoogleMaps(host, '   '), err => err.message === MAPS_MISSING_KEY_MESSAGE);
  const unsub = watchGoogleMapsAuth(host, () => {});
  host.gm_authFailure();
  await assert.rejects(() => loadGoogleMaps(host, 'valid-key'), err => err.message === MAPS_AUTH_MESSAGE);
  unsub();
});

test('loadGoogleMaps script tag requests both marker and places libraries', async () => {
  const scripts = [];
  const host = {
    document: {
      querySelectorAll: () => [],
      createElement: () => {
        const listeners = new Map();
        const el = {
          src: '',
          async: false,
          defer: false,
          addEventListener(name, fn) { listeners.set(name, fn); },
          removeEventListener(name) { listeners.delete(name); },
          remove() {},
          trigger(name) { listeners.get(name)?.(); },
        };
        scripts.push(el);
        return el;
      },
      head: { appendChild() {} },
    },
    setTimeout: () => 1,
    clearTimeout() {},
  };
  const pending = loadGoogleMaps(host, 'my-maps-key');
  assert.equal(scripts.length, 1);
  assert.match(scripts[0].src, /key=my-maps-key/);
  assert.match(scripts[0].src, /libraries=marker,places/);
  host.google = { maps: { Map: class {} } };
  scripts[0].trigger('load');
  const maps = await pending;
  assert.equal(maps, host.google.maps);
});

test('geocodeAddress, geocodePlaceId, reverseGeocodePoint, and fetchPlaceSuggestions work with Google Maps SDK', async () => {
  class FakeGeocoder {
    geocode(req, cb) {
      if (req.address === '18B Nguyen Thi Minh Khai, District 1') {
        cb(
          [
            {
              formatted_address: '18B Nguyễn Thị Minh Khai, Quận 1, TP.HCM',
              geometry: { location: { lat: () => 10.7867, lng: () => 106.7014 } },
            },
          ],
          'OK',
        );
        return;
      }
      if (req.placeId === 'pid-1') {
        return Promise.resolve({
          results: [
            {
              formatted_address: '227 Nguyễn Văn Cừ, Quận 5, TP.HCM',
              geometry: { location: { lat: 10.7626, lng: 106.6822 } },
            },
          ],
        });
      }
      if (req.location) {
        cb([{ formatted_address: '12 Lê Lợi, Quận 1, TP.HCM' }], 'OK');
        return;
      }
      cb([], 'ZERO_RESULTS');
    }
  }
  class FakeAutocomplete {
    getPlacePredictions(req, cb) {
      cb(
        [
          {
            place_id: 'pid-1',
            description: '227 Nguyễn Văn Cừ, Quận 5, TP.HCM',
            structured_formatting: { main_text: '227 Nguyễn Văn Cừ', secondary_text: 'Quận 5, TP.HCM' },
          },
        ],
        'OK',
      );
    }
  }
  const maps = {
    Geocoder: FakeGeocoder,
    places: { AutocompleteService: FakeAutocomplete },
  };

  const found = await geocodeAddress(maps, '18B Nguyen Thi Minh Khai, District 1');
  assert.deepEqual(found, {
    ok: true,
    point: { latitude: 10.7867, longitude: 106.7014 },
    formattedAddress: '18B Nguyễn Thị Minh Khai, Quận 1, TP.HCM',
  });

  const missing = await geocodeAddress(maps, 'No Such Fake Road 99999');
  assert.deepEqual(missing, { ok: false, reason: 'zero_results' });

  const byId = await geocodePlaceId(maps, 'pid-1');
  assert.deepEqual(byId, {
    ok: true,
    point: { latitude: 10.7626, longitude: 106.6822 },
    formattedAddress: '227 Nguyễn Văn Cừ, Quận 5, TP.HCM',
  });

  const rev = await reverseGeocodePoint(maps, { latitude: 10.77, longitude: 106.7 });
  assert.equal(rev, '12 Lê Lợi, Quận 1, TP.HCM');

  const suggestions = await fetchPlaceSuggestions(maps, '227 Nguyen');
  assert.equal(suggestions.length, 1);
  assert.equal(suggestions[0].placeId, 'pid-1');
  assert.equal(suggestions[0].mainText, '227 Nguyễn Văn Cừ');

  assert.deepEqual(extractGeoPoint({ lat: -0, lng: 0 }), { latitude: 0, longitude: 0 });
  assert.equal(extractGeoPoint({ lat: 95, lng: 0 }), null);
});
