import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildGoogleMapsDirectionsUrl,
  buildGoogleMapsScriptUrl,
  formatMapCoordinate,
  resolvePlacePoint,
} from '../src/lib/google-maps.ts';

test('PB-14 AC1: resolvePlacePoint accepts valid Place coordinates including zero and rejects missing or out-of-range values', () => {
  assert.deepEqual(
    resolvePlacePoint({ address: '268 Lý Thường Kiệt', latitude: 10.7735, longitude: 106.6590 }),
    { lat: 10.7735, lng: 106.659 },
  );
  assert.deepEqual(resolvePlacePoint({ latitude: 0, longitude: 0 }), { lat: 0, lng: 0 });
  assert.deepEqual(resolvePlacePoint({ latitude: -90, longitude: 180 }), { lat: -90, lng: 180 });
  for (const location of [
    null,
    undefined,
    {},
    { address: '268 Lý Thường Kiệt' },
    { latitude: 10.7735, longitude: null },
    { latitude: null, longitude: 106.659 },
    { latitude: 91, longitude: 106.659 },
    { latitude: -90.01, longitude: 0 },
    { latitude: 10.7735, longitude: 181 },
    { latitude: 106.659, longitude: 10.7735 },
    { latitude: Number.NaN, longitude: 106.659 },
    { latitude: 10.7735, longitude: Number.POSITIVE_INFINITY },
  ]) {
    assert.equal(resolvePlacePoint(location), null);
  }
});

test('PB-14 AC2: directions URL matches exact destination format with %2C encoding and no origin', () => {
  const url = buildGoogleMapsDirectionsUrl({ lat: 10.7735, lng: 106.6590 });
  assert.equal(url, 'https://www.google.com/maps/dir/?api=1&destination=10.7735%2C106.6590');
  assert.ok(!url.includes('origin='));
  assert.ok(url.includes('%2C') && !url.includes(','));
});

test('PB-14 AC2: coordinate formatting keeps high precision, normalizes -0 and avoids scientific notation', () => {
  assert.equal(formatMapCoordinate(10.7735), '10.7735');
  assert.equal(formatMapCoordinate(106.659), '106.6590');
  assert.equal(formatMapCoordinate(10.77351234), '10.77351234');
  assert.equal(formatMapCoordinate(106.65987654), '106.65987654');
  assert.equal(formatMapCoordinate(-0), '0.0000');
  assert.equal(formatMapCoordinate(-1e-10), '0.0000');
  assert.equal(formatMapCoordinate(1e-7), '0.0000001');
  assert.equal(
    buildGoogleMapsDirectionsUrl({ lat: 10.77351234, lng: 106.65987654 }),
    'https://www.google.com/maps/dir/?api=1&destination=10.77351234%2C106.65987654',
  );
  assert.equal(
    buildGoogleMapsDirectionsUrl({ lat: -33.8688, lng: 151.2093 }),
    'https://www.google.com/maps/dir/?api=1&destination=-33.8688%2C151.2093',
  );
  assert.equal(
    buildGoogleMapsDirectionsUrl({ lat: 0, lng: -0 }),
    'https://www.google.com/maps/dir/?api=1&destination=0.0000%2C0.0000',
  );
  assert.throws(() => formatMapCoordinate(Number.NaN), RangeError);
});

test('PB-14 AC2: invalid or missing coordinates never build a directions URL', () => {
  for (const point of [
    null,
    undefined,
    { lat: 91, lng: 0 },
    { lat: 0, lng: -181 },
    { lat: Number.NaN, lng: 106.659 },
    { lat: 10.7735, lng: Number.NEGATIVE_INFINITY },
  ]) {
    assert.equal(buildGoogleMapsDirectionsUrl(point), null);
  }
});

test('PB-14 AC4: Maps JS SDK URL loads only the marker library and never requests Google Places', () => {
  const scriptUrl = new URL(buildGoogleMapsScriptUrl('test-key'));
  assert.equal(scriptUrl.origin + scriptUrl.pathname, 'https://maps.googleapis.com/maps/api/js');
  assert.equal(scriptUrl.searchParams.get('key'), 'test-key');
  assert.equal(scriptUrl.searchParams.get('libraries'), 'marker');
  assert.equal(scriptUrl.searchParams.get('callback'), 'vibeSocialMapsReady');
});
